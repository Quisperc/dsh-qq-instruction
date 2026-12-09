/**
 * image_send：四种 source 路由 + 发送 payload + 体积上限。
 *
 * 全部走假 transport / 假 download / 假 generate，不连真网、不发真 QQ 消息。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { addImage } from '../lib/library.js';
import { createSendTool } from '../lib/tools/send.js';
import { fakeTransport, makeCfg, pngBytes, SESSION_ID, tempDir, PEER } from './helpers.mjs';

/**
 * 造一份「凭据齐、peer 可反查、来源全打桩」的工具实例。
 *
 * @param {Record<string, any>} [overrides]
 */
function setup(overrides = {}) {
  const root = tempDir('dsh-qq-image-send-');
  const stickerDir = path.join(root, 'stickers');
  const cfg = makeCfg({ stickerDir, ...overrides });
  const transport = fakeTransport();
  const calls = { download: [], generate: [], read: [] };

  const tool = createSendTool({
    getConfig: () => cfg,
    transport,
    resolvePeerImpl: (sessionId) => (sessionId === SESSION_ID ? { ...PEER } : null),
    downloadImpl: async (url, maxBytes) => {
      calls.download.push({ url, maxBytes });
      return { ok: true, bytes: pngBytes('downloaded'), mime: 'image/png' };
    },
    generateImpl: async (_cfg, request) => {
      calls.generate.push(request);
      return { ok: true, bytes: pngBytes('generated'), mime: 'image/png' };
    },
    readFileImpl: async (filePath) => {
      calls.read.push(filePath);
      return fs.promises.readFile(filePath);
    },
  });

  return {
    root,
    stickerDir,
    cfg,
    transport,
    calls,
    tool,
    exec: { agent: { session: { id: SESSION_ID } } },
  };
}

test('source=本地路径：读文件、不下载/不生图，file_type=1 上传后发出', async () => {
  const s = setup();
  const filePath = path.join(s.root, 'local.png');
  const bytes = pngBytes('local-file');
  fs.writeFileSync(filePath, bytes);

  const result = await s.tool.execute({ source: filePath }, s.exec);

  assert.equal(result.ok, true);
  assert.equal(result.source, 'path');
  assert.equal(result.bytes, bytes.length);
  assert.equal(result.messageId, 'msg-image-1');
  assert.equal(s.calls.read.length, 1, '应走本地读文件分支');
  assert.equal(s.calls.read[0], path.resolve(filePath));
  assert.equal(s.calls.download.length, 0);
  assert.equal(s.calls.generate.length, 0);
});

test('source=http(s) URL：走 downloadWithLimit，带上体积上限', async () => {
  const s = setup();
  const result = await s.tool.execute({ source: 'https://example.com/a.png' }, s.exec);

  assert.equal(result.ok, true);
  assert.equal(result.source, 'url');
  assert.equal(s.calls.download.length, 1);
  assert.equal(s.calls.download[0].url, 'https://example.com/a.png');
  assert.equal(s.calls.download[0].maxBytes, s.cfg.maxImageMB * 1024 * 1024);
  assert.equal(s.calls.read.length, 0);
  assert.equal(s.calls.generate.length, 0);
});

test('source=sticker:<标签>：从表情包库取，返回 sticker 名字', async () => {
  const s = setup();
  addImage({ dir: s.stickerDir, bytes: pngBytes('sticker-a'), name: '开心', tags: ['happy'] });

  const result = await s.tool.execute({ source: 'sticker:happy' }, s.exec);

  assert.equal(result.ok, true);
  assert.equal(result.source, 'sticker');
  assert.equal(result.sticker, '开心');
  assert.equal(s.calls.read.length, 0);
  assert.equal(s.calls.download.length, 0);
  assert.equal(s.calls.generate.length, 0);
});

test('source=裸 sticker + tag：按标签随机取一张', async () => {
  const s = setup();
  addImage({ dir: s.stickerDir, bytes: pngBytes('sticker-b'), name: '猫猫', tags: ['cat'] });

  const result = await s.tool.execute({ source: 'sticker', tag: 'cat' }, s.exec);

  assert.equal(result.ok, true);
  assert.equal(result.sticker, '猫猫');
});

test('source=generated:<提示词>：先走生成器，再把生成字节发出', async () => {
  const s = setup();
  const result = await s.tool.execute({ source: 'generated:一只戴墨镜的柴犬' }, s.exec);

  assert.equal(result.ok, true);
  assert.equal(result.source, 'generated');
  assert.equal(s.calls.generate.length, 1);
  assert.equal(s.calls.generate[0].prompt, '一只戴墨镜的柴犬');
  assert.equal(s.calls.read.length, 0);
  assert.equal(s.calls.download.length, 0);
  assert.equal(result.bytes, pngBytes('generated').length);
});

test('发送 payload：caption 先发文字；uploadMedia 的 fileType=1；sendMedia 收到 file_info', async () => {
  const s = setup();
  const filePath = path.join(s.root, 'payload.png');
  const bytes = pngBytes('payload');
  fs.writeFileSync(filePath, bytes);

  const result = await s.tool.execute({ source: filePath, caption: '看这张图' }, s.exec);

  assert.equal(result.ok, true);
  assert.equal(s.transport.calls.markdown.length, 1, 'caption 应先用 markdown 发出');
  assert.equal(s.transport.calls.markdown[0].content, '看这张图');
  assert.equal(s.transport.calls.upload.length, 1);
  assert.equal(s.transport.calls.upload[0].fileType, 1, '图片必须用 file_type=1');
  assert.deepEqual(Buffer.from(s.transport.calls.upload[0].bytes), bytes);
  assert.equal(s.transport.calls.upload[0].peer.openid, PEER.openid);
  assert.equal(s.transport.calls.media.length, 1);
  assert.equal(s.transport.calls.media[0].fileInfo, 'FILE_INFO_1');
  assert.equal(result.messageId, 'msg-image-1');
});

test('体积：超过 maxImageMB → too_large，不发出去', async () => {
  const s = setup({ maxImageMB: 0.0001 }); // ≈104 字节
  const filePath = path.join(s.root, 'huge.png');
  fs.writeFileSync(filePath, Buffer.alloc(4096, 0x41));

  const result = await s.tool.execute({ source: filePath }, s.exec);

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'too_large');
  assert.equal(s.transport.calls.upload.length, 0);
  assert.equal(s.transport.calls.media.length, 0);
});

test('未配置凭据 / 不在 QQ 会话：各自返回明确 reason', async () => {
  const noCreds = setup({ appId: '', appSecret: '' });
  const filePath = path.join(noCreds.root, 'a.png');
  fs.writeFileSync(filePath, pngBytes('a'));
  const r1 = await noCreds.tool.execute({ source: filePath }, noCreds.exec);
  assert.equal(r1.ok, false);
  assert.equal(r1.reason, 'missing_credentials');

  const noPeer = setup();
  const file2 = path.join(noPeer.root, 'b.png');
  fs.writeFileSync(file2, pngBytes('b'));
  const r2 = await noPeer.tool.execute({ source: file2 }, { agent: { session: { id: 'not-qq' } } });
  assert.equal(r2.ok, false);
  assert.equal(r2.reason, 'not_a_qq_session');
});

test('节流：每小时上限与冷却都生效，且提示可读', async () => {
  const { checkSendAllowed, resetThrottle } = await import('../lib/throttle.js');
  resetThrottle();
  const t0 = 1_000_000;
  // 冷却 15 秒：连发两张，第二张被挡
  assert.equal(checkSendAllowed('s1', { maxPerHour: 2, cooldownSec: 15 }, t0).ok, true);
  const second = checkSendAllowed('s1', { maxPerHour: 2, cooldownSec: 15 }, t0 + 1000);
  assert.equal(second.ok, false);
  assert.equal(second.reason, 'cooldown');
  // 等过冷却再发第二张，然后第三张撞小时上限
  assert.equal(checkSendAllowed('s1', { maxPerHour: 2, cooldownSec: 15 }, t0 + 16_000).ok, true);
  const third = checkSendAllowed('s1', { maxPerHour: 2, cooldownSec: 15 }, t0 + 40_000);
  assert.equal(third.ok, false);
  assert.equal(third.reason, 'rate_limited');
  assert.match(third.message, /上限 2/);
  // 另一个会话不受影响
  assert.equal(checkSendAllowed('s2', { maxPerHour: 2, cooldownSec: 15 }, t0 + 40_000).ok, true);
});
