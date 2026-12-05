/**
 * `share_post` 工具：链接 → 解析 → **原生媒体流**直接发到当前 QQ 会话。
 *
 * 发送顺序是固定的，不能调换：
 *   1. markdown 文本块（作者 + 正文摘要 + 互动数据 + 链接）
 *   2. 按原顺序发图片（最多 `maxImages` 张）
 *   3. 视频能发则发；超时长/超大就不发，并在第 1 步的 markdown 末尾留一行提示
 *
 * 「视频发不发」必须在发 markdown **之前**就定下来：QQ 主动消息不能补发文字，
 * 分两条既多花配额也对不上。所以这里会先把视频字节下下来（带体积上限），
 * 再渲染、再发送。代价是文本块晚几百毫秒，换来提示与内容严格一致。
 *
 * 所有网络/解析错误都在这里收敛成 `{ok:false, reason, message}`，绝不抛到工具外：
 * 抛错会让模型看到一坨堆栈，而它真正需要的是「为什么没发出去」。
 */

import { hasCredentials } from '../config.js';
import { downloadWithLimit } from '../media.js';
import { buildMarkdown, buildTitle } from '../render.js';
import { createTransport, FILE_TYPE } from '../transport.js';
import { registry as defaultRegistry } from '../providers/index.js';
import { resolvePeer as resolvePeerDefault } from '../peer.js';

/** 工具名：与 README、whale 白名单必须一致。 */
export const TOOL_NAME = 'share_post';

/** 1 MB 的字节数。 */
const MB = 1024 * 1024;

/**
 * 工具描述。
 *
 * 必须写清触发条件（模型不会自己想到「链接可以解析成媒体」这件事），
 * 并把「不发视频」的降级行为提前说清楚。
 */
export const TOOL_DESCRIPTION = [
  '把 Twitter/X 的推文链接解析成正文、作者与互动数据，并把图片/视频作为**原生媒体**直接发到当前 QQ 会话。',
  '当消息里出现 x.com/twitter.com 的链接时调用；它会抓取推文正文与图片/视频并直接发到当前 QQ 会话。',
  '发送顺序固定：先发一段 markdown（作者+正文摘要+互动数据+原链接），再按顺序发图片（最多 maxImages 张），最后发视频。',
  '视频超过时长或体积上限时不会发视频，只在文字末尾加一行「点链接看原推」。',
  'send=false 只解析并返回结果、不发送（调试用）。',
  '失败时返回 {ok:false, reason, message}，reason 可能是：unsupported_provider / not_a_qq_session / missing_credentials / fetch_failed / no_content / send_failed / disabled。',
].join('');

/**
 * 参数契约（隐式属性表，宿主 `defineTool` 会编译成 JSON Schema）。
 *
 * 这里用普通对象而不是 schemastery：`defineTool` 的参数编译只接受这种隐式表。
 * 字段语义与 README 一一对应。
 */
export const PARAMETERS = {
  url: {
    type: 'string',
    required: true,
    description: '推文链接，如 https://x.com/user/status/123 或 https://twitter.com/user/status/123（裸域名也认）',
  },
  send: {
    type: 'boolean',
    default: true,
    description: 'true（默认）= 解析并发到当前 QQ 会话；false = 只解析并返回结果，不发送（调试用）',
  },
};

/** 造一个失败返回。 */
function fail(reason, message) {
  return { ok: false, reason, message };
}

/** 把任意错误压成一句人话。 */
function describe(error) {
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') return '请求超时或被取消';
    return error.message;
  }
  return String(error);
}

/**
 * 造工具定义（纯对象，便于单测直接调 execute）。
 *
 * @param {{
 *   getConfig: () => ReturnType<typeof import('../config.js').readConfig>,
 *   registry?: ReturnType<typeof import('../providers/index.js').createRegistry>,
 *   transport?: ReturnType<typeof createTransport>,
 *   resolvePeerImpl?: (sessionId: string) => {kind: string, openid: string, appId?: string} | null,
 *   downloadImpl?: typeof downloadWithLimit,
 *   fetchImpl?: typeof fetch,
 *   logger?: { warn?: (m: string) => void, info?: (m: string) => void },
 * }} deps
 * @returns {any}
 */
export function createShareTool(deps) {
  const getConfig = deps.getConfig;
  const logger = deps.logger;

  return {
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },

    /**
     * @param {{url?: string, send?: boolean}} args
     * @param {{agent?: any, signal?: AbortSignal}} exec
     */
    async execute(args, exec) {
      const cfg = getConfig();
      const url = typeof args?.url === 'string' ? args.url.trim() : '';
      const send = args?.send !== false;

      // 1) 总开关
      if (cfg.enabled !== true) {
        return fail('disabled', '分享解析未启用：到「插件 → QQ 分享解析」打开总开关');
      }

      // 2) 链接 → provider（未知域名不猜）
      const match = (deps.registry ?? defaultRegistry).match(url);
      if (match === null || match === undefined) {
        return fail(
          'unsupported_provider',
          url === ''
            ? 'url 不能为空；目前只支持 x.com / twitter.com 的推文链接'
            : `不支持的链接：${url}（目前只支持 x.com / twitter.com 的推文）`,
        );
      }

      // 3) 只解析模式：不需要凭据，也不需要 QQ 会话
      if (!send) {
        const parsed = await fetchPost(match, cfg, exec);
        if (parsed.ok !== true) return parsed;
        const post = parsed.post;
        const photos = Array.isArray(post.media?.photos) ? post.media.photos : [];
        const video = post.media?.video ?? null;
        if (post.text === '' && photos.length === 0 && video === null) {
          return fail('no_content', '这条推文没有可发送的正文或媒体（可能已删除/受保护）');
        }
        return {
          ok: true,
          provider: match.provider.id,
          title: buildTitle(post),
          markdown: buildMarkdown(post, cfg),
          images: Math.min(photos.length, cfg.maxImages),
          video: video !== null,
          sent: false,
        };
      }

      // 4) 凭据必须显式配置（代码里不写死任何 bot 身份）
      if (!hasCredentials(cfg)) {
        return fail(
          'missing_credentials',
          '未配置 QQ 机器人 appId/appSecret：到「插件 → QQ 分享解析」填上（与官方 QQ 插件同一套凭据）',
        );
      }

      // 5) 当前会话必须是 QQ 会话（从官方插件的 model-prefs 反查 peer）
      const sessionId = typeof exec?.agent?.session?.id === 'string'
        ? exec.agent.session.id
        : (typeof exec?.sessionId === 'string' ? exec.sessionId : '');
      const resolvePeer = deps.resolvePeerImpl ?? resolvePeerDefault;
      const peer = resolvePeer(sessionId);
      if (peer === null) {
        return fail('not_a_qq_session', '当前不在 QQ 会话里，无法发送（在 Web GUI 里只能 send=false 解析）');
      }

      // 6) 抓推文
      const parsed = await fetchPost(match, cfg, exec);
      if (parsed.ok !== true) return parsed;
      const post = parsed.post;

      const photos = Array.isArray(post.media?.photos) ? post.media.photos : [];
      const video = post.media?.video ?? null;
      if (post.text === '' && photos.length === 0 && video === null) {
        return fail('no_content', '这条推文没有可发送的正文或媒体（可能已删除/受保护）');
      }

      const transport = deps.transport ?? createTransport({ fetchImpl: deps.fetchImpl, logger });
      const download = deps.downloadImpl ?? downloadWithLimit;
      /** @type {string[]} */
      const warnings = [];

      // 7) 预取图片（逐张流式体积检查；失败的跳过，不影响其它内容）
      /** @type {{bytes: Buffer, source: string}[]} */
      const images = [];
      if (cfg.maxImages > 0) {
        for (const photo of photos.slice(0, cfg.maxImages)) {
          const got = await download(photo.url, cfg.maxImageMB * MB, {
            timeoutMs: cfg.timeoutMs,
            signal: exec?.signal,
            fetchImpl: deps.fetchImpl,
          });
          if (got?.ok !== true) {
            warnings.push(`图片跳过：${got?.reason === 'too_large' ? '超过体积上限' : '下载失败'}`);
            continue;
          }
          images.push({ bytes: got.bytes, source: photo.url });
        }
      }

      // 8) 预取视频：先按时长拦，再按体积拦（边下边数，超了立刻放弃）
      /** @type {Buffer | null} */
      let videoBytes = null;
      let videoSkipped = false;
      if (video !== null) {
        const duration = video.durationSec;
        if (typeof duration === 'number' && Number.isFinite(duration) && duration > cfg.maxVideoSeconds) {
          videoSkipped = true;
        } else {
          const got = await download(video.url, cfg.maxVideoMB * MB, {
            timeoutMs: cfg.timeoutMs,
            signal: exec?.signal,
            fetchImpl: deps.fetchImpl,
          });
          if (got?.ok === true) {
            videoBytes = got.bytes;
          } else {
            videoSkipped = true;
            warnings.push(`视频跳过：${got?.reason === 'too_large' ? '超过体积上限' : '下载失败'}`);
          }
        }
      }

      // markdown 必须在发送前定稿：视频降级的提示要跟正文在同一条消息里
      const markdown = buildMarkdown(post, cfg, { videoSkipped });
      const title = buildTitle(post);

      // 9) 发送：先文字，再图片，最后视频
      /** @type {string[]} */
      const messageIds = [];
      try {
        const result = await transport.sendMarkdown(cfg, peer, markdown);
        if (typeof result?.messageId === 'string' && result.messageId !== '') messageIds.push(result.messageId);
      } catch (error) {
        logger?.warn?.(`[dsh-qq-share] 发送文字块失败：${describe(error)}`);
        return fail('send_failed', `发送文字块失败：${describe(error)}`);
      }

      let sentImages = 0;
      for (const image of images) {
        try {
          const fileInfo = await transport.uploadMedia(cfg, peer, FILE_TYPE.image, image.bytes);
          const result = await transport.sendMedia(cfg, peer, fileInfo);
          if (typeof result?.messageId === 'string' && result.messageId !== '') messageIds.push(result.messageId);
          sentImages += 1;
        } catch (error) {
          warnings.push(`图片发送失败：${describe(error)}`);
          logger?.warn?.(`[dsh-qq-share] 图片发送失败：${describe(error)}`);
        }
      }

      if (videoBytes !== null) {
        try {
          const fileInfo = await transport.uploadMedia(cfg, peer, FILE_TYPE.video, videoBytes);
          const result = await transport.sendMedia(cfg, peer, fileInfo);
          if (typeof result?.messageId === 'string' && result.messageId !== '') messageIds.push(result.messageId);
        } catch (error) {
          videoBytes = null;
          warnings.push(`视频发送失败：${describe(error)}`);
          logger?.warn?.(`[dsh-qq-share] 视频发送失败：${describe(error)}`);
        }
      }

      return {
        ok: true,
        provider: match.provider.id,
        title,
        markdown,
        images: sentImages,
        video: videoBytes !== null,
        sent: true,
        messageIds,
        ...(warnings.length === 0 ? {} : { warnings }),
      };
    },
  };
}

/**
 * 抓推文并把异常收敛成结果对象。
 *
 * @param {{provider: any, statusId: string}} match
 * @param {ReturnType<typeof import('../config.js').readConfig>} cfg
 * @param {{signal?: AbortSignal}} [exec]
 * @returns {Promise<{ok: true, post: any} | {ok: false, reason: string, message: string}>}
 */
async function fetchPost(match, cfg, exec) {
  try {
    const post = await match.provider.fetchPost(match.statusId, {
      timeoutMs: cfg.timeoutMs,
      signal: exec?.signal,
    });
    if (post === null || typeof post !== 'object') {
      return fail('fetch_failed', '抓取推文失败：解析结果为空');
    }
    return { ok: true, post };
  } catch (error) {
    return fail('fetch_failed', `抓取推文失败：${describe(error)}`);
  }
}
