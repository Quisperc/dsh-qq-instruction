/**
 * Twitter/X provider：链接 → status id → fxtwitter 归一化后的 post。
 *
 * 为什么用 fxtwitter（api.fxtwitter.com）：免 key、免登录、直接给结构化 JSON，
 * 且 media 里带**原图**（`?name=orig`）和 mp4 直链。我们自己把字节下下来上传给 QQ，
 * 不需要任何图床（详见 lib/transport.js 顶部关于 40034141 的说明）。
 *
 * 防御性解析是硬要求：fxtwitter 的 media 可能是 `{}`，`all` / `photos` / `videos`
 * 任意一个都可能缺，单个条目也可能缺 url/宽高/时长。任何一处都不允许抛出。
 */

export const PROVIDER_ID = 'twitter';

/** 推文链接的匹配式（按协议原样实现）。捕获组 1 = status id。 */
export const STATUS_URL_PATTERN = /(?:^|\.)?(?:x|twitter)\.com\/[^/]+\/status\/(\d+)/i;

/** fxtwitter 的推文详情端点前缀。 */
export const DEFAULT_API_BASE = 'https://api.fxtwitter.com/2/status/';

/** @param {unknown} value @returns {string} */
const asString = (value) => (typeof value === 'string' ? value : '');

/**
 * 数字归一：只有有限数字才保留，其余返回 null（渲染时按「缺字段」省略）。
 *
 * @param {unknown} value
 * @returns {number | null}
 */
const asNumber = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

/** @param {unknown} value @returns {any[]} */
const asArray = (value) => (Array.isArray(value) ? value : []);

/**
 * 用给定的链接串匹配出 status id。
 *
 * @param {unknown} url 可能是裸域名（`x.com/a/status/1`），也可能混在整段文字里
 * @returns {{statusId: string} | null}
 */
export function matchStatusUrl(url) {
  if (typeof url !== 'string') return null;
  const hit = STATUS_URL_PATTERN.exec(url);
  if (hit === null) return null;
  return { statusId: hit[1] };
}

/**
 * 归一化一条图片。
 *
 * @param {unknown} entry
 * @returns {{url: string, width: number|null, height: number|null, alt: string} | null}
 */
export function normalizePhoto(entry) {
  if (entry === null || typeof entry !== 'object') return null;
  const url = asString(entry.url).trim();
  if (url === '') return null;
  return {
    url,
    width: asNumber(entry.width),
    height: asNumber(entry.height),
    alt: asString(entry.altText ?? entry.alt_text),
  };
}

/**
 * 归一化一条视频。
 *
 * @param {unknown} entry
 * @returns {{url: string, thumbnail: string, durationSec: number|null, width: number|null, height: number|null} | null}
 */
export function normalizeVideo(entry) {
  if (entry === null || typeof entry !== 'object') return null;
  const url = asString(entry.url).trim();
  if (url === '') return null;
  return {
    url,
    thumbnail: asString(entry.thumbnail_url ?? entry.thumbnail),
    // 只认 `duration`（秒）。不从 `duration_ms` 猜：单位猜错的后果是「26 秒」被当成毫秒。
    durationSec: asNumber(entry.duration),
    width: asNumber(entry.width),
    height: asNumber(entry.height),
  };
}

/** 去重（按 url），保序。 */
function dedupeByUrl(list) {
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (item === null || seen.has(item.url)) continue;
    seen.add(item.url);
    out.push(item);
  }
  return out;
}

/**
 * 把 fxtwitter 的响应归一化成包内统一的 post 形状。
 *
 * @param {any} payload fxtwitter 的 JSON
 * @param {{ statusId?: string }} [options] 请求时用的 id（响应里缺 id 时兜底）
 * @returns {{
 *   provider: 'twitter', statusId: string, url: string, text: string, createdAt: string,
 *   author: {name: string, screen_name: string, avatar_url: string},
 *   stats: {likes?: number, reposts?: number, replies?: number, views?: number},
 *   media: {photos: any[], video: any|null},
 * } | null}
 */
export function normalizePost(payload, options = {}) {
  if (payload === null || typeof payload !== 'object') return null;
  // code 缺省时也照样解析（有的镜像不返回 code）；给了但不是 200 就认为没内容。
  if (payload.code !== undefined && asNumber(payload.code) !== null && asNumber(payload.code) !== 200) return null;

  const status = payload.status ?? payload.tweet ?? null;
  if (status === null || typeof status !== 'object') return null;

  const author = status.author !== null && typeof status.author === 'object' ? status.author : {};
  const media = status.media !== null && typeof status.media === 'object' ? status.media : {};
  const all = asArray(media.all);

  // 优先用 photos / videos；**非空才采信**，否则从 all 里按 type 推。
  // 两条路都要能走：只给 all 的老响应、只给 photos 的新响应、以及 photos 为空但 all 有图的怪响应。
  const listedPhotos = asArray(media.photos);
  const listedVideos = asArray(media.videos);
  const rawPhotos = listedPhotos.length > 0 ? listedPhotos : all.filter((item) => item?.type === 'photo');
  const rawVideos = listedVideos.length > 0
    ? listedVideos
    : all.filter((item) => item?.type === 'video' || item?.type === 'gif');

  const photos = dedupeByUrl(rawPhotos.map(normalizePhoto));
  // 一条推文只发一个视频：取第一个有 url 的。
  const video = dedupeByUrl(rawVideos.map(normalizeVideo))[0] ?? null;

  const statusId = asString(status.id).trim() || asString(options.statusId).trim();
  const screenName = asString(author.screen_name).trim();
  const url = asString(status.url).trim()
    || (statusId === '' ? '' : `https://x.com/i/status/${statusId}`);

  /** @type {Record<string, number>} */
  const stats = {};
  for (const key of ['likes', 'reposts', 'replies', 'views']) {
    const value = asNumber(status[key]);
    if (value !== null) stats[key] = value;
  }

  return {
    provider: PROVIDER_ID,
    statusId,
    url,
    text: asString(status.text),
    createdAt: asString(status.created_at),
    author: {
      name: asString(author.name).trim(),
      screen_name: screenName,
      avatar_url: asString(author.avatar_url),
    },
    stats,
    media: { photos, video },
  };
}

/**
 * 造 Twitter provider。
 *
 * `fetchImpl` 可注入：单测全 mock，不连真网。
 *
 * @param {{ fetchImpl?: typeof fetch, apiBase?: string }} [options]
 * @returns {{
 *   id: 'twitter',
 *   match: (url: string) => {statusId: string} | null,
 *   fetchPost: (statusId: string, options?: {signal?: AbortSignal, timeoutMs?: number}) => Promise<any>,
 * }}
 */
export function createTwitterProvider(options = {}) {
  const fetchImpl = typeof options.fetchImpl === 'function'
    ? options.fetchImpl
    : (...args) => globalThis.fetch(...args);
  const apiBase = typeof options.apiBase === 'string' && options.apiBase !== ''
    ? options.apiBase
    : DEFAULT_API_BASE;

  return {
    id: PROVIDER_ID,
    match: matchStatusUrl,
    /**
     * 抓一条推文。失败一律 throw（由工具转成 fetch_failed），因为这里拿不到
     * 「该给模型看哪个 reason」的上下文。
     *
     * @param {string} statusId 纯数字 id
     * @param {{signal?: AbortSignal, timeoutMs?: number}} [fetchOptions]
     */
    async fetchPost(statusId, fetchOptions = {}) {
      const id = String(statusId ?? '').trim();
      if (!/^\d+$/.test(id)) throw new Error(`推文 id 非法：${id}`);

      const timeoutMs = Number.isFinite(fetchOptions.timeoutMs) && fetchOptions.timeoutMs > 0
        ? fetchOptions.timeoutMs
        : 20000;
      const signal = fetchOptions.signal ?? AbortSignal.timeout(timeoutMs);

      const response = await fetchImpl(`${apiBase}${id}`, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal,
      });
      if (!response || response.ok !== true) {
        throw new Error(`fxtwitter 请求失败：HTTP ${response?.status ?? 'unknown'}`);
      }

      let payload;
      try {
        payload = await response.json();
      } catch {
        throw new Error('fxtwitter 返回的不是合法 JSON');
      }

      const post = normalizePost(payload, { statusId: id });
      if (post === null) throw new Error('fxtwitter 响应里没有推文内容（可能已删除/受保护）');
      return post;
    },
  };
}
