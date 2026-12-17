/**
 * QQ REST 客户端：只调 HTTP 接口，**不启 WebSocket**。
 *
 * 为什么不复用官方插件的发送通道：官方插件（@tencent-connect/dsh-qqbot）持有自己的
 * WS 连接与会话状态，从外面调它的内部对象既脆又容易打架。这里按官方开放平台的
 * REST 协议自己发主动消息（不带 msg_id 就是主动消息），两边互不干扰——官方插件照旧
 * 收消息、回消息，我们只往同一个 openid 里投递内容。
 *
 * 为什么不用图床（关键）：
 *   QQ 的 markdown 卡片 / 图片消息要求图片是「QQ 自己的资源」，外网域名会被拒
 *   （错误码 40034141）。用第三方图床还会多一次外链审核与失效风险。所以我们把图片/视频
 *   **字节**用 `/files` 接口上传，拿到 `file_info`，再用 `msg_type=7` 发出——
 *   这条路上没有外网 URL，不受 40034141 限制，也不依赖任何图床。
 *
 * 凭据与 token：
 *   `POST https://api.bot.qq.com/app/getAppAccessToken` body `{appId, clientSecret}` →
 *   `{access_token, expires_in}`。缓存到 `expires_in-120s`；接口回 401 时强制重取一次
 *   （token 被平台提前失效是常态，不能只靠过期时间）。
 *
 * 域名（2026-08-10 起 QQ 开放平台统一域名）：
 *   生产/沙箱统一 https://api.bot.qq.com；旧的 api.sgroup.qq.com 仍可通，但已是遗留域。
 *   与官方插件 @tencent-connect/dsh-qqbot 0.5.6（SDK 1.1.0）保持一致。
 */

/** 换 token 的地址。 */
export const TOKEN_URL = 'https://api.bot.qq.com/app/getAppAccessToken';

/** 开放平台 API 根。 */
export const API_BASE = 'https://api.bot.qq.com';

/** `file_type`：1=图片 2=视频 3=语音 4=文件。首次上线只做 1 和 2。 */
export const FILE_TYPE = Object.freeze({ image: 1, video: 2, voice: 3, file: 4 });

/** 提前多久认为 token 过期（秒）。 */
const EXPIRY_SAFETY_SECONDS = 120;

/** QQ 接口错误：带上 HTTP 状态与平台 code，方便工具层给出准确 message。 */
export class QqApiError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string|number, body?: unknown }} [details]
   */
  constructor(message, details = {}) {
    super(message);
    this.name = 'QqApiError';
    if (details.status !== undefined) this.status = details.status;
    if (details.code !== undefined) this.code = details.code;
    if (details.body !== undefined) this.body = details.body;
  }
}

/**
 * 消息路径：c2c → `/v2/users/{openid}/messages`；group → `/v2/groups/{openid}/messages`。
 *
 * @param {{kind: string, openid: string}} peer
 * @returns {string}
 */
export function messagePath(peer) {
  return peer.kind === 'group'
    ? `/v2/groups/${peer.openid}/messages`
    : `/v2/users/${peer.openid}/messages`;
}

/**
 * 上传路径：把 `/messages` 换成 `/files`。
 *
 * @param {{kind: string, openid: string}} peer
 * @returns {string}
 */
export function filesPath(peer) {
  return peer.kind === 'group'
    ? `/v2/groups/${peer.openid}/files`
    : `/v2/users/${peer.openid}/files`;
}

/**
 * 造一个 REST 客户端。
 *
 * 方法签名都把 `cfg` 放在第一个参数：配置是 volatile 的，调用方每次现读，
 * 客户端只做「无状态请求 + token 缓存」，不持有过期配置。
 *
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   tokenUrl?: string,
 *   apiBase?: string,
 *   now?: () => number,
 *   logger?: { warn?: (m: string) => void, info?: (m: string) => void },
 * }} [options]
 */
export function createTransport(options = {}) {
  const fetchImpl = typeof options.fetchImpl === 'function'
    ? options.fetchImpl
    : (...args) => globalThis.fetch(...args);
  const tokenUrl = typeof options.tokenUrl === 'string' && options.tokenUrl !== '' ? options.tokenUrl : TOKEN_URL;
  const apiBase = typeof options.apiBase === 'string' && options.apiBase !== '' ? options.apiBase : API_BASE;
  const now = typeof options.now === 'function' ? options.now : Date.now;
  const logger = options.logger;

  /** appId → {token, expiresAt(ms)} */
  const tokens = new Map();

  /**
   * 取 access_token（带缓存）。401 重试用 `{force:true}` 绕过缓存。
   *
   * @param {ReturnType<typeof import('./config.js').readConfig>} cfg
   * @param {{force?: boolean}} [opts]
   * @returns {Promise<string>}
   */
  async function getToken(cfg, opts = {}) {
    const appId = typeof cfg?.appId === 'string' ? cfg.appId.trim() : '';
    const clientSecret = typeof cfg?.appSecret === 'string' ? cfg.appSecret.trim() : '';
    if (appId === '' || clientSecret === '') {
      throw new QqApiError('缺少 QQ 机器人 appId/appSecret', { code: 'missing_credentials' });
    }

    const cached = tokens.get(appId);
    if (opts.force !== true && cached !== undefined && now() < cached.expiresAt) return cached.token;

    let response;
    try {
      response = await fetchImpl(tokenUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ appId, clientSecret }),
        signal: AbortSignal.timeout(cfg.timeoutMs ?? 20000),
      });
    } catch (error) {
      throw new QqApiError(`获取 access_token 失败：${describe(error)}`);
    }
    if (!response || response.ok !== true) {
      throw new QqApiError(`获取 access_token 失败：HTTP ${response?.status ?? 'unknown'}`, { status: response?.status });
    }

    let data;
    try {
      data = await response.json();
    } catch {
      throw new QqApiError('获取 access_token 失败：响应不是合法 JSON');
    }
    const token = typeof data?.access_token === 'string' ? data.access_token : '';
    if (token === '') throw new QqApiError('获取 access_token 失败：响应里没有 access_token', { body: data });

    const expiresIn = Number(data?.expires_in);
    const ttlSeconds = Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 7200;
    const ttlMs = Math.max(30, ttlSeconds - EXPIRY_SAFETY_SECONDS) * 1000;
    tokens.set(appId, { token, expiresAt: now() + ttlMs });
    logger?.info?.(`[dsh-qq-share] 已刷新 access_token（appId=${appId}，${Math.round(ttlMs / 1000)}s 后过期）`);
    return token;
  }

  /**
   * 发一个 JSON 请求；401 时强制刷新 token 再试一次（只重试一次）。
   *
   * @param {ReturnType<typeof import('./config.js').readConfig>} cfg
   * @param {'POST'|'GET'} method
   * @param {string} apiPath
   * @param {unknown} body
   * @returns {Promise<any>} 解析后的响应体（可能是空对象）
   */
  async function request(cfg, method, apiPath, body) {
    /**
     * @param {string} token
     * @returns {Promise<Response>}
     */
    const send = (token) => fetchImpl(`${apiBase}${apiPath}`, {
      method,
      headers: {
        authorization: `QQBot ${token}`,
        'content-type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(cfg.timeoutMs ?? 20000),
    });

    let token = await getToken(cfg);
    let response;
    try {
      response = await send(token);
    } catch (error) {
      throw new QqApiError(`QQ 接口请求失败：${describe(error)}`);
    }
    if (response?.status === 401) {
      // 先把 401 的响应体读掉，否则连接会被占着等 GC（实测能攒出一堆 pending socket）。
      try {
        await response.text?.();
      } catch { /* 读不掉就算了 */ }
      token = await getToken(cfg, { force: true });
      try {
        response = await send(token);
      } catch (error) {
        throw new QqApiError(`QQ 接口请求失败：${describe(error)}`);
      }
    }

    const text = typeof response?.text === 'function' ? await response.text() : '';
    let data = {};
    if (text !== '') {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }
    if (response?.ok !== true) {
      throw new QqApiError(
        `QQ 接口失败：HTTP ${response?.status ?? 'unknown'}${formatPlatformCode(data)}`,
        { status: response?.status, code: data?.code, body: data },
      );
    }
    return data;
  }

  return {
    /**
     * @param {ReturnType<typeof import('./config.js').readConfig>} cfg
     * @param {{force?: boolean}} [opts]
     */
    getToken,

    /** 清掉 token 缓存（测试用）。 */
    reset() {
      tokens.clear();
    },

    /**
     * 发 markdown 文本块：`{msg_type:2, markdown:{content}}`。
     *
     * @param {ReturnType<typeof import('./config.js').readConfig>} cfg
     * @param {{kind: string, openid: string}} peer
     * @param {string} content
     * @returns {Promise<{messageId: string, raw: any}>}
     */
    async sendMarkdown(cfg, peer, content) {
      const data = await request(cfg, 'POST', messagePath(peer), {
        msg_type: 2,
        markdown: { content: String(content ?? '') },
      });
      return { messageId: typeof data?.id === 'string' ? data.id : '', raw: data };
    },

    /**
     * 上传媒体字节：`{file_type, file_data:<base64>, srv_send_msg:false}` → `file_info`。
     *
     * @param {ReturnType<typeof import('./config.js').readConfig>} cfg
     * @param {{kind: string, openid: string}} peer
     * @param {number} fileType FILE_TYPE.image / FILE_TYPE.video
     * @param {Uint8Array|Buffer} bytes
     * @returns {Promise<string>} file_info
     */
    async uploadMedia(cfg, peer, fileType, bytes) {
      const base64 = Buffer.from(bytes).toString('base64');
      const data = await request(cfg, 'POST', filesPath(peer), {
        file_type: fileType,
        file_data: base64,
        srv_send_msg: false,
      });
      const fileInfo = typeof data?.file_info === 'string' ? data.file_info : '';
      if (fileInfo === '') {
        throw new QqApiError('上传成功但响应里没有 file_info', { body: data });
      }
      return fileInfo;
    },

    /**
     * 发媒体：`{msg_type:7, media:{file_info}}`。
     *
     * @param {ReturnType<typeof import('./config.js').readConfig>} cfg
     * @param {{kind: string, openid: string}} peer
     * @param {string} fileInfo 上一步拿到的 file_info
     * @returns {Promise<{messageId: string, raw: any}>}
     */
    async sendMedia(cfg, peer, fileInfo) {
      const data = await request(cfg, 'POST', messagePath(peer), {
        msg_type: 7,
        media: { file_info: fileInfo },
      });
      return { messageId: typeof data?.id === 'string' ? data.id : '', raw: data };
    },
  };
}

/** 把平台错误码塞进一行文案（有就带上，没有就不加）。 */
function formatPlatformCode(data) {
  const code = data?.code;
  if (code === undefined || code === null || code === '') return '';
  const message = typeof data?.message === 'string' && data.message !== '' ? `，${data.message}` : '';
  return `（code=${code}${message}）`;
}

/** 把任意错误压成一句人话。 */
function describe(error) {
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') return '请求超时或被取消';
    return error.message;
  }
  return String(error);
}
