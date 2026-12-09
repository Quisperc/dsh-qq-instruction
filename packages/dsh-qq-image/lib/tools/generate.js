/**
 * `image_generate` 工具：调云端生图，拿到字节后直接发到当前 QQ 会话。
 *
 * 流程固定：
 *   1. 配置/凭据检查（生图 key 与 QQ 凭据是两套，缺哪个报哪个）；
 *   2. `POST {gen.baseUrl}/images/generations`
 *      body `{model, prompt, n:1, size, response_format:'b64_json'}`；
 *   3. 兼容 `data[0].b64_json` 与 `data[0].url`（url 则再下载）；
 *   4. `uploadMedia(file_type=1)` → `sendMedia` 发出；
 *   5. `save=true` 时顺带入库（tag 含 generated），失败只 warning、不影响已发出的图。
 *
 * 失败统一 `{ok:false, reason, message}`，不抛。
 */

import { createTransport } from 'dsh-qq-core/transport';
import { downloadWithLimit } from 'dsh-qq-core/media';
import { resolvePeer as resolvePeerDefault } from 'dsh-qq-core/peer';

import { hasCredentials, hasGenKey, maxImageBytes } from '../config.js';
import { addImage, formatBytes, libraryStats, limitsWarning } from '../library.js';
import { generateImage } from '../generators/ark.js';
import { deliverImage } from './send.js';

/** 工具名：与 README 一致。 */
export const TOOL_NAME = 'image_generate';

/** 工具描述：写清触发条件与 save 语义。 */
export const TOOL_DESCRIPTION = [
  '根据文字提示词生成一张图片，并直接发到当前 QQ 会话。',
  '当用户说「画一张」「生成一张图」「来张…的图」时调用；如果只是想发已有图片（本地/网络/表情包），用 image_send。',
  '默认只发不入库；save=true 时同时收进表情包库（标签 generated），之后可以用 image_send 的 `sticker:` 再发。',
  'size 可覆盖默认尺寸（如 1024x1024、1024x1792）；模型与接口由插件配置的 gen.* 决定。',
  '失败时返回 {ok:false, reason, message}，reason 可能是：disabled / missing_prompt / missing_credentials / not_a_qq_session / unsupported_provider / http_error / bad_response / too_large / send_failed。',
].join('');

/** 参数契约（隐式属性表，宿主 defineTool 会编译成 JSON Schema）。 */
export const PARAMETERS = {
  prompt: {
    type: 'string',
    required: true,
    description: '生图提示词（中文/英文都行，写清主体、风格、构图更稳）',
  },
  size: {
    type: 'string',
    description: '可选：生成尺寸，如 1024x1024 / 1024x1792；不传用插件配置的 gen.size',
  },
  save: {
    type: 'boolean',
    default: false,
    description: 'true = 生成后同时入库（表情包库，tag 含 generated）；默认 false 只发不存',
  },
};

/** @param {string} reason @param {string} message */
function fail(reason, message) {
  return { ok: false, reason, message };
}

/** @param {unknown} error @returns {string} */
function describe(error) {
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') return '请求超时或被取消';
    return error.message;
  }
  return String(error);
}

/** @param {{agent?: any, sessionId?: string}} [exec] @returns {string} */
function sessionIdOf(exec) {
  if (typeof exec?.agent?.session?.id === 'string') return exec.agent.session.id;
  if (typeof exec?.sessionId === 'string') return exec.sessionId;
  return '';
}

/**
 * 造工具定义（纯对象，便于单测直接调 execute）。
 *
 * @param {{
 *   getConfig: () => ReturnType<typeof import('../config.js').readConfig>,
 *   transport?: ReturnType<typeof createTransport>,
 *   resolvePeerImpl?: (sessionId: string) => {kind: string, openid: string} | null,
 *   generateImpl?: typeof generateImage,
 *   downloadImpl?: typeof downloadWithLimit,
 *   fetchImpl?: typeof fetch,
 *   logger?: {warn?: (message: string) => void, info?: (message: string) => void},
 * }} deps
 * @returns {any}
 */
export function createGenerateTool(deps) {
  return {
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },

    /**
     * @param {{prompt?: string, size?: string, save?: boolean}} args
     * @param {{agent?: any, sessionId?: string, signal?: AbortSignal}} exec
     */
    async execute(args, exec) {
      const cfg = deps.getConfig();
      if (cfg.enabled !== true) {
        return fail('disabled', '发图未启用：到「插件 → QQ 发图」打开总开关');
      }

      const prompt = typeof args?.prompt === 'string' ? args.prompt.trim() : '';
      if (prompt === '') return fail('missing_prompt', 'prompt 不能为空：写清想画什么');

      if (!hasGenKey(cfg)) {
        return fail('missing_credentials', '未配置生图 API Key：到「插件 → QQ 发图」填 gen.apiKey（火山方舟的 Bearer token）');
      }
      if (!hasCredentials(cfg)) {
        return fail('missing_credentials', '未配置 QQ 机器人 appId/appSecret：到「插件 → QQ 发图」填上（与官方 QQ 插件同一套凭据）');
      }

      const resolvePeer = typeof deps.resolvePeerImpl === 'function' ? deps.resolvePeerImpl : resolvePeerDefault;
      const peer = resolvePeer(sessionIdOf(exec));
      if (peer === null) {
        return fail('not_a_qq_session', '当前不在 QQ 会话里，无法发送（Web GUI 里没有 QQ peer）');
      }

      const size = typeof args?.size === 'string' && args.size.trim() !== '' ? args.size.trim() : cfg.gen.size;
      const generate = typeof deps.generateImpl === 'function' ? deps.generateImpl : generateImage;
      const produced = await generate(cfg, { prompt, size, signal: exec?.signal }, {
        fetchImpl: deps.fetchImpl,
        downloadImpl: deps.downloadImpl,
        logger: deps.logger,
      });
      if (produced?.ok !== true) {
        return fail(produced?.reason ?? 'bad_response', produced?.message ?? '生成图片失败');
      }

      const maxBytes = maxImageBytes(cfg);
      if (produced.bytes.length === 0) return fail('empty', '生成图片字节为空');
      if (produced.bytes.length > maxBytes) {
        return fail('too_large', `生成的图片 ${formatBytes(produced.bytes.length)} 超过上限 ${cfg.maxImageMB}MB`);
      }

      let messageId = '';
      try {
        const transport = deps.transport ?? createTransport({ fetchImpl: deps.fetchImpl, logger: deps.logger });
        const sent = await deliverImage({ transport, cfg, peer, bytes: produced.bytes });
        messageId = sent.messageId;
      } catch (error) {
        deps.logger?.warn?.(`[dsh-qq-image] 生图发送失败：${describe(error)}`);
        return fail('send_failed', `发送生成的图片失败：${describe(error)}`);
      }

      /** @type {Record<string, any>} */
      const result = { ok: true, source: 'generated', bytes: produced.bytes.length, size, messageId };
      const warnings = [];

      if (args?.save === true) {
        const added = addImage({
          dir: cfg.stickerDir,
          bytes: produced.bytes,
          mime: produced.mime ?? 'image/png',
          name: `gen-${Date.now()}`,
          tags: ['generated'],
        });
        if (added.ok === true) {
          result.saved = added.name;
          if (added.duplicate === true) result.duplicate = true;
        } else {
          warnings.push(`入库失败：${added.message}`);
        }
      }

      if (warnings.length === 0) {
        const stats = libraryStats(cfg.stickerDir);
        const warning = limitsWarning(cfg, stats);
        if (warning !== '') warnings.push(warning);
      }

      if (warnings.length > 0) result.warning = warnings.join('；');
      return result;
    },
  };
}
