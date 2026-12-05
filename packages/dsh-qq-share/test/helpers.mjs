/**
 * 测试用的假 fetch / 假响应。
 *
 * 全部单测都不连真网：谁要发请求，就把这里的 `recordingFetch` 传进去。
 */

/**
 * 造一个 JSON 响应（够 fetch 的接口用：ok/status/json/text/headers）。
 *
 * @param {unknown} body
 * @param {{status?: number, headers?: Record<string,string>}} [options]
 */
export function jsonResponse(body, options = {}) {
  const status = options.status ?? 200;
  const headers = options.headers ?? { 'content-type': 'application/json' };
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

/**
 * 流式响应：body.getReader() 每次吐一个 chunk，可断言是否被 cancel。
 *
 * @param {Buffer[]} chunks
 * @param {{contentLength?: number, status?: number, contentType?: string}} [options]
 */
export function streamResponse(chunks, options = {}) {
  const status = options.status ?? 200;
  const headers = {};
  if (options.contentLength !== undefined) headers['content-length'] = String(options.contentLength);
  headers['content-type'] = options.contentType ?? 'image/jpeg';

  let index = 0;
  let cancelled = false;
  const response = {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    get cancelled() {
      return cancelled;
    },
    body: {
      getReader: () => ({
        read: async () => (index < chunks.length
          ? { done: false, value: chunks[index++] }
          : { done: true, value: undefined }),
        cancel: async () => {
          cancelled = true;
        },
      }),
      cancel: async () => {
        cancelled = true;
      },
    },
    arrayBuffer: async () => Buffer.concat(chunks),
  };
  return response;
}

/**
 * 记录所有请求的 fetch。
 *
 * @param {(url: string, init: any, index: number) => Promise<any> | any} handler
 */
export function recordingFetch(handler) {
  /** @type {{url: string, init: any, body: any}[]} */
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({
      url: String(url),
      init,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
    });
    return handler(String(url), init, calls.length - 1);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

/**
 * 一次典型的 fxtwitter 成功响应。
 *
 * @param {{media?: any, text?: string, stats?: any}} [overrides]
 */
export function fxtwitterPayload(overrides = {}) {
  return {
    code: 200,
    status: {
      id: '1234567890',
      url: 'https://x.com/alice/status/1234567890',
      text: overrides.text ?? '这是一条测试推文',
      created_at: '2026-12-01T00:00:00.000Z',
      author: { name: 'Alice', screen_name: 'alice', avatar_url: 'https://pbs.twimg.com/a.jpg' },
      likes: overrides.stats?.likes ?? 12345,
      reposts: overrides.stats?.reposts ?? 67,
      replies: overrides.stats?.replies ?? 8,
      views: overrides.stats?.views ?? 999999,
      media: overrides.media ?? {},
    },
  };
}
