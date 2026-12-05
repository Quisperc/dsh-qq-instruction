/**
 * URL 匹配：只有 x.com / twitter.com 的 status 链接命中，其它域名一律不命中。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createRegistry, match, registry } from '../lib/providers/index.js';
import { matchStatusUrl, STATUS_URL_PATTERN } from '../lib/providers/twitter.js';

test('x.com/a/status/1 命中（裸域名）', () => {
  assert.deepEqual(matchStatusUrl('x.com/a/status/1'), { statusId: '1' });
  const hit = match('x.com/a/status/1');
  assert.notEqual(hit, null);
  assert.equal(hit.provider.id, 'twitter');
  assert.equal(hit.statusId, '1');
});

test('twitter.com/a/status/1?s=46 命中，id 不含查询串', () => {
  const hit = match('twitter.com/a/status/1?s=46');
  assert.notEqual(hit, null);
  assert.equal(hit.statusId, '1');
});

test('带协议的 https://x.com/a/status/1 命中', () => {
  assert.deepEqual(matchStatusUrl('https://x.com/a/status/1'), { statusId: '1' });
  assert.equal(match('https://x.com/a/status/1').statusId, '1');
});

test('带分享文案也能命中（链接混在整段话里）', () => {
  const hit = match('看这个 https://x.com/alice/status/42?s=20 哈哈');
  assert.equal(hit.statusId, '42');
});

test('example.com 不命中', () => {
  assert.equal(matchStatusUrl('https://example.com/a/status/1'), null);
  assert.equal(match('https://example.com/a/status/1'), null);
});

test('空串/非字符串/普通文字不命中', () => {
  for (const bad of ['', '   ', null, undefined, 42, {}, 'hello world']) {
    assert.equal(matchStatusUrl(bad), null);
    assert.equal(match(bad), null);
  }
});

test('注册表：未知域名返回 null；注册/移除 provider 生效', () => {
  const reg = createRegistry();
  assert.deepEqual(reg.list().map((p) => p.id), ['twitter']);

  const dispose = reg.register({
    id: 'fake',
    match: (url) => (url.startsWith('fake://') ? { statusId: '9' } : null),
    fetchPost: async () => ({}),
  });
  assert.equal(reg.match('fake://whatever').statusId, '9');
  assert.equal(reg.match('https://example.com/a/status/1'), null);

  dispose();
  assert.equal(reg.match('fake://whatever'), null);
});

test('STATUS_URL_PATTERN 只要一个捕获组（status id）', () => {
  assert.equal(STATUS_URL_PATTERN.exec('https://twitter.com/u/status/987?s=20')[1], '987');
  // 默认注册表已内置 twitter
  assert.ok(registry.list().some((p) => p.id === 'twitter'));
});
