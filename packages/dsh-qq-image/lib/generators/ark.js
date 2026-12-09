/**
 * 云端生图：火山方舟（Ark）的 `/images/generations` 协议。
 *
 * 为什么单独放 generators/：生图供应商以后可能增加（OpenAI 兼容、即梦、SD WebUI…），
 * 工具层只负责「拿到字节 → 上传发出」，协议差异留在这一层。ark 的实现刻意按
 * OpenAI 兼容格式写（`Authorization: Bearer` + `{model,prompt,n,size,response_format}`），
 * 所以任何兼容该协议的端点（换 gen.baseUrl 即可）也能直接用。
 *
 * 两种响应都兼容：
 *   - `data[0].b64_json`：直接 base64 解码成字节（首选，少一次网络往返）；
 *   - `data[0].url`：再走 `downloadWithLimit` 下载（带体积上限与超时）。
 *
 * 所有失败都收敛成 `{ok:false, reason, message}`，绝不抛——工具层要把它原样回给模型。
 */

import { downloadWithLimit } from 'dsh-qq-core/media';

import { extOf, mimeOfExt } from '../library.js';

/** 生图请求路径（拼在 baseUrl 后面）。 */
export const GENERATIONS_PATH = '/images/generations';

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
 * 拼出生图接口地址（容忍 baseUrl 末尾带斜杠）。
 *
 * @param {string} baseUrl
 * @returns {string}
 */
export function generationsUrl(baseUrl) {
  return `${String(baseUrl ?? '').replace(/\/+$/, '')}${GENERATIONS_PATH}`;
}

/**
 * 调一次生图，返回图片字节。
 *
 * @param {ReturnType<typeof import('../config.js').readConfig>} cfg
 * @param {{prompt: string, size?: string, signal?: AbortSignal}} request
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   downloadImpl?: typeof downloadWithLimit,
 *   logger?: {warn?: (message: string) => void},
 * }} [options]
 * @returns {Promise<
 *   {ok: true, bytes: Buffer, mime: string, size: string} |
 *   {ok: false, reason: string, message: string}
 * >}
 */
export async function generateImage(cfg, request, options = {}) {
  const gen = cfg?.gen ?? {};
  const provider = typeof gen.provider === 'string' && gen.provider !== '' ? gen.provider : 'ark';
  if (provider !== 'ark') {
    return {
      ok: false,
      reason: 'unsupported_provider',
      message: `不支持的生成供应商「${provider}」：目前只有 ark（OpenAI 兼容的 /images/generations 端点也能用，把 provider 设为 ark、baseUrl 换成对应地址）`,
    };
  }
  if (typeof gen.apiKey !== 'string' || gen.apiKey === '') {
    return {
      ok: false,
      reason: 'missing_credentials',
      message: '未配置生图 API Key：到「插件 → QQ 发图」填 gen.apiKey（火山方舟的 Bearer token）',
    };
  }

  const prompt = typeof request?.prompt === 'string' ? request.prompt.trim() : '';
  if (prompt === '') return { ok: false, reason: 'missing_prompt', message: 'prompt 不能为空' };

  const size = typeof request?.size === 'string' && request.size.trim() !== ''
    ? request.size.trim()
    : (typeof gen.size === 'string' && gen.size !== '' ? gen.size : '1024x1024');

  const fetchImpl = typeof options.fetchImpl === 'function'
    ? options.fetchImpl
    : (...args) => globalThis.fetch(...args);
  const download = typeof options.downloadImpl === 'function' ? options.downloadImpl : downloadWithLimit;
  /**
   * 超时预算：出图是慢请求（实测 40–70s），必须单独给预算。
   * 之前这里错用了全局 timeoutMs(25s) → 请求被 abort → 模型看到 bad_response，
   * 于是对用户说「我没有发图功能」（2026-12-10 真机事故）。
   */
  const budget = Number.isFinite(request?.timeoutMs) && request.timeoutMs > 0 ? request.timeoutMs
    : (Number.isFinite(cfg?.gen?.timeoutMs) && cfg.gen.timeoutMs > 0 ? cfg.gen.timeoutMs
      : (Number.isFinite(cfg?.timeoutMs) && cfg.timeoutMs > 0 ? cfg.timeoutMs : 120000));

  const signals = [AbortSignal.timeout(budget)];
  if (request?.signal !== undefined && request.signal !== null) signals.push(request.signal);
  const signal = typeof AbortSignal.any === 'function' ? AbortSignal.any(signals) : signals[0];

  let response;
  try {
    response = await fetchImpl(generationsUrl(gen.baseUrl), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${gen.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: gen.model,
        prompt,
        n: 1,
        size,
        response_format: 'b64_json',
      }),
      signal,
    });
  } catch (error) {
    /**
     * 超时单独归类：2026-12-10 真机事故里，25s 预算掐断了 40–70s 的出图请求，
     * 结果报成 `bad_response`（"不是合法 JSON"），模型据此对用户说"我没有发图功能"。
     * 错误归类不准确会直接变成错误的能力判断，所以这里必须显式区分超时。
     */
    const timedOut = error?.name === 'AbortError' || error?.name === 'TimeoutError';
    return {
      ok: false,
      reason: timedOut ? 'timeout' : 'http_error',
      message: timedOut
        ? `生图超时：${Math.round(budget / 1000)} 秒内没拿到结果（出图通常 40–70 秒，可调大 gen.timeoutMs）`
        : `生图请求失败：${describe(error)}`,
    };
  }

  if (response === null || response === undefined || response.ok !== true) {
    let detail = '';
    try {
      const text = typeof response?.text === 'function' ? await response.text() : '';
      detail = typeof text === 'string' ? text.slice(0, 300) : '';
    } catch { /* 读不到响应体就只报状态码 */ }
    return {
      ok: false,
      reason: 'http_error',
      message: `生图失败：HTTP ${response?.status ?? 'unknown'}${detail === '' ? '' : `：${detail}`}`,
    };
  }

  let body;
  try {
    body = await response.json();
  } catch (error) {
    return { ok: false, reason: 'bad_response', message: `生图响应不是合法 JSON：${describe(error)}` };
  }

  const first = Array.isArray(body?.data) ? body.data[0] : undefined;
  if (first === null || first === undefined || typeof first !== 'object') {
    return { ok: false, reason: 'bad_response', message: '生图响应里没有 data[0]（可能被内容审核拦截，或模型名不对）' };
  }

  // 首选 b64：不用再下一次网络。
  if (typeof first.b64_json === 'string' && first.b64_json !== '') {
    let bytes;
    try {
      bytes = Buffer.from(first.b64_json, 'base64');
    } catch (error) {
      return { ok: false, reason: 'bad_response', message: `生图响应 base64 解码失败：${describe(error)}` };
    }
    if (bytes.length === 0) return { ok: false, reason: 'empty', message: '生图返回的图片字节为空' };
    return { ok: true, bytes, mime: mimeOfExt(extOf(bytes)), size };
  }

  if (typeof first.url === 'string' && first.url !== '') {
    const maxBytes = Math.max(1, Math.floor((cfg?.maxImageMB ?? 10) * 1024 * 1024));
    const got = await download(first.url, maxBytes, { timeoutMs: budget, signal, fetchImpl: options.fetchImpl });
    if (got?.ok !== true) {
      return got?.reason === 'too_large'
        ? { ok: false, reason: 'too_large', message: got.message ?? '生成的图片超过体积上限' }
        : { ok: false, reason: 'download_failed', message: got?.message ?? '下载生成的图片失败' };
    }
    return { ok: true, bytes: got.bytes, mime: got.mime || mimeOfExt(extOf(got.bytes)), size };
  }

  return { ok: false, reason: 'bad_response', message: '生图响应里既没有 b64_json 也没有 url' };
}
