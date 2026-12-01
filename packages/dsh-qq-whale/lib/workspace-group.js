/**
 * QQ 会话归组：把新会话挂进它 cwd 对应的 DSH 工作区。
 *
 * 为什么需要这个模块：
 *   官方插件 `@tencent-connect/dsh-qqbot` 只维护自己的「会话键 → 会话 id」映射，
 *   **不往 DSH 的 workspace 注册**（源码里只写 model-prefs，没有 sessionIds）。
 *   结果是每个新 QQ 会话在 Web GUI 里都掉进「未分组」，用户找不到、也没法按工作区续聊。
 *   旧 OneBot 插件会做这一步，所以那是「换协议后丢的一小块能力」。
 *
 * 为什么挂在 whale 而不是单开一个包：
 *   这段逻辑只对 QQ 会话有意义，而「哪些会话属于 QQ」的判据本来就在本插件里
 *   （`isQqAgent`）。为几十行代码再开一个包，会让 profile 多一个条目、市场多一个版本，
 *   维护成本大于收益。代价是 whale 的职责从「preset + 工具面」扩到「QQ 会话治理」，
 *   已在 README 与 ADR-014 里写明。
 *
 * 失败一律吞掉：归组是**体验性**能力，绝不能因为它报错而影响会话创建（`agent/created`
 * 是串行 awaited 的，监听器抛错会让 agent 创建失败）。
 */

import { realpathSync } from 'node:fs';

/**
 * 规范化路径用于比较（realpath 后去掉结尾斜杠）。
 * attach 本身会做同样的校验，这里提前对齐是为了能正确挑到目标工作区。
 *
 * @param {string} p
 * @returns {string}
 */
function normalize(p) {
  let out = String(p);
  try {
    out = realpathSync(out);
  } catch {
    // 路径不存在（理论上不会：cwd 必须存在才能建会话）——退回原字符串比较。
  }
  return out.length > 1 && out.endsWith('/') ? out.slice(0, -1) : out;
}

/**
 * 把会话挂到与其 cwd 相同的工作区。
 *
 * @param {any} ctx 插件上下文（用来取 `workspaceRegistry`）
 * @param {any} agent `agent/created` 给的 agent
 * @param {{ info?: (m: string) => void, warn?: (m: string) => void }} [logger]
 * @returns {Promise<boolean>} 是否真的挂上了（已在该组、无 registry、路径不匹配都返回 false）
 */
export async function attachSessionToWorkspace(ctx, agent, logger) {
  try {
    const registry = typeof ctx?.get === 'function' ? ctx.get('workspaceRegistry') : undefined;
    if (registry === null || registry === undefined || typeof registry.list !== 'function') return false;

    const session = agent !== null && agent !== undefined ? agent.session : undefined;
    const sessionId = session !== null && session !== undefined ? session.id : undefined;
    const cwd = session !== null && session !== undefined && session.header !== null && session.header !== undefined
      ? session.header.cwd
      : undefined;
    if (typeof sessionId !== 'string' || sessionId === '' || typeof cwd !== 'string' || cwd === '') return false;

    const want = normalize(cwd);
    const workspaces = registry.list();
    const target = workspaces.find((w) => normalize(w.path) === want);
    if (target === undefined) return false;
    // 幂等：已经在组里就别再写一次（attach 内部也会判，但先挡掉能少一次持久化）
    if (Array.isArray(target.sessionIds) && target.sessionIds.includes(sessionId)) return false;

    await target.attachSession(sessionId);
    try {
      logger?.info?.(`[dsh-qq-whale] QQ 会话已归组：${sessionId} → ${target.path}`);
    } catch { /* 日志失败不影响结果 */ }
    return true;
  } catch (error) {
    try {
      logger?.warn?.(`[dsh-qq-whale] 会话归组失败（忽略）：${error?.message ? String(error.message) : String(error)}`);
    } catch { /* 忽略 */ }
    return false;
  }
}
