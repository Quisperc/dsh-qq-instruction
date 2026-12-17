/**
 * 工具面守门：让 QQ 会话只能用它该用的工具。
 *
 * 为什么这件事必须由本插件做（而不是 preset）：
 *   preset 只决定「把哪些插件行挂进 agent scope」，**不收窄**全局注册的工具。
 *   工具可见性 = 全局 + 祖先 scope − restrict。实测：只写 preset 时，QQ 会话的
 *   request/header 里能看到 80+ 个工具，含 bash / terminal_* / subagent / workflow。
 *
 * 为什么挂在 `agent/created` 而不是预设行里：
 *   已经跑过回合的会话 preset 是锁死的（`agents.resume` 沿用会话记录里的 agentPreset），
 *   挂进预设的行对老会话永远不生效。监听 agent 创建则与「用哪张 preset 建的」解耦。
 *
 * 两层手段，各有各的必要性：
 *   1. `tools.guard()`：**执行期**拦截。装上即生效、不依赖注册顺序，但模型仍看得见
 *      schema。安全底线靠它。
 *   2. `tools.restrict()`：**改可见名单**。模型连 schema 都看不到，省 token、少干扰。
 *      用 deny 只遮实际存在的全局工具，白名单里缺工具**不再整体跳过**——缺项只告警，
 *      当前能遮多少遮多少（ADR-022；2026-12-17 官方插件漏注册 qqbot_send_file 时，
 *      旧逻辑把 51 个工具全放给了 QQ 会话）。
 *      首个 `agent/pre-step` 和 `tools/change` 都会重新计算，工具清单变化后自动补遮。
 *      （2026-11-14 事故的根因是 allow 模式拿未注册名字去 restrict；deny 不校验白名单名字，已避开。）
 *
 * 安全约束：`agent/created` 是**串行 awaited** 的，监听器抛错会让 agent 创建失败。
 *   所以全程 try/catch、只做同步内存操作、日志本身也包在 try 里。
 */

import { CORE_ALLOW, DEFAULT_ALLOW, OPTIONAL_ALLOW, isRestrictionActive, readConfig, wantsHide } from './config.js';
export { CORE_ALLOW, OPTIONAL_ALLOW };
import { attachSessionToWorkspace } from './workspace-group.js';


// 便于测试与外部复用：白名单只此一份，不另抄。
export { DEFAULT_ALLOW };

/**
 * 判定「这是 QQ 会话」的标识。
 *
 * 2026-12-01 换协议后改用 **preset**：官方插件 `@tencent-connect/dsh-qqbot` 铸的会话 id 是
 * `session-<uuid>`（`lib/session/session-id.js`，对齐宿主约定），**不再有 `qqbot-` 前缀**。
 * 旧前缀判据在新协议下必然失效，后果是 QQ 会话拿到全量工具面（bash/subagent/workflow）。
 * 因此把官方插件的 `config.preset` 设为 `qq`，以 `agent.session.meta.agentPreset === 'qq'` 作为唯一标识。
 */
const QQ_PRESET = 'qq';

/**
 * 权限层实现版本。行为语义变化时递增，让插件重载时拆掉旧层重装。
 *
 * 2026-12-17 v2：不再因 CORE 缺项整体跳过收窄，并常驻监听 `tools/change` 重新收窄。
 * 如果指纹里不带版本，旧层与新版同名单指纹相同会命中 `guardAgent` 的提前返回，
 * 存量 agent 还会继续跑旧逻辑（直到改白名单或重建会话）。
 */
const LAYER_VERSION = 2;

/**
 * 判断一个 agent 是否属于 QQ 通道。
 * @param {any} agent `agent/created` 里给的 agent
 * @returns {boolean}
 */
export function isQqAgent(agent) {
  if (agent === null || agent === undefined) return false;
  const session = agent.session !== null && agent.session !== undefined ? agent.session : undefined;
  // preset 挂在 **session.header**（dsh-session 的 SessionHeader），不是 session.meta。
  // 2026-12-01 实测：写成 session.meta 会一直拿到 undefined，守卫永远不装，QQ 会话拿到 46 个工具。
  // 旧 OneBot 时代的 `qqbot-*` 前缀判据已删除（不再兼容旧协议）。
  const header = session !== undefined && session !== null ? session.header : undefined;
  return (header !== undefined && header !== null ? header.agentPreset : undefined) === QQ_PRESET;
}

/**
 * 取 agent scope 里的 tools 服务（0.2 起必须经 ctx.get）。
 * @param {any} agent 目标 agent
 * @returns {any} tools 服务，取不到时 undefined
 */
function toolsOf(agent) {
  const agentCtx = agent !== null && agent !== undefined ? agent.ctx : undefined;
  if (agentCtx === undefined || agentCtx === null) return undefined;
  try {
    return typeof agentCtx.get === 'function' ? agentCtx.get('tools') : agentCtx.tools;
  } catch {
    return undefined;
  }
}

/**
 * 装执行期拦截：名单外的工具调用直接被拒，并回一句可读的中文。
 *
 * **必须保留 disposer**：官方 `tools.guard()` 的返回值就是「移除该 guard」的 effect disposer
 *   （dsh-tools `guard(): @returns the effect disposer that removes this guard`）。
 *   本插件早期版本把它丢了，结果守卫只能随 agent 一起死——改逻辑后老 agent 仍按旧规则拒绝，
 *   只能重启 DSH 或删会话才能换掉（2026-11-15 事故）。
 *   另注意：该 effect 绑的是 **agent 的 ctx**，所以插件卸载不会回收它、agent 释放才回收；
 *   这不是泄漏，但意味着「agent 比代码活得久」，改行为必须考虑存量 agent。
 *
 * **名单每次调用现读**，不在安装时快照：QQ 会话的 agent 是长期存活的，
 * 若把名单 capture 进闭包，改配置（新增/删除白名单项）后老会话永远用旧名单——
 * 2026-11-15 的「qq_voice 不可用」就是这么来的（agent 建于加白名单之前）。
 *
 * @param {any} agent 目标 agent
 * @param {string[] | (() => string[])} allow 白名单，或返回白名单的函数（推荐后者）
 * @returns {{ ok: boolean, reason?: string }}
 */
export function installGuard(agent, allow = DEFAULT_ALLOW) {
  const tools = toolsOf(agent);
  if (tools === undefined || tools === null) return { ok: false, reason: '拿不到 tools 服务' };
  if (typeof tools.guard !== 'function') return { ok: false, reason: '这个 DSH 版本没有 tools.guard' };

  const resolveAllow = typeof allow === 'function' ? allow : () => allow;
  try {
    const guardDisposer = tools.guard((exec) => {
      const name = exec !== null && exec !== undefined ? exec.name : undefined;
      // 名字都拿不到的调用一律拒：宁可误拒，也不要放行一个看不见的东西。
      if (typeof name !== 'string') return 'QQ 场景：该工具不可用';
      let list;
      try {
        list = resolveAllow();
      } catch {
        // 现读取值失败时退回出厂名单：拦截照旧生效，不会因为读配置出错而全放开。
        list = DEFAULT_ALLOW;
      }
      const allowed = new Set(Array.isArray(list) && list.length > 0 ? list : DEFAULT_ALLOW);
      if (allowed.has(name)) return undefined;
      return `QQ 场景：工具 ${name} 不可用（只允许 QQ 工具、读写、提问/待办与记忆）`;
    });
    // 官方语义：tools.guard() 返回的就是移除该 guard 的 effect disposer，必须交给调用方保管。
    const dispose = typeof guardDisposer === 'function' ? guardDisposer : undefined;
    return { ok: true, dispose };
  } catch (error) {
    return { ok: false, reason: error?.message ? String(error.message) : String(error) };
  }
}

/**
 * 名单指纹：用来判断「这份名单是否已经应用过」，避免每个回合都重复 restrict。
 *
 * @param {readonly string[]} list
 * @returns {string}
 */
function signatureOf(list) {
  return `${list.length}:${[...list].sort().join(',')}`;
}

/**
 * 读工具清单：带 scope = 该 agent 能看到的全集；不带 scope = 仅全局注册。
 *
 * DSH 0.2.3-alpha.2 起 `tools.definitions()` / `schemas()` 被删除，改由
 * `tools.getAll(scope)` 返回 `ToolDefinition[]`（tool-registry-roots 升级指南）。
 * 这里同时支持两种形态，保证升级前（0.2.2-rc.5）与升级后（0.3.x）都能读。
 *
 * @param {any} tools tools 服务
 * @param {any} [scope] agent scope；省略时读全局注册
 * @returns {string[] | undefined}
 */
function namesOf(tools, scope) {
  try {
    const defs = typeof tools.getAll === 'function'
      ? tools.getAll(scope)
      : typeof tools.definitions === 'function'
        ? tools.definitions(scope)
        : undefined;
    if (!Array.isArray(defs)) return undefined;
    return defs.map((d) => d && d.name).filter((n) => typeof n === 'string');
  } catch {
    return undefined;
  }
}

/**
 * 计算本次收窄计划（不改可见名单）。
 *
 * 官方的 restrict 语义：**只遮全局注册的工具**，挂在 agent/preset scope 里的
 * scoped 注册遮不掉。所以按 deny 精确保留/遮掉全局工具；`deny` 接受任意名字，
 * 不要求白名单名字已注册，因此缺一个可选/官方工具不会让整轮收窄失败。
 *
 * `missingCore` 只用于诊断（preset 配错 / 官方插件没注册工具），**不再作为跳过
 * restrict 的条件**。2026-12-17：官方 dsh-qqbot 启动时漏注册 qqbot_send_file，
 * 旧逻辑因此整轮跳过，QQ 会话拿到 51 个工具（执行仍被 guard 拦住，但可见面泄漏）。
 *
 * @param {any} agent 目标 agent
 * @param {string[]} allow 白名单
 * @returns {{ ok: boolean, tools?: any, deny?: string[], missingCore?: string[], stuck?: string[], signature?: string, reason?: string }}
 */
export function planHide(agent, allow = DEFAULT_ALLOW) {
  const tools = toolsOf(agent);
  if (tools === undefined || tools === null || typeof tools.restrict !== 'function') {
    return { ok: false, reason: '没有 restrict 能力' };
  }
  const visible = namesOf(tools, agent);
  const globalNames = namesOf(tools);
  if (visible === undefined || globalNames === undefined) return { ok: false, reason: '拿不到工具清单' };

  const seen = new Set(visible);
  const missingCore = CORE_ALLOW.filter((n) => !seen.has(n));
  const stuck = allow.filter((n) => globalNames.includes(n) && !seen.has(n));
  const deny = globalNames.filter((n) => !allow.includes(n));
  return {
    ok: true,
    tools,
    deny,
    missingCore,
    stuck,
    // allow 变化也要重打（可能把被 deny 的全局工具放出来）；deny 变化覆盖新注册的全局工具。
    signature: `${signatureOf(allow)}|${signatureOf(deny)}`,
  };
}

/**
 * 应用收窄计划：把名单外的全局工具从**可见列表**里摘掉。
 *
 * 缺白名单工具时仍然收窄（只由调用方告警），避免「一个官方工具没注册 → 全部工具暴露」。
 *
 * @param {any} agent 目标 agent
 * @param {string[]} allow 白名单
 * @returns {{ ok: boolean, hidden?: number, denied?: string[], missingCore?: string[], signature?: string, dispose?: Function, reason?: string }}
 */
export function hideTools(agent, allow = DEFAULT_ALLOW) {
  const plan = planHide(agent, allow);
  if (!plan.ok) return plan;

  /**
   * 诊断：白名单里有、全局也注册了，但这个 agent 看不到 —— 说明身上还盖着一层
   * **旧的** restrict（restrict 语义是「限制相交」，旧 deny 撤不掉，只会一直交集）。
   * 这种状态**只能重建会话**（新 agent 才有干净的 scope），所以必须明确告警。
   */
  if (plan.stuck.length > 0) {
    try {
      // 这里没有插件 ctx 可用；agent 上通常也没有 logger，所以只在调用方给的日志器存在时输出。
      const warn = globalThis.__dshWhaleWarn;
      if (typeof warn === 'function') {
        warn(`检测到旧 restrict 层：${plan.stuck.slice(0, 3).join(',')} 已在白名单但仍不可见（agent ${String(agent.id)}）；重建会话后生效`);
      }
    } catch { /* 日志失败不影响主流程 */ }
  }

  if (plan.deny.length === 0) {
    return { ok: true, hidden: 0, denied: [], missingCore: plan.missingCore, signature: plan.signature };
  }

  try {
    const dispose = plan.tools.restrict({ deny: plan.deny });
    return {
      ok: true,
      hidden: plan.deny.length,
      denied: plan.deny,
      missingCore: plan.missingCore,
      signature: plan.signature,
      dispose: typeof dispose === 'function' ? dispose : undefined,
    };
  } catch (error) {
    return { ok: false, reason: error?.message ? String(error.message) : String(error) };
  }
}

/**
 * 挂 pre-step + tools/change，持续收窄可见工具面。
 *
 * 两个时机都要：
 *   - `agent/pre-step`：每个回合兜底重算（清单可能刚变）；
 *   - `tools/change`：注册/注销后的即时重算，赶在下一个 step 的 `tools.resolve()` 前生效。
 * 收窄只看 mode/白名单和当前工具清单，不因 CORE 缺项跳过——缺项只告警。
 *
 * 注意：`restrict()` 自己也会触发 `tools/change`；用 busy 防重入，避免「收窄→事件→再收窄」。
 *
 * @param {any} agent 目标 agent
 * @param {string[]} allow 白名单（readCfg 读不到时用）
 * @param {any} pluginCtx 插件上下文（日志用）
 * @param {() => any} [readCfg] 现读配置
 * @param {{ immediate?: boolean }} [options] immediate=true 时立刻收窄一次（识别到老会话时）
 */
export function hideToolsAtFirstStep(agent, allow, pluginCtx, readCfg, options = {}) {
  const agentCtx = agent !== null && agent !== undefined ? agent.ctx : undefined;
  if (agentCtx === undefined || agentCtx === null || typeof agentCtx.on !== 'function') return { ok: false };

  /** 上一次成功应用的「白名单 + deny」指纹；undefined = 还没成功过。 */
  let applied = null;
  let appliedDispose;
  let disposed = false;
  let busy = false;
  let lastProblem = null;
  let offPreStep;
  let offToolsChange;

  const stopListening = () => {
    try { if (typeof offPreStep === 'function') offPreStep(); } catch { /* 忽略 */ }
    try { if (typeof offToolsChange === 'function') offToolsChange(); } catch { /* 忽略 */ }
    offPreStep = undefined;
    offToolsChange = undefined;
  };

  const evaluate = () => {
    if (disposed || busy) return { ok: false, skipped: true };
    busy = true;
    try {
      const live = typeof readCfg === 'function' ? readCfg() : undefined;
      // 热配置：切回 guard/off 后不再隐藏（已隐藏的不会自动恢复，重开会话才彻底）。
      const shouldHide = live === undefined ? true : (wantsHide(live) && isRestrictionActive(live));
      const allowNow = live !== undefined && Array.isArray(live.allowTools) && live.allowTools.length > 0
        ? live.allowTools
        : allow;
      if (!shouldHide) {
        disposed = true;
        stopListening();
        pluginCtx?.logger?.info?.('[dsh-qq-whale] mode 已不是 hide，跳过隐藏（只保留执行期拦截）');
        return { ok: true, skipped: true };
      }
      const plan = planHide(agent, allowNow);
      if (!plan.ok) {
        const key = `err:${plan.reason}`;
        if (lastProblem !== key) {
          lastProblem = key;
          pluginCtx?.logger?.warn?.(`[dsh-qq-whale] 隐藏失败（下个回合再试）：${plan.reason}`);
        }
        return plan;
      }
      if (plan.missingCore.length > 0) {
        const key = `missing:${signatureOf(plan.missingCore)}`;
        if (lastProblem !== key) {
          lastProblem = key;
          pluginCtx?.logger?.warn?.(`[dsh-qq-whale] 核心工具缺失 ${plan.missingCore.length} 项（${plan.missingCore.slice(0, 3).join(',')}）；仍按当前全局工具面收窄`);
        }
      } else if (typeof lastProblem === 'string' && lastProblem.startsWith('missing:')) {
        lastProblem = null;
      }
      if (applied !== plan.signature) {
        const result = hideTools(agent, allowNow);
        if (result.ok === true) {
          if (typeof result.dispose === 'function') {
            try { if (typeof appliedDispose === 'function') appliedDispose(); } catch { /* 旧层已失效 */ }
            appliedDispose = result.dispose;
          } else if (typeof appliedDispose === 'function') {
            // 新计划 deny 为空（例如把最后一个被遮工具加回白名单）：旧 restrict 层必须撤掉，
            // 否则旧层的 deny 会继续把已允许的全局工具挡在外面（stuck 告警）。
            try { appliedDispose(); } catch { /* 忽略 */ }
            appliedDispose = undefined;
          }
          applied = plan.signature;
          pluginCtx?.logger?.info?.(`[dsh-qq-whale] 工具面已隐藏（${result.hidden} 个不可见）`);
        } else {
          pluginCtx?.logger?.warn?.(`[dsh-qq-whale] 隐藏失败（下个回合再试）：${result.reason}`);
        }
        return result;
      }
      return { ok: true, hidden: 0, skipped: true };
    } catch (error) {
      pluginCtx?.logger?.warn?.(`[dsh-qq-whale] 隐藏失败（下个回合再试）：${error?.message || error}`);
      return { ok: false, reason: error?.message ? String(error.message) : String(error) };
    } finally {
      busy = false;
    }
  };

  try {
    offPreStep = agentCtx.on('agent/pre-step', async (_payload, next) => {
      if (!disposed) evaluate();
      return next();
    });
    try {
      offToolsChange = agentCtx.on('tools/change', () => {
        if (!disposed) evaluate();
      });
    } catch { /* 拿不到 tools/change 就只靠 pre-step 兜底 */ }

    let immediate;
    if (options.immediate === true) immediate = evaluate();

    return {
      ok: true,
      immediate,
      /** 撤掉监听 + 已应用的 restrict 层（用于插件重载后替换旧层）。 */
      dispose() {
        disposed = true;
        stopListening();
        try { if (typeof appliedDispose === 'function') appliedDispose(); } catch { /* 忽略 */ }
        appliedDispose = undefined;
        applied = null;
      },
    };
  } catch (error) {
    stopListening();
    pluginCtx?.logger?.warn?.(`[dsh-qq-whale] 挂 pre-step 钩子失败，只保留执行期拦截：${error?.message || error}`);
    return { ok: false };
  }
}

/**
 * 挂 `agent/created` 监听。这是本插件对外的唯一行为入口。
 *
 * @param {any} ctx 插件的（全局）上下文
 * @param {object} [options] 两种形态：
 *   - `{ readConfig: () => cfg }`：每次事件现读（**热生效**走这条，index.js 用这个）；
 *   - 直接给配置对象 `{ mode, allowTools }`：静态值（测试用）。
 * @returns {boolean} 是否挂上
 */
export function installAgentGuard(ctx, options = {}) {
  const hot = typeof options.readConfig === 'function';
  const readCfg = hot ? options.readConfig : () => readConfig(options);

  // 静态配置且一开始就是 off：连监听都不挂。热配置必须挂着，否则改了也收不到。
  if (!hot && !isRestrictionActive(readCfg())) {
    try { ctx.logger?.info?.('[dsh-qq-whale] mode=off，不安装监听'); } catch { /* 忽略 */ }
    return false;
  }

  try {
    if (typeof ctx.on !== 'function') return false;

    /**
     * 已装过守门的 agent → 它的 disposer。
     *
     * 官方规范（dsh-doc references/practices.md 第 8/19 条）：注册在 **别的 ctx**（这里是
     * `agent.ctx`）上的东西有「两个属主」——既随 agent 释放回收，也要把 disposer 留在插件
     * 自己的 effect 里，任一卸载都能撤掉。早期版本把这个 disposer 丢了，导致改逻辑后存量
     * agent 仍按旧规则跑，只能重启 DSH（2026-11-15 事故）。
     */
    const disposed = new Map();
    /** 本实例装过层的 agent；卸载时把它们登记在 agent 上的指纹失效。 */
    const touched = new Set();

    /**
     * 权限层登记表——**挂在 agent 对象上**，不用模块内 Map。
     *
     * 2026-12-06 真机教训：模块级 Map 在插件重载后会被清空，而 agent 是长期存活的，
     * 于是旧 guard/restrict 层留在 agent 身上撤不掉：restrict 相交会让新工具永久不可见，
     * guard 是 AND 语义会让调用一直被拒（「只允许 QQ 工具、读写…」老文案）。
     * 把层信息挂到 agent 上，新实例就能先拆旧层再装新层——**改配置/加工具不必重建会话**。
     */
    const LAYERS = Symbol.for('dsh-qq-whale.layers');

    const teardownLayers = (agent) => {
      const layers = agent?.[LAYERS];
      if (layers === undefined || layers === null) return false;
      try { layers.stepDispose?.(); } catch { /* 忽略 */ }
      try { layers.hideDispose?.(); } catch { /* 忽略 */ }
      try { layers.guardDispose?.(); } catch { /* 忽略 */ }
      try { delete agent[LAYERS]; } catch { /* 忽略 */ }
      return true;
    };
    const disposeAll = () => {
      for (const dispose of disposed.values()) {
        try { if (typeof dispose === 'function') dispose(); } catch { /* 忽略 */ }
      }
      disposed.clear();
      /**
       * 插件卸载时 guard 被撤掉，但 agent[LAYERS] 还在。如果把指纹留成同样的值，
       * 热重载后 guardAgent 会走「指纹一致 → 什么都不做」，执行期 guard 就再也装不回来
       * （2026-12-17 排查发现）。清空指纹、并清掉已撤 guard 的 disposer 记录，
       * 让下一次装配走「先拆旧层再装新层」。
       */
      for (const agent of touched) {
        try {
          const layers = agent?.[LAYERS];
          if (layers !== undefined && layers !== null) {
            layers.signature = null;
            layers.guardDispose = null;
          }
        } catch { /* 忽略 */ }
      }
      touched.clear();
    };
    // 插件卸载时把在它生命周期内装上的 guard 一并撤掉。
    if (typeof ctx.effect === 'function') ctx.effect(() => disposeAll);

    /** 给一个 QQ agent 装守门（幂等：同一 agent 只装一次）。 */
    const guardAgent = (agent, options = {}) => {
      const cfg = readCfg();
      const sig = `v${LAYER_VERSION}:${cfg.mode}:${signatureOf(Array.isArray(cfg.allowTools) ? cfg.allowTools : [])}`;
      touched.add(agent);

      /**
       * 幂等 + **替换**：同一个 agent 上只保留一层。
       *
       * 旧实现用 `disposed.has(agent)` 短路，但那份 Map 在插件重载后是空的，
       * 而旧层还留在 agent 上 → 旧 guard 继续按老名单拒、旧 restrict 继续遮新工具。
       * 现在：登记表存在且指纹一致 → 什么都不做；否则**先拆旧层再装新层**。
       */
      if (disposed.has(agent)) return;
      const previous = agent?.[LAYERS];
      if (previous !== undefined && previous !== null && previous.signature === sig) return;
      const replaced = teardownLayers(agent);
      if (replaced) ctx.logger?.info?.(`[dsh-qq-whale] 已替换旧权限层（agent ${String(agent.id)}）`);
      if (!isRestrictionActive(cfg)) {
        const why = cfg.mode === 'off' ? 'mode=off' : '白名单为空（视为不限制）';
        ctx.logger?.info?.(`[dsh-qq-whale] 跳过收窄（${why}），agent ${String(agent.id)}`);
        return;
      }

      /**
       * 本层登记的拆除函数（在 if 块里赋值，函数作用域声明，供尾部登记）。
       * 正常路径下 restrict 的 disposer 由 hideToolsAtFirstStep 持有；
       * 只有 agent.ctx.on 不可用、钩子挂不上时才退化为直接 hideTools，此时记到 hideDispose。
       */
      let hideResult;
      let step;

      // 传函数而不是数组：QQ agent 长期存活，名单必须每次调用现读（否则改白名单对老会话无效）
      const installed = installGuard(agent, () => readCfg().allowTools);
      if (installed.ok) {
        if (typeof installed.dispose === 'function') disposed.set(agent, installed.dispose);
        else disposed.set(agent, null);
        ctx.logger?.info?.(`[dsh-qq-whale] 已装执行期拦截（agent ${String(agent.id)}）`);
      } else {
        ctx.logger?.warn?.(`[dsh-qq-whale] 拦截安装失败（${installed.reason}），该会话按未限制继续`);
      }

      if (wantsHide(cfg)) {
        /**
         * `agent/pre-step` 来不及赶在**本步**的 tools.resolve() 之前，所以：
         *   - 识别到 QQ 会话就立刻尝试一次（created 时也好、pre-step 里才认出也好），
         *     不再等首个 pre-step——pre-step 发生在本步 tools.resolve() 之后，赶不上本步；
         *   - hideToolsAtFirstStep 常驻监听 `tools/change`，工具注册/注销后立刻重算，
         *     赶在下一个 step 前生效（restrict 自己触发的 tools/change 由 busy 防重入）。
         */
        step = hideToolsAtFirstStep(agent, cfg.allowTools, ctx, readCfg, { immediate: true });
        if (step.ok !== true) {
          // agent.ctx.on 不可用（钩子挂不上）时的兜底：至少把当前这一轮遮掉。
          hideResult = hideTools(agent, cfg.allowTools);
          if (hideResult.ok !== true) {
            ctx.logger?.warn?.(`[dsh-qq-whale] 立即隐藏失败（${hideResult.reason}），等下个回合再试`);
          } else if ((hideResult.missingCore?.length ?? 0) > 0) {
            ctx.logger?.warn?.(`[dsh-qq-whale] 核心工具缺失 ${hideResult.missingCore.length} 项（${hideResult.missingCore.slice(0, 3).join(',')}）；仍按当前全局工具面收窄`);
          }
        }
      }

      // 把本层的拆除方式登记到 agent 上（跨插件重载仍可见）。
      try {
        agent[LAYERS] = {
          signature: sig,
          guardDispose: installed?.dispose,
          hideDispose: hideResult?.dispose ?? null,
          stepDispose: step?.dispose ?? null,
        };
      } catch { /* agent 不可写时退化为老行为 */ }

      // 归组是体验性能力：不 await、失败只记日志，绝不影响会话创建。
      void attachSessionToWorkspace(ctx, agent, ctx.logger);
    };

    ctx.on('agent/created', (payload) => {
      try {
        const agent = payload !== null && payload !== undefined ? payload.agent : undefined;
        if (agent === null || agent === undefined) return;
        if (isQqAgent(agent)) {
          guardAgent(agent);
          return;
        }
        /**
         * 会话**恢复**时，\`agent/created\` 早于会话头恢复：这一瞬间
         * \`session.header.agentPreset\` 可能还是空的，直接判会漏掉 QQ 会话
         * （2026-12-02 实测：重载后靠 retrofit 才认出，普通消息进来时又漏）。
         * 兜底：挂一次性的 \`agent/pre-step\`，等会话头就绪后再认一次；不是 QQ 会话
         * 就立刻解绑，不留钩子。
         */
        let off = null;
        let done = false;
        off = agent.ctx.on('agent/pre-step', (_step, next) => {
          try {
            if (!done && isQqAgent(agent)) {
              done = true;
              guardAgent(agent, { hideNow: true });
            }
          } catch { /* 识别失败不影响回合 */ }
          try { if (typeof off === 'function') off(); } catch { /* 忽略 */ }
          return next();
        });
      } catch (error) {
        // 串行事件里抛错会毁掉 agent 创建，宁可吞掉。
        try { ctx.logger?.warn?.(`[dsh-qq-whale] agent/created 监听异常已忽略：${error?.message || error}`); } catch { /* 忽略 */ }
      }
    });

    /**
     * 补装存量 agent。
     *
     * 为什么必须做：agent 是长期存活且被缓存的，插件重载只会对**之后新建**的 agent 生效；
     * 不做补装的话，改完白名单/守卫逻辑仍要重启 DSH 或删会话才生效（2026-11-15 两次踩到）。
     * `agents` 服务提供 `list()`（全部活着的 agent）与 `get(id)`。
     */
    try {
      const registry = typeof ctx.get === 'function' ? ctx.get('agents') : undefined;
      if (registry !== undefined && registry !== null && typeof registry.list === 'function') {
        const allLive = registry.list();
    const live = allLive.filter((agent) => isQqAgent(agent));
        for (const agent of live) guardAgent(agent, { hideNow: true });
        if (live.length > 0) ctx.logger?.info?.(`[dsh-qq-whale] 已补装存量 agent ${live.length} 个`);
      }
    } catch (error) {
      try { ctx.logger?.warn?.(`[dsh-qq-whale] 补装存量 agent 失败（不影响新建的）：${error?.message || error}`); } catch { /* 忽略 */ }
    }

    return true;
  } catch (error) {
    try { ctx.logger?.warn?.(`[dsh-qq-whale] 挂 agent/created 失败，跳过收窄：${error?.message || error}`); } catch { /* 忽略 */ }
    return false;
  }
}
