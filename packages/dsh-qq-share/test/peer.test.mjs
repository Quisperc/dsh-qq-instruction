/**
 * peer 解析：从 model-prefs 的 sessionIds 反查 c2c/group；找不到 → null。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { findPeer, parseSessionKey, prefsPath, readPrefs, resolvePeer } from '../lib/peer.js';

const PREFS = {
  overrides: {},
  presets: {},
  sessionIds: {
    'qqbot:102049577:c2c:C0D9D9A15245E12A4FC80A49B889BF57': 'session-74f4ea3e-2dfb-4c00-a78d-b72467897cc9',
    'qqbot:102049577:group:6E6EC68B1F2A3BCDDA118B13FDAD4C29': 'session-c30e2205-b79d-4567-824b-a93d843ddea6',
  },
};

test('反查 c2c：拿到 kind/openid/appId', () => {
  const peer = findPeer(PREFS, 'session-74f4ea3e-2dfb-4c00-a78d-b72467897cc9');
  assert.deepEqual(peer, { appId: '102049577', kind: 'c2c', openid: 'C0D9D9A15245E12A4FC80A49B889BF57' });
});

test('反查 group：拿到群 openid', () => {
  const peer = findPeer(PREFS, 'session-c30e2205-b79d-4567-824b-a93d843ddea6');
  assert.deepEqual(peer, { appId: '102049577', kind: 'group', openid: '6E6EC68B1F2A3BCDDA118B13FDAD4C29' });
});

test('找不到 / 输入非法 → null', () => {
  assert.equal(findPeer(PREFS, 'session-nope'), null);
  assert.equal(findPeer(PREFS, ''), null);
  assert.equal(findPeer(PREFS, null), null);
  assert.equal(findPeer(null, 'session-x'), null);
  assert.equal(findPeer({}, 'session-x'), null);
  assert.equal(findPeer({ sessionIds: [] }, 'session-x'), null);
});

test('parseSessionKey：格式与字段', () => {
  assert.deepEqual(parseSessionKey('qqbot:1:c2c:ABC'), { appId: '1', kind: 'c2c', openid: 'ABC' });
  assert.deepEqual(parseSessionKey('qqbot:1:group:ABC'), { appId: '1', kind: 'group', openid: 'ABC' });
  for (const bad of ['', 'qqbot:1:c2c', 'qqbot:1:dm:ABC', 'other:1:c2c:ABC', 'qqbot::c2c:ABC', null, 42]) {
    assert.equal(parseSessionKey(bad), null, String(bad));
  }
});

test('resolvePeer：直接给 prefs 内容（测试路径）', () => {
  assert.equal(resolvePeer('session-74f4ea3e-2dfb-4c00-a78d-b72467897cc9', { prefs: PREFS }).kind, 'c2c');
  assert.equal(resolvePeer('session-nope', { prefs: PREFS }), null);
});

test('resolvePeer：读文件路径（临时文件）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqshare-prefs-'));
  const file = path.join(dir, 'model-prefs.json');
  fs.writeFileSync(file, JSON.stringify(PREFS));
  assert.equal(resolvePeer('session-c30e2205-b79d-4567-824b-a93d843ddea6', { prefsPath: file }).kind, 'group');
  assert.equal(readPrefs(file).sessionIds['qqbot:102049577:c2c:C0D9D9A15245E12A4FC80A49B889BF57'] !== undefined, true);
});

test('resolvePeer：文件不存在/损坏返回 null（不抛）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qqshare-prefs-'));
  const broken = path.join(dir, 'broken.json');
  fs.writeFileSync(broken, '{ not json');
  assert.equal(resolvePeer('session-x', { prefsPath: path.join(dir, 'missing.json') }), null);
  assert.equal(resolvePeer('session-x', { prefsPath: broken }), null);
});

test('prefsPath：默认 ~/.dsh-qqbot/model-prefs.json，可用环境变量覆盖', () => {
  assert.equal(prefsPath({}), path.join(os.homedir(), '.dsh-qqbot', 'model-prefs.json'));
  assert.equal(prefsPath({ DSH_QQBOT_PREFS: '/tmp/xx.json' }), '/tmp/xx.json');
  assert.equal(prefsPath({ DSH_QQBOT_PREFS: '   ' }), path.join(os.homedir(), '.dsh-qqbot', 'model-prefs.json'));
});
