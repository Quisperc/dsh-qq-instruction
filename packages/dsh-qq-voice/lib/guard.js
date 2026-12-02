/**
 * 节流：每小时条数 + 两条之间的冷却，**在合成之前**判断，别先花钱再拒绝。
 *
 * 身份判定已整体移交官方插件（OpenID 白名单）。旧的 OneBot 消息头解析与
 * `ownerOnly` 随协议迁移一起删除——不再兼容旧链路。
 */

/**
 * 节流器：内存计数，够用且不落盘（重启清零是可接受的行为——宁可多给一次机会）。
 *
 * @param {{maxPerHour?: number, cooldownSec?: number, now?: () => number, limits?: () => {maxPerHour?: number, cooldownSec?: number}}} [options]
 */
export function createThrottle(options = {}) {
  // 限额每次现取：设置页把 maxPerHour 从 6 改成 2 时，不该重建成一个新的节流器
  // （那样等于把已用额度清零，用户会以为自己又有了 2 条）。
  const limits = () => {
    if (typeof options.limits === 'function') {
      const raw = options.limits() ?? {};
      return {
        maxPerHour: Number.isFinite(raw.maxPerHour) ? Number(raw.maxPerHour) : 6,
        cooldownSec: Number.isFinite(raw.cooldownSec) ? Number(raw.cooldownSec) : 10,
      };
    }
    return {
      maxPerHour: Number.isFinite(options.maxPerHour) ? Number(options.maxPerHour) : 6,
      cooldownSec: Number.isFinite(options.cooldownSec) ? Number(options.cooldownSec) : 10,
    };
  };
  const now = typeof options.now === 'function' ? options.now : Date.now;
  /** @type {number[]} */
  let stamps = [];

  /** 丢掉一小时之前的记录。 */
  const prune = () => {
    const cutoff = now() - 60 * 60 * 1000;
    stamps = stamps.filter((t) => t > cutoff);
  };

  return {
    /**
     * @returns {{ok: true} | {ok: false, error: string, retryAfterSec: number}}
     */
    check() {
      prune();
      const { maxPerHour, cooldownSec } = limits();
      if (maxPerHour > 0 && stamps.length >= maxPerHour) {
        const oldest = stamps[0] ?? now();
        const retryAfterSec = Math.max(1, Math.ceil((oldest + 60 * 60 * 1000 - now()) / 1000));
        return {
          ok: false,
          retryAfterSec,
          error: `语音发得太频繁：每小时上限 ${maxPerHour} 条，约 ${retryAfterSec} 秒后可再发`,
        };
      }
      if (cooldownSec > 0 && stamps.length > 0) {
        const last = stamps[stamps.length - 1] ?? 0;
        const waitMs = last + cooldownSec * 1000 - now();
        if (waitMs > 0) {
          const retryAfterSec = Math.max(1, Math.ceil(waitMs / 1000));
          return { ok: false, retryAfterSec, error: `语音冷却中：两条之间至少隔 ${cooldownSec} 秒，还要等 ${retryAfterSec} 秒` };
        }
      }
      return { ok: true };
    },
    /** 记一次成功产出（写盘成功即计数）。 */
    record() {
      prune();
      stamps.push(now());
    },
    /** 剩余额度（给工具返回值用，让模型知道还能生成几条）。 */
    stats() {
      prune();
      const { maxPerHour, cooldownSec } = limits();
      return {
        usedLastHour: stamps.length,
        remaining: maxPerHour > 0 ? Math.max(0, maxPerHour - stamps.length) : Infinity,
        maxPerHour,
        cooldownSec,
      };
    },
    /** 测试用：清空。 */
    reset() {
      stamps = [];
    },
  };
}
