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
 *      但它要求名字全部已注册（未知名字会抛），而 agent 刚创建时工具还没注册完——
 *      所以推到首个 `agent/pre-step` 再调，并先校验「白名单全部已知，缺一项就跳过」。
 *      （2026-11-14 事故：创建时直接 restrict，白名单缩水成 8 个，qq_* 全被挡。）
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
 * 把名单外的工具从**可见列表**里摘掉。只在白名单全部已注册时执行——
 * 缺一项就返回失败让调用方下个回合再试，绝不用缩水后的名单去限制。
 *
 * @param {any} agent 目标 agent
 * @param {string[]} allow 白名单
 * @returns {{ ok: boolean, hidden?: number, reason?: string }}
 */
/**
 * 名单指纹：用来判断「这份名单是否已经应用过」，避免每个回合都重复 restrict。
 *
 * @param {readonly string[]} list
 * @returns {string}
 */
function signatureOf(list) {
  return `${list.length}:${[...list].sort().join(',')}`;
}

export function hideTools(agent, allow = DEFAULT_ALLOW) {
  const tools = toolsOf(agent);
  if (tools === undefined || tools === null || typeof tools.restrict !== 'function') {
    return { ok: false, reason: '没有 restrict 能力' };
  }

  /**
   * 读工具清单：带 scope = 该 agent 能看到的全集；不带 scope = 仅全局注册。
   *
   * DSH 0.2.3-alpha.2 起 `tools.definitions()` / `schemas()` 被删除，改由
   * `tools.getAll(scope)` 返回 `ToolDefinition[]`（tool-registry-roots 升级指南）。
   * 这里同时支持两种形态，保证升级前（0.2.2-rc.5）与升级后（0.3.0-rc.2）都能读。
   */
  const namesOf = (scope) => {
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
  };

  const visible = namesOf(agent);
  const globalNames = namesOf();
  if (visible === undefined || globalNames === undefined) return { ok: false, reason: '拿不到工具清单' };

  /**
   * 官方的 restrict 语义（0.2.2-rc.5 实证）：**只遮全局注册的工具**，
   * 挂在 agent/preset scope 里的 scoped 注册**遮不掉**（文档原话：
   * "Restrictions intersect; scoped registrations remain visible"）。
   *
   * 所以这里必须分两层判断：
   *   - preset 提供 scoped 工具（read/write/edit/read_image/ask_user_question/todo_write）
   *     → 只能靠 preset 的 plugins 列表决定，改不了；缺了就是 preset 配错，要报出来；
   *   - 宿主提供的全局工具（terminal_* / gh_* / session_* / ralph / memory_* / qqbot_* …）
   *     → 用 deny 精确遮掉不在白名单里的那些。
   *
   * 用 deny 而不是 allow 还顺带解决了「名字没注册就抛错」的老问题：
   * 只 deny 实际存在的全局工具名字，永远不会因为插件没装而整轮失败。
   */
  const seen = new Set(visible);
  const missingCore = CORE_ALLOW.filter((n) => !seen.has(n));
  if (missingCore.length > 0) {
    return {
      ok: false,
      reason: `preset 缺少 ${missingCore.length} 项核心工具（${missingCore.slice(0, 3).join(',')}）——检查 preset 的 plugins 列表`,
    };
  }

  /**
   * 诊断：白名单里有、全局也注册了，但这个 agent 看不到 —— 说明身上还盖着一层
   * **旧的** restrict（restrict 语义是「限制相交」，旧 deny 撤不掉，只会一直交集）。
   * 典型场景：某个工具后来才加进白名单，而旧层在它进白名单之前就把它 deny 了。
   * 这种状态**只能重建会话**（新 agent 才有干净的 scope），所以必须明确告警。
   */
  const stuck = allow.filter((n) => globalNames.includes(n) && !seen.has(n));
  if (stuck.length > 0) {
    try {
      // 这里没有插件 ctx 可用；agent 上通常也没有 logger，所以只在调用方给的日志器存在时输出。
      const warn = globalThis.__dshWhaleWarn;
      if (typeof warn === 'function') {
        warn(`检测到旧 restrict 层：${stuck.slice(0, 3).join(',')} 已在白名单但仍不可见（agent ${String(agent.id)}）；重建会话后生效`);
      }
    } catch { /* 日志失败不影响主流程 */ }
  }

  const deny = globalNames.filter((n) => !allow.includes(n));
  if (deny.length === 0) return { ok: true, hidden: 0, denied: [] };

  try {
    const dispose = tools.restrict({ deny });
    return {
      ok: true,
      hidden: deny.length,
      denied: deny,
      dispose: typeof dispose === 'function' ? dispose : undefined,
    };
  } catch (error) {
    return { ok: false, reason: error?.message ? String(error.message) : String(error) };
  }
}

export function hideToolsAtFirstStep(agent, allow, pluginCtx, readCfg) {
  const agentCtx = agent !== null && agent !== undefined ? agent.ctx : undefined;
  if (agentCtx === undefined || agentCtx === null || typeof agentCtx.on !== 'function') return { ok: false };

  /** 上一次成功应用到该 agent 的名单指纹；undefined = 还没成功过。 */
  let applied = null;
  let appliedDispose;
  let disposed = false;
  let dispose;
  try {
    dispose = agentCtx.on('agent/pre-step', async (_payload, next) => {
      if (!disposed) {
        try {
          const live = typeof readCfg === 'function' ? readCfg() : undefined;
          // 热配置：切回 guard/off 后不再隐藏（已隐藏的不会自动恢复，重开会话才彻底）。
          const shouldHide = live === undefined ? true : (wantsHide(live) && isRestrictionActive(live));
          const allowNow = live !== undefined && Array.isArray(live.allowTools) && live.allowTools.length > 0
            ? live.allowTools
            : allow;
          if (!shouldHide) {
            disposed = true;
            pluginCtx?.logger?.info?.('[dsh-qq-whale] mode 已不是 hide，跳过隐藏（只保留执行期拦截）');
            if (typeof dispose === 'function') dispose();
            return next();
          }
          const sig = signatureOf(Array.isArray(allowNow) ? allowNow : allow);
          if (applied !== sig) {
            const result = hideTools(agent, allowNow);
            if (result.ok === true && typeof result.dispose === 'function') {
              if (typeof appliedDispose === 'function') appliedDispose();
              appliedDispose = result.dispose;
            }
            if (result.ok) {
              applied = sig;
              pluginCtx?.logger?.info?.(`[dsh-qq-whale] 工具面已隐藏（${result.hidden} 个不可见）`);
            }
            // 失败不置位：下个 pre-step 再试（通常是因为工具还没注册齐）
          }
        } catch (error) {
          pluginCtx?.logger?.warn?.(`[dsh-qq-whale] 隐藏失败（下个回合再试）：${error?.message || error}`);
        }
      }
      return next();
    });
    return {
      ok: true,
      /** 撤掉监听 + 已应用的 restrict 层（用于插件重载后替换旧层）。 */
      dispose() {
        disposed = true;
        try { if (typeof dispose === 'function') dispose(); } catch { /* 忽略 */ }
        try { if (typeof appliedDispose === 'function') appliedDispose(); } catch { /* 忽略 */ }
        appliedDispose = undefined;
      },
    };
  } catch (error) {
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
    };
    // 插件卸载时把在它生命周期内装上的 guard 一并撤掉。
    if (typeof ctx.effect === 'function') ctx.effect(() => disposeAll);

    /** 给一个 QQ agent 装守门（幂等：同一 agent 只装一次）。 */
    const guardAgent = (agent, options = {}) => {
      const cfg = readCfg();
      const sig = `${cfg.mode}:${signatureOf(Array.isArray(cfg.allowTools) ? cfg.allowTools : [])}`;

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

      /** 本层登记的拆除函数（在 if 块里赋值，函数作用域声明，供尾部登记）。 */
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
        // 已经处在回合中间（pre-step 里才认出 QQ 会话）时，先当场隐藏一次，
        // 否则这一轮的工具清单仍是全量；订阅照旧保留，供名单热更新。
        let firstResult;
        if (options.hideNow === true) {
          
          firstResult = hideTools(agent, cfg.allowTools);
          hideResult = firstResult;
          if (firstResult.ok !== true) ctx.logger?.warn?.(`[dsh-qq-whale] 立即隐藏失败（${firstResult.reason}），等工具注册完成后再试`);
        }
        step = hideToolsAtFirstStep(agent, cfg.allowTools, ctx, readCfg);

        /**
         * 关键补丁：`agent/created` 触发时，preset 里的插件**可能还没注册完 scoped 工具**
         * （read/write/edit 等），此时 hideTools 会因「核心工具缺失」失败。
         * 而 `agent/pre-step` 来不及——agent-loop 的顺序是：
         *   tools.resolve()（定死本步工具集） → systemPrompt.assemble() → agent/pre-step
         * 所以在 pre-step 里 restrict 只对**下一个** step 生效。
         *
         * `tools/change` 是「不限作用域」的注册变更通知，工具注册完就会发；
         * 在它触发时补一次 restrict，就能赶在第一个 step 之前生效，成功后立刻解绑。
         */
        if (firstResult === undefined || firstResult.ok !== true) {
          let off = null;
          let done = false;
          const attempt = () => {
            if (done) return;
            try {
              const retry = hideTools(agent, readCfg().allowTools);
              if (retry.ok === true) {
                done = true;
                try { if (typeof off === 'function') off(); } catch { /* 忽略 */ }
                ctx.logger?.info?.(`[dsh-qq-whale] 工具注册完成后已收窄（agent ${String(agent.id)}，隐藏 ${retry.hidden} 个）`);
              }
            } catch { /* 下个通知再试 */ }
          };
          try {
            const agentCtx = agent?.ctx;
            if (agentCtx !== null && agentCtx !== undefined && typeof agentCtx.on === 'function') {
              off = agentCtx.on('tools/change', attempt);
            }
          } catch { /* 拿不到事件就靠 pre-step 兜底 */ }
        }
      }

      // 把本层的拆除方式登记到 agent 上（跨插件重载仍可见）。
      try {
        agent[LAYERS] = {
          signature: sig,
          guardDispose: installed?.dispose,
          hideDispose: options.hideNow === true ? (hideResult?.dispose ?? null) : null,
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
