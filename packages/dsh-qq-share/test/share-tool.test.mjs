/**
 * share_post 端到端（全 mock）：发送顺序、视频降级、各类失败 reason。
 *
 * 这里不碰真网：provider 的 fetch、媒体下载、QQ transport 全部注入假实现。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { readConfig } from '../lib/config.js';
import { createRegistry } from '../lib/providers/index.js';
import { createShareTool, PARAMETERS, TOOL_NAME } from '../lib/tools/share.js';
import { fxtwitterPayload, jsonResponse, recordingFetch } from './helpers.mjs';

const PHOTO = { type: 'photo', url: 'https://pbs.twimg.com/media/aaa.jpg?name=orig', width: 1200, height: 800 };
const VIDEO = {
  type: 'video',
  url: 'https://video.twimg.com/ext/bbb.mp4',
  thumbnail_url: 'https://pbs.twimg.com/thumb.jpg',
  duration: 26.4,
  width: 1280,
  height: 720,
};

/** 造一条归一化后的 post（绕过网络，专注工具逻辑）。 */
function makePost({ text = '正文内容', photos = 0, video = null } = {}) {
  return {
    provider: 'twitter',
    statusId: '1',
    url: 'https://x.com/alice/status/1',
    text,
    createdAt: '2026-12-01T00:00:00.000Z',
    author: { name: 'Alice', screen_name: 'alice', avatar_url: '' },
    stats: { likes: 12345, reposts: 67, replies: 8, views: 999999 },
    media: {
      photos: Array.from({ length: photos }, (_, index) => ({ url: `https://pbs.twimg.com/media/${index}.jpg` })),
      video,
    },
  };
}

/** 假 registry：只认 x.com / fake.example，直接返回给定 post（或抛错）。 */
function fakeRegistry(post, options = {}) {
  return {
    match: (url) => {
      if (!url.includes('x.com/') && !url.includes('fake.example')) return null;
      return {
        provider: {
          id: 'twitter',
          async fetchPost() {
            if (typeof options.fail === 'string') throw new Error(options.fail);
            return post;
          },
        },
        statusId: '1',
      };
    },
  };
}

/** 假 transport：记录调用顺序与参数。 */
function makeTransport(options = {}) {
  /** @type {any[]} */
  const calls = [];
  return {
    calls,
    async sendMarkdown(cfg, peer, content) {
      if (typeof options.failMarkdown === 'string') throw new Error(options.failMarkdown);
      calls.push({ type: 'markdown', content });
      return { messageId: 'm-md' };
    },
    async uploadMedia(cfg, peer, fileType, bytes) {
      calls.push({ type: 'upload', fileType, bytes: Buffer.from(bytes) });
      return `FI-${calls.length}`;
    },
    async sendMedia(cfg, peer, fileInfo) {
      calls.push({ type: 'media', fileInfo });
      return { messageId: `m-${calls.length}` };
    },
  };
}

/** 假下载器：默认成功，可按 url 造 too_large / 失败。 */
function makeDownload(options = {}) {
  /** @type {{url: string, maxBytes: number}[]} */
  const calls = [];
  const impl = async (url, maxBytes, opts) => {
    calls.push({ url, maxBytes });
    if (typeof options.tooLargeFor === 'function' && options.tooLargeFor(url)) {
      return { ok: false, reason: 'too_large', message: 'too big' };
    }
    if (typeof options.failFor === 'function' && options.failFor(url)) {
      return { ok: false, reason: 'download_failed', message: 'boom' };
    }
    return { ok: true, bytes: Buffer.from(`bytes:${url}`), mime: 'image/jpeg' };
  };
  impl.calls = calls;
  return impl;
}

function makeTool(overrides = {}) {
  const transport = overrides.transport ?? makeTransport(overrides.transportOptions);
  const download = overrides.download ?? makeDownload(overrides.downloadOptions);
  let seenSession = null;
  const tool = createShareTool({
    getConfig: () => readConfig({
      appId: '102049577',
      appSecret: 'secret',
      ...overrides.config,
    }),
    registry: overrides.registry ?? fakeRegistry(overrides.post ?? makePost()),
    transport,
    downloadImpl: download,
    resolvePeerImpl: (sessionId) => {
      seenSession = sessionId;
      return overrides.peer === undefined ? { kind: 'c2c', openid: 'C0D9D9A1', appId: '102049577' } : overrides.peer;
    },
  });
  return { tool, transport, download, sessions: () => seenSession };
}

function exec(signal) {
  return { agent: { session: { id: 'session-1' } }, signal: signal ?? AbortSignal.timeout(5000) };
}

// ------------------------------------------------------------------ 元信息

test('工具元信息：名字、触发条件描述、参数契约', () => {
  assert.equal(TOOL_NAME, 'share_post');
  const { tool } = makeTool();
  assert.equal(tool.name, 'share_post');
  assert.match(tool.description, /当消息里出现 x\.com\/twitter\.com 的链接时调用；它会抓取推文正文与图片\/视频并直接发到当前 QQ 会话/);
  assert.match(tool.description, /send=false/);
  assert.equal(PARAMETERS.url.required, true);
  assert.equal(PARAMETERS.send.default, true);
});

// ------------------------------------------------------------------ 成功路径

test('端到端（mock 网络）：文字 → 图片 → 视频，顺序固定', async () => {
  const fetchImpl = recordingFetch(() => jsonResponse(fxtwitterPayload({ media: { all: [PHOTO, VIDEO] } })));
  const registry = createRegistry({ fetchImpl });
  const { tool, transport, download } = makeTool({ registry });

  const result = await tool.execute({ url: 'https://x.com/alice/status/1234567890' }, exec());

  assert.equal(result.ok, true);
  assert.equal(result.provider, 'twitter');
  assert.equal(result.title, 'Alice 的推文');
  assert.equal(result.sent, true);
  assert.equal(result.images, 1);
  assert.equal(result.video, true);
  assert.equal(result.messageIds.length, 3, '文字块 + 1 图 + 1 视频');

  assert.deepEqual(transport.calls.map((call) => call.type), ['markdown', 'upload', 'media', 'upload', 'media']);
  assert.deepEqual(transport.calls.filter((call) => call.type === 'upload').map((call) => call.fileType), [1, 2]);

  // 先下图片、再下视频（视频要在发文字前就定下来能不能发）
  assert.deepEqual(download.calls.map((call) => call.url), [PHOTO.url, VIDEO.url]);
  assert.equal(download.calls[0].maxBytes, 10 * 1024 * 1024);
  assert.equal(download.calls[1].maxBytes, 50 * 1024 * 1024);
  assert.equal(result.markdown.includes('🎬'), false);
});

test('多图按原顺序发，最多 maxImages 张', async () => {
  const { tool, transport, download } = makeTool({ post: makePost({ photos: 5 }), config: { maxImages: 2 } });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());

  assert.equal(result.ok, true);
  assert.equal(result.images, 2);
  assert.equal(download.calls.length, 2);
  assert.equal(transport.calls.filter((call) => call.type === 'upload').length, 2);
  assert.equal(result.messageIds.length, 3);
});

test('maxImages=0：不发图，只发文字块', async () => {
  const { tool, transport, download } = makeTool({ post: makePost({ photos: 3 }), config: { maxImages: 0 } });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());
  assert.equal(result.ok, true);
  assert.equal(result.images, 0);
  assert.equal(download.calls.length, 0);
  assert.deepEqual(transport.calls.map((call) => call.type), ['markdown']);
});

// ------------------------------------------------------------------ 视频降级

test('视频超时长：不下载、不上传，markdown 含「点链接看原推」', async () => {
  const { tool, transport, download } = makeTool({
    post: makePost({ photos: 1, video: { url: 'https://video.twimg.com/long.mp4', durationSec: 300 } }),
  });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());

  assert.equal(result.ok, true);
  assert.equal(result.video, false);
  assert.equal(result.images, 1);
  // 只下了图片，视频连字节都没请求
  assert.deepEqual(download.calls.map((call) => call.url), ['https://pbs.twimg.com/media/0.jpg']);
  assert.equal(transport.calls.filter((call) => call.type === 'upload' && call.fileType === 2).length, 0);
  assert.match(result.markdown, /🎬 视频较长\/较大，点链接看原推/);
  // 提示必须在文字块里（发送前后都不能补发）
  const markdownCall = transport.calls.find((call) => call.type === 'markdown');
  assert.match(markdownCall.content, /点链接看原推/);
});

test('视频超大：下载返回 too_large → 不发视频，markdown 含提示', async () => {
  const { tool, transport, download } = makeTool({
    post: makePost({ video: { url: 'https://video.twimg.com/big.mp4', durationSec: 10 } }),
    downloadOptions: { tooLargeFor: (url) => url.includes('big.mp4') },
  });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());

  assert.equal(result.ok, true);
  assert.equal(result.video, false);
  assert.equal(result.images, 0);
  assert.equal(download.calls.length, 1);
  assert.equal(transport.calls.filter((call) => call.type === 'upload').length, 0);
  assert.match(result.markdown, /🎬/);
  assert.ok(result.warnings.some((warning) => warning.includes('视频跳过')));
  assert.deepEqual(transport.calls.map((call) => call.type), ['markdown']);
});

test('视频时长刚好等于上限：仍然发（≤ 才算超）', async () => {
  const { tool } = makeTool({ post: makePost({ video: { url: 'https://video.twimg.com/edge.mp4', durationSec: 180 } }) });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());
  assert.equal(result.video, true);
  assert.equal(result.markdown.includes('🎬'), false);
});

test('视频时长未知（null）：按体积判断，能下就发', async () => {
  const { tool } = makeTool({ post: makePost({ video: { url: 'https://video.twimg.com/unknown.mp4', durationSec: null } }) });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());
  assert.equal(result.video, true);
});

test('图片下载失败：跳过该图、继续发文字，返回 warnings', async () => {
  const { tool, transport } = makeTool({
    post: makePost({ photos: 2 }),
    downloadOptions: { failFor: (url) => url.includes('/0.jpg') },
  });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());
  assert.equal(result.ok, true);
  assert.equal(result.images, 1);
  assert.equal(transport.calls.filter((call) => call.type === 'upload').length, 1);
  assert.ok(result.warnings.some((warning) => warning.includes('图片跳过')));
});

// ------------------------------------------------------------------ 失败分支

test('缺凭据：missing_credentials，且不发任何请求', async () => {
  const { tool, transport, download } = makeTool({ config: { appId: '', appSecret: '' } });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());

  assert.deepEqual(result.ok, false);
  assert.equal(result.reason, 'missing_credentials');
  assert.equal(transport.calls.length, 0);
  assert.equal(download.calls.length, 0);
});

test('非 QQ 会话：not_a_qq_session', async () => {
  const { tool, transport, download } = makeTool({ peer: null });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'not_a_qq_session');
  assert.match(result.message, /不在 QQ 会话/);
  assert.equal(transport.calls.length, 0);
  assert.equal(download.calls.length, 0);
});

test('不支持的链接：unsupported_provider', async () => {
  const { tool } = makeTool();
  const result = await tool.execute({ url: 'https://example.com/a/status/1' }, exec());
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'unsupported_provider');
});

test('空 url：unsupported_provider（defineTool 已挡必填，这里是兜底）', async () => {
  const { tool } = makeTool();
  const result = await tool.execute({ url: '' }, exec());
  assert.equal(result.reason, 'unsupported_provider');
});

test('抓取失败：fetch_failed，错误信息带原因', async () => {
  const { tool } = makeTool({ registry: fakeRegistry(makePost(), { fail: 'network down' }) });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'fetch_failed');
  assert.match(result.message, /network down/);
});

test('推文没有正文也没有媒体：no_content', async () => {
  const { tool, transport } = makeTool({ post: makePost({ text: '', photos: 0, video: null }) });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());
  assert.equal(result.reason, 'no_content');
  assert.equal(transport.calls.length, 0);
});

test('发文字块失败：send_failed，不再发图片/视频', async () => {
  const { tool, transport, download } = makeTool({
    post: makePost({ photos: 1, video: { url: 'https://video.twimg.com/v.mp4', durationSec: 5 } }),
    transportOptions: { failMarkdown: 'qq 500' },
  });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'send_failed');
  assert.match(result.message, /qq 500/);
  // 预取了媒体，但一条媒体都没发
  assert.equal(transport.calls.filter((call) => call.type === 'upload').length, 0);
  assert.equal(download.calls.length, 2);
});

test('总开关关闭：disabled', async () => {
  const { tool, transport } = makeTool({ config: { enabled: false } });
  const result = await tool.execute({ url: 'https://x.com/a/status/1' }, exec());
  assert.equal(result.reason, 'disabled');
  assert.equal(transport.calls.length, 0);
});

test('send=false：只解析不发，不需要凭据/QQ 会话', async () => {
  const { tool, transport, download } = makeTool({
    config: { appId: '', appSecret: '' },
    peer: null,
    post: makePost({ photos: 3, video: { url: 'https://video.twimg.com/v.mp4', durationSec: 5 } }),
  });
  const result = await tool.execute({ url: 'https://x.com/a/status/1', send: false }, exec());

  assert.equal(result.ok, true);
  assert.equal(result.sent, false);
  assert.equal(result.images, 3);
  assert.equal(result.video, true);
  assert.equal(result.sent, false);
  assert.equal(transport.calls.length, 0);
  assert.equal(download.calls.length, 0, '解析模式不该下媒体');
  assert.match(result.markdown, /Alice/);
});

test('会话 id 传给 peer 解析器（session-1）', async () => {
  const { tool, sessions } = makeTool();
  await tool.execute({ url: 'https://x.com/a/status/1' }, exec());
  assert.equal(sessions(), 'session-1');
});
