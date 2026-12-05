/**
 * 渲染：长文本截断、数字格式化、缺 stats 不报错、视频降级提示。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMarkdown, buildStatsLine, buildTitle, formatCount, truncateText, VIDEO_SKIP_NOTE } from '../lib/render.js';

const POST = {
  provider: 'twitter',
  statusId: '1',
  url: 'https://x.com/alice/status/1',
  text: '这是一条推文',
  author: { name: 'Alice', screen_name: 'alice' },
  stats: { likes: 12345, reposts: 67, replies: 8, views: 999999 },
  media: { photos: [], video: null },
};

test('formatCount：大于 10000 用「万」，其余原样', () => {
  assert.equal(formatCount(0), '0');
  assert.equal(formatCount(999), '999');
  assert.equal(formatCount(9999), '9999');
  assert.equal(formatCount(10000), '1万');
  assert.equal(formatCount(12345), '1.2万');
  assert.equal(formatCount(123456), '12.3万');
  assert.equal(formatCount(1000000), '100万');
  assert.equal(formatCount(null), '');
  assert.equal(formatCount(undefined), '');
  assert.equal(formatCount('abc'), '');
  assert.equal(formatCount(-1), '');
});

test('truncateText：超过上限截断并加省略号，长度不超过上限', () => {
  const long = 'a'.repeat(50);
  const out = truncateText(long, 10);
  assert.equal(out.length, 10);
  assert.ok(out.endsWith('…'));
  assert.equal(truncateText('short', 10), 'short');
  assert.equal(truncateText('  留白  ', 10), '留白');
});

test('buildMarkdown：作者行 + 正文 + 数据 + 链接', () => {
  const md = buildMarkdown(POST, { maxTextChars: 1000 });
  assert.match(md, /^\*\*Alice\*\* @alice/);
  assert.match(md, /❤ 1\.2万 · 🔁 67 · 💬 8 · 👁 100万/);
  assert.match(md, /🔗 https:\/\/x\.com\/alice\/status\/1/);
});

test('buildMarkdown：长文本按 maxTextChars 截断', () => {
  const post = { ...POST, text: 'x'.repeat(500) };
  const md = buildMarkdown(post, { maxTextChars: 100 });
  const textLine = md.split('\n')[1];
  assert.equal(textLine.length, 100);
  assert.ok(textLine.endsWith('…'));
});

test('buildMarkdown：缺 stats 不报错、也不渲染数据行', () => {
  const post = { ...POST, stats: {} };
  const md = buildMarkdown(post, { maxTextChars: 1000 });
  assert.equal(md.includes('❤'), false);
  assert.equal(md.includes('undefined'), false);
  assert.equal(buildStatsLine(post), '');
});

test('buildMarkdown：只有部分 stats 时只渲染有值的段', () => {
  const post = { ...POST, stats: { likes: 5 } };
  assert.equal(buildStatsLine(post), '❤ 5');
});

test('buildMarkdown：视频降级时末尾加一行「点链接看原推」', () => {
  const md = buildMarkdown(POST, { maxTextChars: 1000 }, { videoSkipped: true });
  assert.ok(md.endsWith(VIDEO_SKIP_NOTE));
  assert.equal(buildMarkdown(POST, { maxTextChars: 1000 }).includes(VIDEO_SKIP_NOTE), false);
});

test('buildMarkdown：作者名缺失时回落 screen_name / 未知作者', () => {
  assert.match(buildMarkdown({ ...POST, author: { name: '', screen_name: 'bob' } }, { maxTextChars: 10 }), /^\*\*bob\*\* @bob/);
  assert.match(buildMarkdown({ ...POST, author: {} }, { maxTextChars: 10 }), /^\*\*未知作者\*\*/);
});

test('buildTitle：`<作者> 的推文`', () => {
  assert.equal(buildTitle(POST), 'Alice 的推文');
  assert.equal(buildTitle({ author: { name: '', screen_name: 'bob' } }), 'bob 的推文');
  assert.equal(buildTitle({ author: {} }), '未知作者 的推文');
});
