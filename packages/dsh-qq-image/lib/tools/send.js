/**
 * `image_send` 工具：把一张图发到当前 QQ 会话。
 *
 * 四种来源统一成一个执行路径：
 *   - `path`：本地绝对路径（**直接读字节上传**，不依赖官方插件 qqbot_send_file 的路径白名单）；
 *   - `url`：http(s) 图片（流式下载 + 体积上限）；
 *   - `sticker:<名字或标签>` / 裸 `sticker`（配合 `tag`）：从表情包库取；
 *   - `generated:<prompt>`：先调生图，再把字节发出去。
 *
 * 发送本身走 dsh-qq-core 的 REST 客户端（`uploadMedia` → `sendMedia`），
 * 不启 WebSocket、不碰官方插件的连接与会话状态；`file_type` 固定 1（图片）。
 *
 * 所有失败都收敛成 `{ok:false, reason, message}`，绝不把异常抛到工具外：
 * 模型需要的是「为什么没发出去」，不是一坨堆栈。
 */

import fs from 'node:fs';
import path from 'node:path';

import { createTransport, FILE_TYPE } from 'dsh-qq-core/transport';
import { downloadWithLimit } from 'dsh-qq-core/media';

import { checkSendAllowed } from '../throttle.js';
import { resolvePeer as resolvePeerDefault } from 'dsh-qq-core/peer';

import { hasCredentials, maxImageBytes } from '../config.js';
import { formatBytes, resolveSticker } from '../library.js';
import { generateImage } from '../generators/ark.js';

/** 工具名：与 README 一致。 */
/** 从执行上下文里拿会话标识（不同宿主版本字段名不同，兜底 unknown）。 */
function sessionKeyOf(exec) {
  const candidates = [exec?.sessionId, exec?.agent?.session?.id, exec?.agent?.id, exec?.session?.id];
  for (const c of candidates) if (typeof c === 'string' && c !== '') return c;
  return 'unknown';
}

export const TOOL_NAME = 'image_send';

/**
 * 工具描述。
 *
 * 必须写清触发条件（模型不会自己想到「我可以主动发图」），
 * 并把四种 source 的写法直接摆出来，省得它猜。
 */
export const TOOL_DESCRIPTION = [
  '把一张图片发到当前 QQ 会话。',
  '当需要发一张图时调用：本地文件用本地绝对路径做 source；网上图片用 http(s) URL；表情包用 `sticker:<名字或标签>`（或 source="sticker" + tag 参数）；想生成一张再发用 `generated:<提示词>`。',
  '可以先用表情包库：source="sticker:开心" 或 source="sticker" tag="猫"；裸 sticker 会从库里随机抽一张。',
  '图会先上传到 QQ 再以原生图片消息发出，不依赖图床。',
  '可选 caption：先发一句文字（markdown）再发图。',
  '失败时返回 {ok:false, reason, message}，reason 可能是：disabled / missing_source / missing_prompt / missing_credentials / not_a_qq_session / file_not_found / too_large / download_failed / sticker_not_found / sticker_file_missing / http_error / bad_response / send_failed。',
].join('');

/** 参数契约（隐式属性表，宿主 defineTool 会编译成 JSON Schema）。 */
export const PARAMETERS = {
  source: {
    type: 'string',
    required: true,
    description: '图片来源，四选一：本地绝对路径（/data/.../a.png）；http(s) 图片 URL；`sticker:<名字或标签>` 或 `sticker`（配合 tag）；`generated:<提示词>`',
  },
  tag: {
    type: 'string',
    description: '按标签选表情包（source 为 `sticker` 时用；也接受 `sticker:` 后面写标签）',
  },
  caption: {
    type: 'string',
    description: '可选：发图前先发一句文字',
  },
};

/**
 * 造一个失败返回。
 *
 * @param {string} reason
 * @param {string} message
 */
function fail(reason, message) {
  return { ok: false, reason, message };
}

/**
 * 把任意错误压成一句人话。
 *
 * @param {unknown} error
 * @returns {string}
 */
function describe(error) {
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') return '请求超时或被取消';
    return error.message;
  }
  return String(error);
}

/**
 * 从工具执行上下文里取当前会话 id（官方插件的映射键）。
 *
 * @param {{agent?: any, sessionId?: string}} [exec]
 * @returns {string}
 */
function sessionIdOf(exec) {
  if (typeof exec?.agent?.session?.id === 'string') return exec.agent.session.id;
  if (typeof exec?.sessionId === 'string') return exec.sessionId;
  return '';
}

/**
 * 解析 source 前缀。
 *
 * 规则：`sticker[:…]` / `generated[:…]` / `path:…` 优先；`http(s)://` 走 url；
 * 其余一律当本地路径。前缀大小写不敏感。
 *
 * @param {unknown} source
 * @returns {{kind: 'path'|'url'|'sticker'|'generated'|'', value: string}}
 */
export function parseSource(source) {
  const raw = typeof source === 'string' ? source.trim() : '';
  if (raw === '') return { kind: '', value: '' };
  const sticker = /^sticker(?::|$)/i.exec(raw);
  if (sticker !== null) return { kind: 'sticker', value: raw.slice(sticker[0].length).trim() };
  const generated = /^generated(?::|$)/i.exec(raw);
  if (generated !== null) return { kind: 'generated', value: raw.slice(generated[0].length).trim() };
  if (/^path:/i.test(raw)) return { kind: 'path', value: raw.replace(/^path:/i, '').trim() };
  if (/^https?:\/\//i.test(raw)) return { kind: 'url', value: raw };
  return { kind: 'path', value: raw };
}

/**
 * 发送图片的公共后半程：可选说明文字 → 上传 → 发媒体。
 *
 * 单独导出给 image_generate 复用，保证两条路径的发送顺序与 `file_type` 完全一致。
 * 失败**抛出**，由各工具的 try/catch 转成 `{ok:false, reason:'send_failed'}`。
 *
 * @param {{
 *   transport: ReturnType<typeof createTransport>,
 *   cfg: ReturnType<typeof import('../config.js').readConfig>,
 *   peer: {kind: string, openid: string},
 *   bytes: Uint8Array|Buffer,
 *   caption?: string,
 * }} options
 * @returns {Promise<{messageId: string, fileInfo: string}>}
 */
export async function deliverImage(options) {
  const { transport, cfg, peer } = options;
  const caption = typeof options.caption === 'string' ? options.caption.trim() : '';
  if (caption !== '') {
    await transport.sendMarkdown(cfg, peer, caption);
  }
  const fileInfo = await transport.uploadMedia(cfg, peer, FILE_TYPE.image, options.bytes);
  const sent = await transport.sendMedia(cfg, peer, fileInfo);
  return { messageId: sent?.messageId ?? '', fileInfo };
}

/**
 * 把 source 解析成图片字节（四种分支的唯一入口）。
 *
 * @param {{
 *   parsed: ReturnType<typeof parseSource>,
 *   tag: string,
 *   cfg: ReturnType<typeof import('../config.js').readConfig>,
 *   deps: any,
 *   exec: any,
 * }} context
 * @returns {Promise<{ok: true, bytes: Buffer, sticker?: string} | {ok: false, reason: string, message: string}>}
 */
async function resolveSource(context) {
  const { parsed, tag, cfg, deps, exec } = context;
  const maxBytes = maxImageBytes(cfg);

  if (parsed.kind === 'path') {
    const filePath = path.resolve(parsed.value);
    let bytes;
    try {
      bytes = await (typeof deps.readFileImpl === 'function' ? deps.readFileImpl : fs.promises.readFile)(filePath);
    } catch (error) {
      return fail('file_not_found', `读不到本地文件：${filePath}（${describe(error)}）`);
    }
    if (bytes.length === 0) return fail('empty', `本地文件是空的：${filePath}`);
    if (bytes.length > maxBytes) {
      return fail('too_large', `图片 ${formatBytes(bytes.length)} 超过上限 ${cfg.maxImageMB}MB`);
    }
    return { ok: true, bytes };
  }

  if (parsed.kind === 'url') {
    const download = typeof deps.downloadImpl === 'function' ? deps.downloadImpl : downloadWithLimit;
    const got = await download(parsed.value, maxBytes, {
      timeoutMs: cfg.timeoutMs,
      signal: exec?.signal,
      fetchImpl: deps.fetchImpl,
    });
    if (got?.ok !== true) {
      return fail(
        got?.reason === 'too_large' ? 'too_large' : 'download_failed',
        got?.message ?? '下载图片失败',
      );
    }
    if (got.bytes.length === 0) return fail('empty', '下载到的图片是空的');
    return { ok: true, bytes: got.bytes };
  }

  if (parsed.kind === 'sticker') {
    const found = resolveSticker(cfg.stickerDir, { query: parsed.value, tag });
    if (found.ok !== true) return fail(found.reason, found.message);
    if (found.bytes.length > maxBytes) {
      return fail('too_large', `表情包 ${formatBytes(found.bytes.length)} 超过上限 ${cfg.maxImageMB}MB`);
    }
    return { ok: true, bytes: found.bytes, sticker: found.name };
  }

  // generated
  if (parsed.value === '') return fail('missing_prompt', 'generated: 后面要跟生图提示词，如 `generated:一只戴墨镜的柴犬`');
  const generate = typeof deps.generateImpl === 'function' ? deps.generateImpl : generateImage;
  const produced = await generate(cfg, { prompt: parsed.value, signal: exec?.signal }, {
    fetchImpl: deps.fetchImpl,
    downloadImpl: deps.downloadImpl,
    logger: deps.logger,
  });
  if (produced?.ok !== true) {
    return {
      ok: false,
      reason: produced?.reason ?? 'bad_response',
      message: produced?.message ?? '生成图片失败',
    };
  }
  if (produced.bytes.length === 0) return fail('empty', '生成图片字节为空');
  if (produced.bytes.length > maxBytes) {
    return fail('too_large', `生成的图片 ${formatBytes(produced.bytes.length)} 超过上限 ${cfg.maxImageMB}MB`);
  }
  return { ok: true, bytes: produced.bytes };
}

/**
 * 造工具定义（纯对象，便于单测直接调 execute）。
 *
 * @param {{
 *   getConfig: () => ReturnType<typeof import('../config.js').readConfig>,
 *   transport?: ReturnType<typeof createTransport>,
 *   resolvePeerImpl?: (sessionId: string) => {kind: string, openid: string} | null,
 *   downloadImpl?: typeof downloadWithLimit,
 *   generateImpl?: typeof generateImage,
 *   readFileImpl?: (filePath: string) => Promise<Buffer>,
 *   fetchImpl?: typeof fetch,
 *   logger?: {warn?: (message: string) => void, info?: (message: string) => void},
 * }} deps
 * @returns {any}
 */
export function createSendTool(deps) {
  return {
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },

    /**
     * @param {{source?: string, tag?: string, caption?: string}} args
     * @param {{agent?: any, sessionId?: string, signal?: AbortSignal}} exec
     */
    async execute(args, exec) {
      const cfg = deps.getConfig();
      if (cfg.enabled !== true) {
        return fail('disabled', '发图未启用：到「插件 → QQ 发图」打开总开关');
      }

      const parsed = parseSource(args?.source);
      if (parsed.kind === '') {
        return fail('missing_source', 'source 不能为空：本地路径 / http(s) URL / `sticker:<名字或标签>` / `generated:<提示词>`');
      }
      if (parsed.kind === 'generated' && parsed.value === '') {
        return fail('missing_prompt', 'generated: 后面要跟生图提示词');
      }

      /**
       * 防刷屏闸门：模型可以自主发图（persona 里已授权），所以这里必须有上限。
       * 超限不抛错，返回可读的 rate_limited / cooldown，让模型自己决定等还是改口。
       */
      const gate = checkSendAllowed(sessionKeyOf(exec), cfg.send);
      if (gate.ok !== true) {
        return fail(gate.reason, gate.message);
      }

      if (!hasCredentials(cfg)) {
        return fail('missing_credentials', '未配置 QQ 机器人 appId/appSecret：到「插件 → QQ 发图」填上（与官方 QQ 插件同一套凭据）');
      }

      const resolvePeer = typeof deps.resolvePeerImpl === 'function' ? deps.resolvePeerImpl : resolvePeerDefault;
      const peer = resolvePeer(sessionIdOf(exec));
      if (peer === null) {
        return fail('not_a_qq_session', '当前不在 QQ 会话里，无法发送（Web GUI 里没有 QQ peer）');
      }

      const tag = typeof args?.tag === 'string' ? args.tag.trim() : '';
      const resolved = await resolveSource({ parsed, tag, cfg, deps, exec });
      if (resolved.ok !== true) return resolved;

      try {
        const transport = deps.transport ?? createTransport({ fetchImpl: deps.fetchImpl, logger: deps.logger });
        const sent = await deliverImage({
          transport,
          cfg,
          peer,
          bytes: resolved.bytes,
          caption: typeof args?.caption === 'string' ? args.caption : '',
        });
        return {
          ok: true,
          source: parsed.kind,
          bytes: resolved.bytes.length,
          messageId: sent.messageId,
          ...(resolved.sticker === undefined ? {} : { sticker: resolved.sticker }),
        };
      } catch (error) {
        deps.logger?.warn?.(`[dsh-qq-image] 发图失败：${describe(error)}`);
        return fail('send_failed', `发送图片失败：${describe(error)}`);
      }
    },
  };
}
