/**
 * 发图节流：模型可以自主发图，但**不能让一个会话被图片刷屏**。
 *
 * 这是"授权自主"的必要配套：给了自由度，就要给上限。上限要宽到正常聊天永不撞墙
 * （默认每小时 12 张、两条间隔 15 秒），窄到刷屏能立刻拦住。
 *
 * 状态只放内存：进程重启即清零——节流是防刷屏，不是计费，不需要持久化。
 */

/** 每个 key（会话 id）一条时间戳队列，最旧的在前面。 */
const buckets = new Map();

/** 仅供测试重置。 */
export function resetThrottle() {
  buckets.clear();
}

/**
 * 检查是否允许再发一张。
 *
 * @param {string} key 会话标识（avatar/session id；拿不到就用 'unknown'）
 * @param {{ maxPerHour?: number, cooldownSec?: number }} limits
 * @param {number} [now]
 * @returns {{ ok: true } | { ok: false, reason: string, message: string, retryAfterSec?: number }}
 */
export function checkSendAllowed(key, limits = {}, now = Date.now()) {
  const maxPerHour = Number.isFinite(limits.maxPerHour) && limits.maxPerHour > 0 ? Math.floor(limits.maxPerHour) : Infinity;
  const cooldownMs = (Number.isFinite(limits.cooldownSec) && limits.cooldownSec > 0 ? limits.cooldownSec : 0) * 1000;

  const id = typeof key === 'string' && key !== '' ? key : 'unknown';
  const windowStart = now - 3600_000;
  const stamps = (buckets.get(id) ?? []).filter((t) => t > windowStart);

  if (stamps.length >= maxPerHour) {
    const oldest = stamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + 3600_000 - now) / 1000));
    buckets.set(id, stamps);
    return {
      ok: false,
      reason: 'rate_limited',
      message: `这个会话一小时内已经发了 ${stamps.length} 张图（上限 ${maxPerHour}）。${retryAfterSec} 秒后可再发；要放宽就调 send.maxPerHour`,
      retryAfterSec,
    };
  }

  if (cooldownMs > 0 && stamps.length > 0) {
    const last = stamps[stamps.length - 1];
    if (now - last < cooldownMs) {
      const retryAfterSec = Math.max(1, Math.ceil((cooldownMs - (now - last)) / 1000));
      buckets.set(id, stamps);
      return {
        ok: false,
        reason: 'cooldown',
        message: `刚发过图，${retryAfterSec} 秒后再发（send.cooldownSec）`,
        retryAfterSec,
      };
    }
  }

  stamps.push(now);
  buckets.set(id, stamps);
  return { ok: true };
}
