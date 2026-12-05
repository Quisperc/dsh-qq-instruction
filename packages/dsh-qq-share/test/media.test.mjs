/**
 * 媒体下载：流式体积检查（超限立刻放弃、不下载完再判断）。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { downloadWithLimit, formatBytes } from '../lib/media.js';
import { jsonResponse, streamResponse } from './helpers.mjs';

test('正常下载：拼出完整 Buffer 与 mime', async () => {
  const response = streamResponse([Buffer.from('abc'), Buffer.from('def')], { contentType: 'image/jpeg' });
  const result = await downloadWithLimit('https://pbs.twimg.com/a.jpg', 100, { fetchImpl: async () => response });

  assert.equal(result.ok, true);
  assert.equal(result.bytes.toString(), 'abcdef');
  assert.equal(result.mime, 'image/jpeg');
});

test('Content-Length 已超上限：直接放弃，连 body 都不读', async () => {
  const response = streamResponse([Buffer.from('x'.repeat(100))], { contentLength: 10 });
  const result = await downloadWithLimit('https://video.twimg.com/big.mp4', 5, { fetchImpl: async () => response });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'too_large');
  assert.equal(result.bytes, 10);
  assert.equal(response.cancelled, true);
});

test('流式检查：累计超过上限立刻 cancel（不读完剩余 chunk）', async () => {
  const chunks = [Buffer.from('1234'), Buffer.from('5678'), Buffer.from('9abc')];
  const response = streamResponse(chunks);
  const result = await downloadWithLimit('https://video.twimg.com/v.mp4', 6, { fetchImpl: async () => response });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'too_large');
  assert.equal(result.bytes, 8, '读到第二块就越界，不该再读第三块');
  assert.equal(response.cancelled, true);
});

test('恰好等于上限：允许（> 才算超）', async () => {
  const response = streamResponse([Buffer.from('1234'), Buffer.from('56')]);
  const result = await downloadWithLimit('https://pbs.twimg.com/a.jpg', 6, { fetchImpl: async () => response });
  assert.equal(result.ok, true);
  assert.equal(result.bytes.toString(), '123456');
});

test('没有 body 流（退回 arrayBuffer）：仍然检查体积', async () => {
  const small = {
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: null,
    arrayBuffer: async () => Buffer.from('abc'),
  };
  assert.equal((await downloadWithLimit('u', 10, { fetchImpl: async () => small })).ok, true);

  const big = {
    ok: true,
    status: 200,
    headers: { get: () => null },
    body: null,
    arrayBuffer: async () => Buffer.from('abcdefghij'),
  };
  const result = await downloadWithLimit('u', 5, { fetchImpl: async () => big });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'too_large');
});

test('HTTP 失败 / fetch 抛错 → download_failed（不抛到调用方）', async () => {
  const failed = await downloadWithLimit('u', 10, { fetchImpl: async () => jsonResponse({}, { status: 404 }) });
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, 'download_failed');
  assert.match(failed.message, /404/);

  const threw = await downloadWithLimit('u', 10, { fetchImpl: async () => { throw new Error('boom'); } });
  assert.equal(threw.ok, false);
  assert.equal(threw.reason, 'download_failed');
  assert.match(threw.message, /boom/);
});

test('formatBytes：人话体积', () => {
  assert.equal(formatBytes(500), '500B');
  assert.equal(formatBytes(2048), '2KB');
  assert.equal(formatBytes(10 * 1024 * 1024), '10.0MB');
  assert.equal(formatBytes(-1), '?');
});
