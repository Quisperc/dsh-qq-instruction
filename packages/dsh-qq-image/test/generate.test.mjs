/**
 * image_generate：b64 响应 / url 响应 / 缺 key / HTTP 错误 / save 入库 / 体积上限。
 *
 * 只 mock fetch 与 download，不连真网。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

import { readIndex } from '../lib/library.js';
import { createGenerateTool } from '../lib/tools/generate.js';
import { fakeTransport, jsonResponse, makeCfg, pngBytes, PEER, SESSION_ID, tempDir } from './helpers.mjs';

/**
 * @param {(url: string, init: any) => Promise<any>} fetchHandler
 * @param {{cfgOverrides?: Record<string, any>, downloadImpl?: any}} [options]
 */
function setup(fetchHandler, options = {}) {
  const root = tempDir('dsh-qq-image-gen-');
  const cfg = makeCfg({ stickerDir: path.join(root, 'stickers'), ...(options.cfgOverrides ?? {}) });
  const transport = fakeTransport();
  const fetchCalls = [];
  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init, body: JSON.parse(init.body) });
    return fetchHandler(url, init);
  };
  const tool = createGenerateTool({
    getConfig: () => cfg,
    transport,
    resolvePeerImpl: (sessionId) => (sessionId === SESSION_ID ? { ...PEER } : null),
    fetchImpl,
    downloadImpl: options.downloadImpl,
  });
  return { root, cfg, transport, fetchCalls, tool, exec: { agent: { session: { id: SESSION_ID } } } };
}

test('b64_json 响应：直接解码 → upload(file_type=1) → 发出；请求体/鉴权正确', async () => {
  const bytes = pngBytes('b64-image');
  const s = setup(async () => jsonResponse({ data: [{ b64_json: bytes.toString('base64') }] }));

  const result = await s.tool.execute({ prompt: '一只戴墨镜的柴犬' }, s.exec);

  assert.equal(result.ok, true);
  assert.equal(result.source, 'generated');
  assert.equal(result.messageId, 'msg-image-1');
  assert.equal(result.bytes, bytes.length);
  assert.equal(s.transport.calls.upload.length, 1);
  assert.equal(s.transport.calls.upload[0].fileType, 1);
  assert.deepEqual(Buffer.from(s.transport.calls.upload[0].bytes), bytes);

  const request = s.fetchCalls[0];
  assert.equal(request.url, 'https://ark.test/api/v3/images/generations');
  assert.equal(request.init.method, 'POST');
  assert.equal(request.init.headers.authorization, 'Bearer gen-key');
  assert.equal(request.body.model, 'doubao-seedream-test');
  assert.equal(request.body.prompt, '一只戴墨镜的柴犬');
  assert.equal(request.body.n, 1);
  assert.equal(request.body.size, '1024x1024');
  assert.equal(request.body.response_format, 'b64_json');
});

test('url 响应：再走 downloadWithLimit 下载后发出', async () => {
  /** @type {string[]} */
  const downloads = [];
  const s = setup(
    async () => jsonResponse({ data: [{ url: 'https://cdn.test/generated.png' }] }),
    {
      downloadImpl: async (url) => {
        downloads.push(url);
        return { ok: true, bytes: pngBytes('downloaded-gen'), mime: 'image/png' };
      },
    },
  );

  const result = await s.tool.execute({ prompt: '一片星云', size: '1024x1792' }, s.exec);

  assert.equal(result.ok, true);
  assert.equal(result.size, '1024x1792');
  assert.deepEqual(downloads, ['https://cdn.test/generated.png']);
  assert.equal(result.bytes, pngBytes('downloaded-gen').length);
  assert.equal(s.fetchCalls[0].body.size, '1024x1792', '工具参数 size 应覆盖配置默认值');
});

test('缺 gen.apiKey：missing_credentials，且一个请求都不发', async () => {
  const s = setup(async () => jsonResponse({ data: [] }), { cfgOverrides: { gen: { apiKey: '' } } });

  const result = await s.tool.execute({ prompt: '猫' }, s.exec);

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'missing_credentials');
  assert.equal(s.fetchCalls.length, 0);
  assert.equal(s.transport.calls.upload.length, 0);
});

test('HTTP 错误：返回 {ok:false, reason:http_error}，不发送', async () => {
  const s = setup(async () => jsonResponse({ error: 'boom' }, { status: 500 }));

  const result = await s.tool.execute({ prompt: '猫' }, s.exec);

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'http_error');
  assert.match(result.message, /500/);
  assert.equal(s.transport.calls.upload.length, 0);
});

test('save=true：同时入库，tag 含 generated', async () => {
  const bytes = pngBytes('saved-gen');
  const s = setup(async () => jsonResponse({ data: [{ b64_json: bytes.toString('base64') }] }));

  const result = await s.tool.execute({ prompt: '存下来的图', save: true }, s.exec);

  assert.equal(result.ok, true);
  assert.equal(typeof result.saved, 'string');
  const items = readIndex(s.cfg.stickerDir).items;
  const saved = Object.values(items).find((item) => item.name === result.saved);
  assert.ok(saved, '入库后索引里应有这张图');
  assert.ok(saved.tags.includes('generated'));
});

test('体积：生成的图超过 maxImageMB → too_large，不发送', async () => {
  const bytes = Buffer.alloc(4096, 0x41);
  const s = setup(async () => jsonResponse({ data: [{ b64_json: bytes.toString('base64') }] }), {
    cfgOverrides: { maxImageMB: 0.0001 },
  });

  const result = await s.tool.execute({ prompt: '大图' }, s.exec);

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'too_large');
  assert.equal(s.transport.calls.upload.length, 0);
});

test('超时归类为 timeout 而不是 bad_response（错误归类会影响模型的能力判断）', async () => {
  const { generateImage } = await import('../lib/generators/ark.js');
  const timeoutErr = new Error('aborted');
  timeoutErr.name = 'TimeoutError';
  const out = await generateImage(
    { gen: { provider: 'ark', apiKey: 'k', baseUrl: 'https://x', model: 'm', size: '1024x1024', timeoutMs: 5000 } },
    { prompt: '猫' },
    { fetchImpl: async () => { throw timeoutErr; } },
  );
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'timeout');
  assert.match(out.message, /生图超时/);
});
