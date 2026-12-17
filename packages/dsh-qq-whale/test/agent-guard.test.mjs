import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CORE_ALLOW, DEFAULT_ALLOW, hideTools, hideToolsAtFirstStep, installAgentGuard, installGuard, isQqAgent } from '../lib/agent-guard.js';

/** 造一个 agent，tools 服务可定制。 */
function fakeAgent(id, options = {}) {
  const preset = options.preset ?? 'qq';
  const guards = [];
  const restricts = [];
  const defs = options.defs ?? [];
  const agent = {
    id,
    // 官方协议：会话 id 是 session-<uuid>，preset 在 session.header 上
    session: { id, header: { agentPreset: preset } },
    ctx: {
      get: (key) => {
        if (key !== 'tools' || options.noTools) return undefined;
        return {
          // 忠实模拟官方语义：guard() 返回移除该 guard 的 disposer
          ...(options.noGuard ? {} : { guard: (fn) => { guards.push(fn); return () => { const i = guards.indexOf(fn); if (i >= 0) guards.splice(i, 1); }; } }),
          ...(options.noRestrict ? {} : { restrict: (filter) => restricts.push(filter) }),
          // 官方语义：definitions(scope) = 该 agent 可见全集；definitions() = 仅全局注册。
          definitions: (scope) => {
            const globals = options.globalDefs ?? [];
            const names = scope === undefined ? globals : [...defs, ...globals];
            return names.map((n) => ({ name: n }));
          },
        };
      },
      on: (event, fn) => {
        if (options.onPreStep && event === 'agent/pre-step') options.onPreStep(fn);
        return () => { if (options.onDispose) options.onDispose(); };
      },
    },
  };
  return { agent, guards, restricts };
}

// ---------------------------------------------------------------- isQqAgent
test('isQqAgent：只认 session.header.agentPreset === "qq"', () => {
  assert.equal(isQqAgent({ id: 'session-abc', session: { id: 'session-abc', header: { agentPreset: 'qq' } } }), true);
  assert.equal(isQqAgent({ id: 'session-abc', session: { id: 'session-abc' } }), false);
  assert.equal(isQqAgent({ id: 'session-abc', session: { header: { agentPreset: 'cordis' } } }), false);
  assert.equal(isQqAgent({ id: 'qqbot-private-1' }), false, '旧前缀已不受管');
  assert.equal(isQqAgent(null), false);
  assert.equal(isQqAgent({}), false);
});

// ---------------------------------------------------------------- installGuard
test('installGuard：装执行期拦截，白名单内放行、其余拒绝', () => {
  const { agent, guards } = fakeAgent('qqbot-1');
  const installed = installGuard(agent);
  assert.equal(installed.ok, true);
  // 官方语义：guard() 的返回值是 disposer，必须能拿到（拿不到就是本插件又把它丢了）
  assert.equal(typeof installed.dispose, 'function', '应回传 disposer');
  assert.equal(guards.length, 1);
  const guard = guards[0];
  assert.equal(guard({ name: 'qqbot_send_file' }), undefined);
  assert.equal(guard({ name: 'read' }), undefined);
  assert.match(guard({ name: 'bash' }), /不可用/);
  assert.match(guard({ name: 'terminal_open' }), /不可用/);
  // 拿不到名字的调用一律拒（宁可误拒，也不放行看不见的东西）
  assert.match(guard({}), /不可用/);
});

test('installGuard：拿不到 tools / guard 不存在时安全返回', () => {
  assert.equal(installGuard(fakeAgent('qqbot-1', { noTools: true }).agent).ok, false);
  assert.equal(installGuard({ id: 'qqbot-1' }).ok, false);
  assert.equal(installGuard(fakeAgent('qqbot-1', { noGuard: true }).agent).ok, false, '0.2 以前的宿主没有 guard');
});

test('installGuard：guard 抛错不外泄', () => {
  const agent = { id: 'qqbot-1', ctx: { get: () => ({ guard: () => { throw new Error('boom'); } }) } };
  const result = installGuard(agent);
  assert.equal(result.ok, false);
  assert.match(result.reason, /boom/);
});

// ---------------------------------------------------------------- hideTools
test('hideTools：只 deny 全局工具（scoped 注册遮不掉，也不该遮）', () => {
  const scoped = ['read', 'write', 'edit', 'read_image', 'ask_user_question', 'todo_write'];
  const globals = ['memory_search', 'memory_read', 'memory_remember', 'memory_update', 'memory_project',
    'memory_find_similar', 'memory_dream', 'memory_home', 'qqbot_send_file', 'qq_voice',
    'bash', 'terminal_open', 'gh_repo'];
  let filter = null;
  const agent = {
    id: 'qqbot-1',
    ctx: {
      get: () => ({
        definitions: (scope) => (scope === undefined ? globals : [...scoped, ...globals]).map((n) => ({ name: n })),
        restrict: (f) => { filter = f; },
      }),
    },
  };
  const result = hideTools(agent, DEFAULT_ALLOW);
  assert.equal(result.ok, true);
  assert.equal(result.hidden, 3, '只该 deny 全局里的 bash/terminal_open/gh_repo');
  assert.deepEqual([...filter.deny].sort(), ['bash', 'gh_repo', 'terminal_open']);
  assert.equal('allow' in filter, false, '不要用 allow：未知/未注册名字会让 restrict 抛错');
});

test('hideTools：缺官方工具时仍收窄，只报告 missingCore（不再整体跳过）', () => {
  // 2026-12-17：官方 dsh-qqbot 启动时漏注册 qqbot_send_file，旧逻辑让收窄整体跳过，
  // QQ 会话可见工具从 22 涨到 51。缺项只该告警，当前能遮多少遮多少。
  let filter = null;
  const agent = {
    id: 'qqbot-1',
    ctx: {
      get: () => ({
        definitions: (scope) => (scope === undefined ? ['bash', 'gh_repo'] : ['read']).map((n) => ({ name: n })),
        restrict: (f) => { filter = f; },
      }),
    },
  };
  const result = hideTools(agent);
  assert.equal(result.ok, true);
  assert.deepEqual([...filter.deny].sort(), ['bash', 'gh_repo']);
  assert.ok(result.missingCore.includes('qqbot_send_file'), '缺的官方工具应上报');
  assert.equal(result.missingCore.includes('read'), false, '可见的 scoped 工具不算缺');
});

test('hideTools：优先用 tools.getAll(scope)（DSH 0.3 的 tool registry API）', () => {
  const scoped = ['read', 'write', 'edit', 'read_image', 'ask_user_question', 'todo_write'];
  const globals = ['memory_search', 'memory_read', 'memory_remember', 'memory_update', 'memory_project',
    'memory_find_similar', 'memory_dream', 'memory_home', 'qqbot_send_file', 'qq_voice',
    'bash', 'terminal_open', 'gh_repo'];
  let filter = null;
  let usedGetAll = 0;
  const agent = {
    id: 'session-0.3',
    ctx: {
      get: () => ({
        getAll: (scope) => {
          usedGetAll += 1;
          return (scope === undefined ? globals : [...scoped, ...globals]).map((n) => ({ name: n }));
        },
        definitions: () => { throw new Error('0.3 不该再调 definitions'); },
        restrict: (f) => { filter = f; },
      }),
    },
  };
  const result = hideTools(agent, DEFAULT_ALLOW);
  assert.equal(result.ok, true);
  assert.equal(usedGetAll, 2, '应分别按 agent scope 与全局各读一次');
  assert.deepEqual([...filter.deny].sort(), ['bash', 'gh_repo', 'terminal_open']);
});

// ---------------------------------------------------------------- pre-step
test('hideToolsAtFirstStep：名单不变不重复 restrict，名单变了才重新应用', async () => {
  // 回归：QQ agent 长期存活，白名单变了必须能重新生效（2026-11-15 qq_voice 不可用事故）。
  let allowNow = [...DEFAULT_ALLOW];
  let restricted = 0;
  let handler = null;
  // preset 提供核心 scoped 工具；再放一个全局的 bash 供 deny
  const scoped = ['read', 'write', 'edit', 'read_image', 'ask_user_question', 'todo_write'];
  const globalsFor = () => ['memory_search', 'memory_read', 'memory_remember', 'memory_update',
    'memory_project', 'memory_find_similar', 'memory_dream', 'memory_home', 'qqbot_send_file', 'qq_voice', 'bash']
    .filter((n) => n !== 'qq_voice' || allowNow.includes('qq_voice'));
  const agent = {
    id: 'qqbot-1',
    ctx: {
      get: () => ({
        definitions: (scope) => (scope === undefined ? globalsFor() : [...scoped, ...globalsFor()]).map((n) => ({ name: n })),
        restrict: () => { restricted += 1; },
      }),
      on: (event, fn) => {
        if (event === 'agent/pre-step') handler = fn;
        return () => {};
      },
    },
  };
  const logs = [];
  const ctx = { logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) } };
  const readCfg = () => ({ mode: 'hide', allowTools: allowNow });
  assert.equal(hideToolsAtFirstStep(agent, DEFAULT_ALLOW, ctx, readCfg).ok, true);

  const decision = {};
  assert.equal(await handler({}, async () => decision), decision);
  assert.equal(restricted, 1, '首个 pre-step 应用一次');

  await handler({}, async () => decision);
  assert.equal(restricted, 1, '名单没变时不应重复 restrict');

  // 名单新增一项（模拟用户把新工具加进白名单）→ 应当再次应用
  allowNow = [...DEFAULT_ALLOW, 'pretend_tool'];
  await handler({}, async () => decision);
  assert.equal(restricted, 2, '名单变化后应重新应用');
});

test('hideToolsAtFirstStep：deny 变空时撤掉旧 restrict 层（不残留旧 deny）', async () => {
  let allowNow = [...DEFAULT_ALLOW];
  let restricted = 0;
  let restored = 0;
  let handler = null;
  const globals = ['bash'];
  const scoped = ['read', 'write', 'edit', 'read_image', 'ask_user_question', 'todo_write'];
  const agent = {
    id: 'qqbot-deny-empty',
    ctx: {
      get: () => ({
        definitions: (scope) => (scope === undefined ? globals : [...scoped, ...globals]).map((n) => ({ name: n })),
        restrict: () => { restricted += 1; return () => { restored += 1; }; },
      }),
      on: (event, fn) => { if (event === 'agent/pre-step') handler = fn; return () => {}; },
    },
  };
  const ctx = { logger: { info: () => {}, warn: () => {} } };
  hideToolsAtFirstStep(agent, DEFAULT_ALLOW, ctx, () => ({ mode: 'hide', allowTools: allowNow }));
  await handler({}, async () => ({}));
  assert.equal(restricted, 1, '首次应遮掉 bash');

  // 把 bash 加回白名单：deny 变空，旧 restrict 层必须撤掉
  allowNow = [...DEFAULT_ALLOW, 'bash'];
  await handler({}, async () => ({}));
  assert.equal(restricted, 1, 'deny 为空时不应再装新 restrict');
  assert.equal(restored, 1, '旧 restrict 层应被撤掉');
});

test('hideToolsAtFirstStep：热配置切到 guard 后跳过隐藏', async () => {
  let restricted = 0;
  let handler = null;
  const agent = {
    id: 'qqbot-1',
    ctx: {
      get: () => ({ definitions: () => DEFAULT_ALLOW.map((n) => ({ name: n })), restrict: () => { restricted += 1; } }),
      on: (event, fn) => { if (event === 'agent/pre-step') handler = fn; return () => {}; },
    },
  };
  hideToolsAtFirstStep(agent, DEFAULT_ALLOW, { logger: { info: () => {}, warn: () => {} } }, () => ({ mode: 'guard', allowTools: DEFAULT_ALLOW }));
  await handler({}, async () => ({}));
  assert.equal(restricted, 0, 'mode=guard 时不该隐藏');
});

// ---------------------------------------------------------------- installAgentGuard
test('installAgentGuard：只处理 QQ agent；mode=hide 时装 guard 并挂 pre-step', () => {
  let handler = null;
  let preStep = 0;
  const ctx = {
    on: (event, fn) => { if (event === 'agent/created') handler = fn; },
    logger: { info: () => {}, warn: () => {} },
  };
  const readConfig = () => ({ mode: 'hide', allowTools: DEFAULT_ALLOW });
  assert.equal(installAgentGuard(ctx, { readConfig }), true);

  const web = fakeAgent('session-xyz', { preset: 'standard', onPreStep: () => { preStep += 1; } });
  handler({ agent: web.agent });
  assert.equal(web.guards.length, 0, 'Web 会话不该被碰');
  // 非 QQ 会话会挂一个「一次性识别钩子」：会话恢复时 header 可能还没就绪，
  // 等第一个 pre-step 再判一次，不是 QQ 就立刻解绑。
  assert.equal(preStep, 1, '非 QQ 会话挂一次性识别钩子（不装 guard）');

  const qq = fakeAgent('session-group-1', {
    defs: [...DEFAULT_ALLOW, 'bash'],
    onPreStep: () => { preStep += 1; },
  });
  handler({ agent: qq.agent });
  assert.equal(qq.guards.length, 1, 'QQ 会话要装执行期拦截');
  assert.equal(preStep, 2, 'QQ 会话在识别钩子之外再挂隐藏钩子');
});

test('installAgentGuard：mode=guard 只装 guard，不挂 pre-step', () => {
  let handler = null;
  let preStep = 0;
  const ctx = { on: (e, fn) => { if (e === 'agent/created') handler = fn; }, logger: { info: () => {}, warn: () => {} } };
  installAgentGuard(ctx, { readConfig: () => ({ mode: 'guard', allowTools: DEFAULT_ALLOW }) });
  const qq = fakeAgent('qqbot-1', { onPreStep: () => { preStep += 1; } });
  handler({ agent: qq.agent });
  assert.equal(qq.guards.length, 1);
  assert.equal(preStep, 0);
});

test('installAgentGuard：agent/created 时已能收窄就立刻收窄（不等首个 pre-step）', () => {
  const scoped = ['read', 'write', 'edit', 'read_image', 'ask_user_question', 'todo_write', 'web_search', 'web_fetch'];
  const globals = ['memory_search', 'memory_read', 'memory_remember', 'memory_update', 'memory_project',
    'memory_find_similar', 'memory_dream', 'memory_home', 'qqbot_send_file', 'qq_voice', 'share_post',
    'image_send', 'sticker_manage', 'image_generate', 'bash', 'gh_repo'];
  const filters = [];
  const agent = {
    id: 'session-created-hide',
    session: { id: 'session-created-hide', header: { agentPreset: 'qq' } },
    ctx: {
      get: () => ({
        definitions: (scope) => (scope === undefined ? globals : [...scoped, ...globals]).map((n) => ({ name: n })),
        restrict: (f) => { filters.push(f); return () => {}; },
        guard: () => () => {},
      }),
      on: () => () => {},
    },
  };
  let handler;
  const ctx = {
    on: (event, fn) => { if (event === 'agent/created') handler = fn; },
    effect: (fn) => fn,
    get: (n) => (n === 'agents' ? { list: () => [] } : undefined),
    logger: { info: () => {}, warn: () => {} },
  };
  installAgentGuard(ctx, { readConfig: () => ({ mode: 'hide', allowTools: DEFAULT_ALLOW }) });
  handler({ agent });
  assert.equal(filters.length, 1, 'agent/created 应当立刻收窄');
  assert.deepEqual([...filters[0].deny].sort(), ['bash', 'gh_repo']);
});

test('installAgentGuard：mode=off 与空白名单都不动手', () => {
  let handler = null;
  const logs = [];
  const ctx = { on: (e, fn) => { if (e === 'agent/created') handler = fn; }, logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) } };
  installAgentGuard(ctx, { readConfig: () => ({ mode: 'off', allowTools: DEFAULT_ALLOW }) });
  const off = fakeAgent('qqbot-1');
  handler({ agent: off.agent });
  assert.equal(off.guards.length, 0, 'off 不装 guard');
  assert.ok(logs.some((m) => m.includes('mode=off')));

  installAgentGuard(ctx, { readConfig: () => ({ mode: 'hide', allowTools: [] }) });
  const empty = fakeAgent('qqbot-2');
  handler({ agent: empty.agent });
  assert.equal(empty.guards.length, 0, '空白名单 = 不限制');
});

test('installAgentGuard：静态配置为 off 时连监听都不挂', () => {
  let registered = false;
  const ctx = { on: () => { registered = true; }, logger: { info: () => {}, warn: () => {} } };
  assert.equal(installAgentGuard(ctx, { mode: 'off', allowTools: DEFAULT_ALLOW }), false);
  assert.equal(registered, false);
});

test('installAgentGuard：畸形 payload 与缺服务都不抛（串行事件抛错会毁掉 agent 创建）', () => {
  let handler = null;
  const ctx = { on: (e, fn) => { if (e === 'agent/created') handler = fn; }, logger: { info: () => {}, warn: () => {} } };
  installAgentGuard(ctx, { readConfig: () => ({ mode: 'hide', allowTools: DEFAULT_ALLOW }) });
  assert.doesNotThrow(() => handler(undefined));
  assert.doesNotThrow(() => handler({ agent: { id: 'qqbot-x', ctx: { get: () => ({}) } } }));
  assert.doesNotThrow(() => handler({ agent: { id: 'qqbot-y' } }));
});

test('installGuard：名单每次调用现读，热改后老 agent 立刻生效', async () => {
  // 回归：QQ agent 长期存活，若名单在安装时被快照，新增的白名单项对老会话永远不可用
  // （2026-11-15 用户实际报错：工具 qq_voice 不可用）。
  let guardFn = null;
  const tools = { guard: (fn) => { guardFn = fn; } };
  const agent = { id: 'qqbot-1', ctx: { get: () => tools } };

  let allowNow = [...DEFAULT_ALLOW];
  const readCfg = () => ({ mode: 'hide', allowTools: allowNow });

  assert.equal(installGuard(agent, () => readCfg().allowTools).ok, true);

  // 当前名单里没有 bash → 拒
  assert.equal(typeof guardFn({ name: 'bash' }), 'string');
  assert.equal(guardFn({ name: 'qqbot_send_file' }), undefined, '白名单内的工具应放行');

  // 热改：把 pretend 工具加进名单 → 无需重装守卫即可放行
  allowNow = [...DEFAULT_ALLOW, 'pretend_tool'];
  assert.equal(guardFn({ name: 'pretend_tool' }), undefined, '名单变化后应立刻放行');

  // 老式数组入参仍然可用（向后兼容）
  const tools2 = { guard: (fn) => { guardFn = fn; } };
  const agent2 = { id: 'qqbot-2', ctx: { get: () => tools2 } };
  assert.equal(installGuard(agent2, ['only_this']).ok, true);
  assert.equal(guardFn({ name: 'only_this' }), undefined);
  assert.equal(typeof guardFn({ name: 'anything_else' }), 'string');
});

test('installGuard：回调的返回值就是 disposer，调用后守卫失效', async () => {
  // 官方 dsh-tools 语义：guard() 返回「移除该 guard」的 effect disposer。
  let fn = null;
  let removed = 0;
  const tools = { guard: (g) => { fn = g; return () => { removed += 1; }; } };
  const agent = { id: 'qqbot-9', ctx: { get: () => tools } };
  const r = installGuard(agent, ['a_tool']);
  assert.equal(r.ok, true);
  assert.equal(typeof r.dispose, 'function');
  r.dispose();
  assert.equal(removed, 1, 'dispose 应转调官方 disposer');
});

test('installAgentGuard：重载时补装存量 QQ agent，卸载时撤掉 guard', async () => {
  // 2026-11-15 事故的根治：agent 长期存活，重载只影响新 agent → 必须补装存量；
  // 同时官方规范要求「两个属主」，插件卸载要能把装上去的 guard 撤掉。
  const live = [
    { id: 'session-private-1', session: { id: 'session-private-1', header: { agentPreset: 'qq' } }, ctx: { get: () => ({ guard: () => () => { qqRemoved += 1; }, definitions: () => [], restrict: () => ({ ok: true }) }) } },
    { id: 'other-session', session: { id: 'other-session', header: { agentPreset: 'cordis' } }, ctx: { get: () => ({ guard: () => () => {}, definitions: () => [], restrict: () => ({ ok: true }) }) } },
  ];
  let qqRemoved = 0;
  const handlers = {};
  const effects = [];
  const logs = [];
  const ctx = {
    on: (event, fn) => { handlers[event] = fn; return () => {}; },
    effect: (fn) => { effects.push(fn); },
    get: (name) => (name === 'agents' ? { list: () => live } : undefined),
    logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
  };
  assert.equal(installAgentGuard(ctx, { readConfig: () => ({ mode: 'guard', allowTools: ['x'] }) }), true);
  assert.ok(logs.some((m) => /补装存量 agent 1 个/.test(m)), '应只补装 QQ agent');

  // 卸载：插件自己的 effect 要能撤掉 guard
  for (const fn of effects) { const d = fn(); if (typeof d === 'function') d(); }
  assert.equal(qqRemoved, 1, '卸载后 guard 应被撤掉');
});

test('isQqAgent：官方协议下按 preset=qq 识别（会话 id 是 session-<uuid>）', () => {
  // 2026-12-01 换协议：官方插件铸造 session-<uuid>，无 qqbot- 前缀。
  assert.equal(isQqAgent({ id: 'session-abc', session: { id: 'session-abc', header: { agentPreset: 'qq' } } }), true);
  assert.equal(isQqAgent({ id: 'session-abc', session: { id: 'session-abc', header: { agentPreset: 'standard' } } }), false);
  assert.equal(isQqAgent({ id: 'session-abc', session: { id: 'session-abc' } }), false, '无 meta 不认');
  // 旧 qqbot- 前缀不再受管（明确不兼容旧协议）
  assert.equal(isQqAgent({ id: 'qqbot-private-1' }), false);
});

test('可选工具缺失时自动降级，不让收窄整体失效', async () => {
  // 卸载 dsh-qq-voice 后 qq_voice 不再注册：以前「一项缺失就整体跳过」→ 收窄静默失效。
  const { agent } = fakeAgent('session-opt-1', {
    defs: ['read', 'write', 'edit', 'read_image', 'ask_user_question', 'todo_write'],
    globalDefs: ['memory_search', 'memory_read', 'memory_remember', 'memory_update', 'memory_project',
      'memory_find_similar', 'memory_dream', 'memory_home', 'qqbot_send_file', 'bash'],
  });
  const result = hideTools(agent, DEFAULT_ALLOW);
  assert.equal(result.ok, true, '核心齐全、可选缺失时应仍然收窄');
  assert.equal(result.denied.includes('bash'), true);
  assert.equal(result.denied.includes('qq_voice'), false, '没注册的可选工具不该进 deny');
});

test('核心工具缺失时仍收窄（只 warn，不放弃）', async () => {
  const { agent } = fakeAgent('session-core-1', {
    defs: ['read', 'write', 'edit', 'read_image', 'ask_user_question', 'todo_write'],
    globalDefs: ['bash', 'memory_search'],
  });
  const result = hideTools(agent, [...CORE_ALLOW, 'qq_voice']);
  assert.equal(result.ok, true);
  assert.ok(result.denied.includes('bash'));
  assert.ok(result.missingCore.includes('qqbot_send_file'));
});

test('tools/change：注册后即时收窄，并持续跟随清单变化', async () => {
  // agent-loop 的顺序是 tools.resolve() → assemble() → pre-step，
  // 所以在 pre-step 里 restrict 只对下一个 step 生效；首个 step 必须靠 tools/change 补。
  const scoped = ['read', 'write', 'edit', 'read_image', 'ask_user_question', 'todo_write'];
  let globals = [];
  let restrictCalls = 0;
  let toolsChangeOff = 0;
  let onChange = null;
  const agent = {
    id: 'session-late-register',
    session: { id: 'session-late-register', header: { agentPreset: 'qq', cwd: '/tmp' } },
    ctx: {
      get: () => ({
        definitions: (scope) => (scope === undefined ? globals : [...scoped, ...globals]).map((n) => ({ name: n })),
        // 官方 restrict 层变化也会触发 tools/change；这里故意回放，验证 busy 防重入。
        restrict: () => { restrictCalls += 1; onChange?.(); return () => { onChange?.(); }; },
        guard: () => () => {},
      }),
      on: (event, fn) => {
        if (event === 'tools/change') onChange = fn;
        return () => { toolsChangeOff += 1; };
      },
    },
  };
  const logs = [];
  const ctx = {
    on: (event, fn) => { if (event === 'agent/created') fn({ agent }); return () => {}; },
    effect: (fn) => fn,
    get: (n) => (n === 'agents' ? { list: () => [] } : undefined),
    logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
  };
  installAgentGuard(ctx, { readConfig: () => ({ mode: 'hide', allowTools: [...scoped, 'qqbot_send_file', 'qq_voice'] }) });
  // 创建时 scoped 工具还没注册 → 收窄失败
  assert.equal(restrictCalls, 0, '创建时尚不能收窄');
  // 工具注册完成：core 齐了，补一次
  globals = ['memory_search', 'memory_read', 'memory_remember', 'memory_update', 'memory_project',
    'memory_find_similar', 'memory_dream', 'memory_home', 'qqbot_send_file', 'qq_voice', 'bash'];
  onChange();
  assert.equal(restrictCalls, 1, 'tools/change 应补一次 restrict');
  assert.equal(toolsChangeOff, 0, '成功后保持监听，供后续工具注册变化重算');
  // 新增一个不在白名单的全局工具：应立刻重算并遮掉
  globals = [...globals, 'terminal_open'];
  onChange();
  assert.equal(restrictCalls, 2, '新注册的非白名单全局工具也应被遮');
});

test('重载后替换旧权限层：旧 guard 的 deny 不会把新工具永久遮住', async () => {
  // 2026-12-06 真机：模块级 Map 在插件重载后清空，旧 guard/restrict 层留在长期存活的 agent 上，
  // 导致「白名单有、全局有、agent 看不到」+「guard 按老名单拒」。层信息必须挂在 agent 上才能替换。
  const scoped = ['read', 'write', 'edit', 'read_image', 'ask_user_question', 'todo_write'];
  const globals = ['memory_search', 'qqbot_send_file', 'bash', 'share_post'];
  let restrictCalls = 0;
  let guardCalls = 0;
  const agent = {
    id: 'session-stale-layer',
    session: { id: 'session-stale-layer', header: { agentPreset: 'qq', cwd: '/tmp' } },
    ctx: {
      get: () => ({
        definitions: (scope) => (scope === undefined ? globals : [...scoped, ...globals]).map((n) => ({ name: n })),
        restrict: () => { restrictCalls += 1; return () => {}; },
        guard: () => { guardCalls += 1; return () => {}; },
      }),
      on: () => () => {},
    },
  };
  const cfg = { mode: 'hide', allowTools: [...scoped, 'qqbot_send_file', 'memory_search', 'share_post'] };
  const mkCtx = () => ({
    on: (event, fn) => { if (event === 'agent/created') fn({ agent }); return () => {}; },
    effect: (fn) => fn,
    get: (n) => (n === 'agents' ? { list: () => [] } : undefined),
    logger: { info: () => {}, warn: () => {} },
  });

  let disposed = 0;
  const track = () => { disposed += 1; };
  agent.ctx.get = () => ({
    definitions: (scope) => (scope === undefined ? globals : [...scoped, ...globals]).map((n) => ({ name: n })),
    restrict: () => { restrictCalls += 1; return track; },
    guard: () => { guardCalls += 1; return track; },
  });

  installAgentGuard(mkCtx(), { readConfig: () => cfg });
  assert.equal(guardCalls, 1, '第一次安装一层');

  // 名单变了（share_post 后来才加入白名单）→ 必须替换旧层，而不是叠一层新的
  const cfg2 = { mode: 'hide', allowTools: [...cfg.allowTools] };
  installAgentGuard(mkCtx(), { readConfig: () => cfg2 });
  assert.equal(guardCalls, 1, '名单没变时不应重复安装');
  cfg2.allowTools.push('web_search');
  installAgentGuard(mkCtx(), { readConfig: () => cfg2 });
  assert.equal(guardCalls, 2, '名单变化后应替换（先拆旧层再装新层）');
  assert.ok(disposed >= 1, '旧层必须被拆除');
  assert.equal(typeof agent[Symbol.for('dsh-qq-whale.layers')], 'object', '层信息登记在 agent 上');
  assert.equal(typeof agent[Symbol.for('dsh-qq-whale.layers')].guardDispose, 'function', 'guard 拆除函数已登记');
});

test('插件卸载后重载：guard 已撤、指纹失效，重新装回 guard', () => {
  let guardCalls = 0;
  const agent = {
    id: 'session-reload-guard',
    session: { id: 'session-reload-guard', header: { agentPreset: 'qq', cwd: '/tmp' } },
    ctx: {
      get: () => ({
        definitions: (scope) => (scope === undefined ? ['bash'] : ['read', 'bash']).map((n) => ({ name: n })),
        restrict: () => () => {},
        guard: () => { guardCalls += 1; return () => {}; },
      }),
      on: () => () => {},
    },
  };
  let cleanup;
  const mkCtx = () => ({
    on: (event, fn) => { if (event === 'agent/created') fn({ agent }); return () => {}; },
    effect: (fn) => { cleanup = fn(); },
    get: (n) => (n === 'agents' ? { list: () => [] } : undefined),
    logger: { info: () => {}, warn: () => {} },
  });
  const readConfig = () => ({ mode: 'hide', allowTools: DEFAULT_ALLOW });
  installAgentGuard(mkCtx(), { readConfig });
  assert.equal(guardCalls, 1);
  cleanup();
  installAgentGuard(mkCtx(), { readConfig });
  assert.equal(guardCalls, 2, '卸载后重载必须重新装 guard（指纹已失效）');
});
