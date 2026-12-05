/**
 * 媒体下载：带**流式体积检查**的 fetch → Buffer。
 *
 * 为什么必须流式：视频动辄几十 MB，等 `arrayBuffer()` 下完再判断体积，等于白花流量和内存，
 * 还可能把进程拖到超时。这里一边读 chunk 一边累计字节数，任何一刻超过上限就
 * `cancel()` 掉响应体并返回 `{ok:false, reason:'too_large'}`——不下载完再判断。
 *
 * 下载失败不抛：图片/视频只是「锦上添花」，一张图下不动不该让整次分享失败，
 * 由调用方决定跳过还是报错。
 */

/**
 * 下载一个资源，超过 `maxBytes` 立刻放弃。
 *
 * @param {string} url
 * @param {number} maxBytes 体积上限（字节）
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number, signal?: AbortSignal }} [options]
 * @returns {Promise<
 *   { ok: true, bytes: Buffer, mime: string } |
 *   { ok: false, reason: 'too_large'|'download_failed', message: string, bytes?: number }
 * >}
 */
export async function downloadWithLimit(url, maxBytes, options = {}) {
  const fetchImpl = typeof options.fetchImpl === 'function'
    ? options.fetchImpl
    : (...args) => globalThis.fetch(...args);
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : Infinity;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 20000;
  const signal = options.signal ?? AbortSignal.timeout(timeoutMs);

  let response;
  try {
    response = await fetchImpl(url, { method: 'GET', signal });
  } catch (error) {
    return { ok: false, reason: 'download_failed', message: `下载失败：${describe(error)}` };
  }
  if (!response || response.ok !== true) {
    return { ok: false, reason: 'download_failed', message: `下载失败：HTTP ${response?.status ?? 'unknown'}` };
  }

  // 有 Content-Length 就先按它拦一刀，连读都不用读。
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > limit) {
    try {
      await response.body?.cancel?.();
    } catch { /* 取消失败不影响结论 */ }
    return { ok: false, reason: 'too_large', message: `体积 ${formatBytes(declared)} 超过上限 ${formatBytes(limit)}`, bytes: declared };
  }

  const mime = response.headers?.get?.('content-type') ?? '';

  // 没有 body 流（极少数实现）就退回一次性读，但读完仍要判体积。
  if (response.body === null || response.body === undefined || typeof response.body.getReader !== 'function') {
    let buffer;
    try {
      buffer = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      return { ok: false, reason: 'download_failed', message: `下载失败：${describe(error)}` };
    }
    if (buffer.length > limit) {
      return { ok: false, reason: 'too_large', message: `体积 ${formatBytes(buffer.length)} 超过上限 ${formatBytes(limit)}`, bytes: buffer.length };
    }
    return { ok: true, bytes: buffer, mime };
  }

  const reader = response.body.getReader();
  /** @type {Buffer[]} */
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done === true) break;
      if (value === null || value === undefined) continue;
      const chunk = Buffer.from(value);
      total += chunk.length;
      if (total > limit) {
        try {
          await reader.cancel();
        } catch { /* 取消失败不影响结论 */ }
        return { ok: false, reason: 'too_large', message: `已下载 ${formatBytes(total)}，超过上限 ${formatBytes(limit)}`, bytes: total };
      }
      chunks.push(chunk);
    }
  } catch (error) {
    return { ok: false, reason: 'download_failed', message: `下载中断：${describe(error)}` };
  }

  return { ok: true, bytes: Buffer.concat(chunks), mime };
}

/**
 * 人类可读的体积，用于返回给模型看的 message。
 *
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '?';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

/**
 * 把任意错误压成一句人话（含超时/中止的区分）。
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
