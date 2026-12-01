/**
 * 权限与节流测试。
 *
 * 这里最要紧的是 **owner 解析**：它决定"谁能让它合成语音"。
 * 解析不到的默认行为必须是**拒绝**，不能是放行。
 *
 * 换官方协议后多了一种消息头（`[昵称 (openid)] 正文`），它**不含身份标记**——
 * 所以对它是「认得出来、但判不了拥有者」。这条边界值得单独锁住。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { checkOwner, createThrottle, parseSpeaker } from '../lib/guard.js';

const OWNER = '[QQ群 778916943 · Quisper(507678128) · 身份:拥有者｜拥有者+本群群主] 说句话';
const GUEST = '[QQ群 778916943 · 路人(50671596) · 身份:访客] 说句话';
const PRIVATE_OWNER = '[QQ私聊 · Quisper(507678128) · 身份:拥有者｜拥有者] 在吗';
export const OFFICIAL_GROUP = '[Quisper (A1B2C3D4E5F6A1B2C3D4E5F6A1B2C3D4)] 在吗 (@you)';

test('parseSpeaker：OneBot 群头（含拥有者标记）', () => {
  const s = parseSpeaker(OWNER);
  assert.equal(s.ok, true);
  assert.equal(s.format, 'onebot');
  assert.equal(s.scope, 'group');
  assert.equal(s.groupId, '778916943');
  assert.equal(s.userId, '507678128');
  assert.equal(s.isOwner, true);
});

test('parseSpeaker：OneBot 私聊头', () => {
  const s = parseSpeaker(PRIVATE_OWNER);
  assert.equal(s.ok, true);
  assert.equal(s.scope, 'private');
  assert.equal(s.userId, '507678128');
  assert.equal(s.isOwner, true);
});

test('parseSpeaker：群主/管理员不算拥有者（只认「拥有者」三个字）', () => {
  const s = parseSpeaker('[QQ群 778916943 · 群主(123456) · 身份:本群群主] 在吗');
  assert.equal(s.ok, true);
  assert.equal(s.isOwner, false);
});

test('parseSpeaker：官方协议群头认得出，但没有身份标记 → isOwner=false', () => {
  const s = parseSpeaker(OFFICIAL_GROUP);
  assert.equal(s.ok, true);
  assert.equal(s.format, 'official');
  assert.equal(s.userId, 'A1B2C3D4E5F6A1B2C3D4E5F6A1B2C3D4');
  assert.equal(s.displayName, 'Quisper');
  assert.equal(s.isOwner, false);
});

test('parseSpeaker：普通方形括号（非 openid）不会被误认成官方群头', () => {
  const s = parseSpeaker('[关键 (说明)] 正文');
  assert.equal(s.ok, false);
});

test('parseSpeaker：拿不到文本/非 QQ 会话都拒绝', () => {
  assert.equal(parseSpeaker('').ok, false);
  assert.equal(parseSpeaker('Web UI 里的一句话').ok, false);
});

test('checkOwner：ownerOnly=true 时访客被拒，且错误里说清原因', () => {
  const r = checkOwner({ speaker: parseSpeaker(GUEST), ownerOnly: true });
  assert.equal(r.ok, false);
  assert.match(r.error, /拥有者/);
});

test('checkOwner：官方协议的消息头因无身份标记被拒（并给出准确原因）', () => {
  const r = checkOwner({ speaker: parseSpeaker(OFFICIAL_GROUP), ownerOnly: true });
  assert.equal(r.ok, false);
  assert.match(r.error, /官方协议消息头不含身份标记/);
});

test('checkOwner：ownerOnly=false 时只要求「能解析出 QQ 会话」', () => {
  assert.equal(checkOwner({ speaker: parseSpeaker(GUEST), ownerOnly: false }).ok, true);
  assert.equal(checkOwner({ speaker: parseSpeaker(OFFICIAL_GROUP), ownerOnly: false }).ok, true);
  assert.equal(checkOwner({ speaker: parseSpeaker('随便一句话'), ownerOnly: false }).ok, false);
});

test('checkOwner：解析不到发言人时统一报「无法确认」', () => {
  const r = checkOwner({ speaker: parseSpeaker(''), ownerOnly: false });
  assert.equal(r.ok, false);
  assert.match(r.error, /无法确认发言人|拿不到当前消息/);
});

test('throttle：每小时上限与冷却都生效，且提示剩余秒数', () => {
  let t = 1_000_000;
  const th = createThrottle({ maxPerHour: 2, cooldownSec: 10, now: () => t });
  assert.equal(th.check().ok, true);
  th.record();
  const cooling = th.check();
  assert.equal(cooling.ok, false);
  assert.match(cooling.error, /冷却/);
  assert.ok(cooling.retryAfterSec >= 1);

  t += 11_000;
  assert.equal(th.check().ok, true);
  th.record();
  t += 11_000;
  const full = th.check();
  assert.equal(full.ok, false);
  assert.match(full.error, /每小时上限 2 条/);
});

test('throttle：maxPerHour=0 表示不限，但仍受冷却约束', () => {
  let t = 0;
  const th = createThrottle({ maxPerHour: 0, cooldownSec: 5, now: () => t });
  for (let i = 0; i < 50; i += 1) { t += 6000; th.record(); }
  assert.equal(th.check().ok, false, '刚记录过，仍在冷却');
  t += 6000;
  assert.equal(th.check().ok, true);
  assert.equal(th.stats().remaining, Infinity);
});

test('throttle：限额热改不清空已用额度', () => {
  let t = 0;
  let max = 2;
  const th = createThrottle({ limits: () => ({ maxPerHour: max, cooldownSec: 0 }), now: () => t });
  th.record();
  th.record();
  assert.equal(th.check().ok, false);
  max = 5; // 放宽后立刻可用，且已用的 2 条仍计数
  assert.equal(th.check().ok, true);
  assert.equal(th.stats().usedLastHour, 2);
});
