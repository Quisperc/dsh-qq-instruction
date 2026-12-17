/**
 * 锁住「apply 内同步注册」：`qq_voice` 不能依赖异步 import/IIFE。
 *
 * 2026-12-06 的教训：异步注册在 bundle 热重载时可能落在已失效的 ctx 上，
 * 结果是 schema 看得见、执行器却没挂上。这里用一个最小假 ctx 断言：
 * apply() 返回之前 tools.register 已经被调用。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { apply } from '../lib/index.js';

test('apply 同步注册 qq_voice（不等异步 import）', () => {
  const registered = [];
  const disposers = [];
  const ctx = {
    get: (name) => (name === 'tools'
      ? { register: (def) => { registered.push(def); return () => {}; } }
      : undefined),
    effect: (fn) => {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    logger: { info() {}, warn() {} },
  };

  apply(ctx, {});

  assert.equal(registered.length, 1, 'apply 返回时 register 必须已经调用');
  assert.equal(registered[0].name, 'qq_voice');
  assert.equal(typeof registered[0].execute, 'function');
  for (const dispose of disposers) dispose();
});
