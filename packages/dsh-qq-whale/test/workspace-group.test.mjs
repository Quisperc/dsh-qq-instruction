import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachSessionToWorkspace } from '../lib/workspace-group.js';

function ctxWith(workspaces) {
  const logs = { info: [], warn: [] };
  return {
    logs,
    ctx: {
      get: (name) => (name === 'workspaceRegistry' ? { list: () => workspaces } : undefined),
      logger: { info: (m) => logs.info.push(m), warn: (m) => logs.warn.push(m) },
    },
  };
}

function fakeWorkspace(path, sessionIds = []) {
  const calls = [];
  return {
    path,
    sessionIds,
    calls,
    async attachSession(id) { calls.push(id); sessionIds.push(id); },
  };
}

test('把 QQ 会话挂进 cwd 相同的工作区', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqws-'));
  const ws = fakeWorkspace(dir);
  const { ctx, logs } = ctxWith([ws]);
  const agent = { id: 'session-a', session: { id: 'session-a', header: { cwd: dir, agentPreset: 'qq' } } };
  assert.equal(await attachSessionToWorkspace(ctx, agent, ctx.logger), true);
  assert.deepEqual(ws.calls, ['session-a']);
  assert.match(logs.info.join('\n'), /已归组/);
});

test('已在组里就幂等：交给 attachSession 判（它对已登记会话是 no-op）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqws-'));
  const ws = fakeWorkspace(dir, ['session-a']);
  // 替身忠实模拟真 attachSession 的幂等语义：已登记就不重复写，但仍算成功调用
  ws.attachSession = async (id) => { ws.calls.push(id); };
  const { ctx } = ctxWith([ws]);
  const agent = { session: { id: 'session-a', header: { cwd: dir } } };
  assert.equal(await attachSessionToWorkspace(ctx, agent, ctx.logger), true);
  assert.equal(ws.calls.length, 1, '应把判断交给 attachSession，而不是提前跳过');
});

test('没有匹配工作区时安静返回 false', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqws-'));
  const other = mkdtempSync(join(tmpdir(), 'qqws-other-'));
  const ws = fakeWorkspace(other);
  const { ctx } = ctxWith([ws]);
  const agent = { session: { id: 'session-b', header: { cwd: dir } } };
  assert.equal(await attachSessionToWorkspace(ctx, agent, ctx.logger), false);
  assert.equal(ws.calls.length, 0);
});

test('没有 workspaceRegistry 服务时不炸', async () => {
  const ctx = { get: () => undefined, logger: { info: () => {}, warn: () => {} } };
  assert.equal(await attachSessionToWorkspace(ctx, { session: { id: 'x', header: { cwd: '/tmp' } } }), false);
});

test('attach 抛错时吞掉并记 warn（绝不毁 agent 创建）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqws-'));
  const ws = { path: dir, sessionIds: [], async attachSession() { throw new Error('boom'); } };
  const { ctx, logs } = ctxWith([ws]);
  const agent = { session: { id: 'session-c', header: { cwd: dir } } };
  assert.equal(await attachSessionToWorkspace(ctx, agent, ctx.logger), false);
  assert.match(logs.warn.join('\n'), /归组失败/);
});
