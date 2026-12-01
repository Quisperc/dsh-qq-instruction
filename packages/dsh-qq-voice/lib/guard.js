/**
 * 权限与节流：决定「这条语音允不允许合成」。
 *
 * 换官方协议后本插件**不再发送**（发送交给 `qqbot_send_file`），所以这里只剩两件事：
 *   1. **发言人身份**：只认拥有者。解析不到就拒——不做「猜一个」的宽松处理。
 *   2. **节流**：每小时条数 + 两条之间的冷却；**在合成之前**判断，别先花钱再拒绝。
 *
 * 身份判据有两代格式，都要认（用户明确说过不必兼容旧链路，但老会话的文本仍可能出现在
 * 上下文里，认它是零成本的，且能避免「老会话里突然不能用了」的困惑）：
 *   - OneBot 时代：`[QQ群 778916943 · 昵称(507678128) · 身份:拥有者｜…]`
 *   - 官方协议群聊：`[昵称 (openid)] 正文 (@you)` —— **没有身份标记**，因此 isOwner=false。
 *     官方私聊**完全不带前缀**，故无法确认身份。
 *
 * 为什么官方格式判不了拥有者还要认它：拒绝时能给出更准确的原因
 * （「官方协议的消息头不含身份标记」比「拿不到当前消息」有用得多）。
 */

/** 群聊消息头（OneBot）：`[QQ群 778916943 · 昵称(507678128) · 身份:拥有者｜拥有者+本群群主]` */
const GROUP_HEADER = /^\[QQ群\s+(\d+)\s*·\s*([\s\S]*?)\((\d+)\)\s*·\s*身份:([^\]]*)\]/;
/** 私聊消息头（OneBot）：`[QQ私聊 · 昵称(507678128) · 身份:拥有者｜拥有者]` */
const PRIVATE_HEADER = /^\[QQ私聊\s*·\s*([^\]]*?)\((\d+)\)\s*·\s*身份:([^\]]*)\]/;
/**
 * 官方协议群聊头：`[昵称 (openid)] 正文`。
 *
 * openid 形如 `A1B2C3D4E5F6…`（大写十六进制/短横线，长度远超普通昵称里的括号内容），
 * 用它把「人名(备注)」这类普通括号排除掉。
 */
const OFFICIAL_GROUP_HEADER = /^\[([^\[\]]{1,40}?)\s*\(([A-Za-z0-9_-]{16,})\)\]/;

/**
 * 解析发言人。
 *
 * @param {unknown} text 一条用户消息的文本（可以很长，只看头部的方括号段）
 * @returns {{ok: true, scope: 'group'|'private', groupId: string, userId: string, displayName: string, roleText: string, isOwner: boolean, format: 'onebot'|'official'}
 *   | {ok: false, error: string}}
 */
export function parseSpeaker(text) {
  const head = typeof text === 'string' ? text.slice(0, 400) : '';
  if (head.trim() === '') return { ok: false, error: '拿不到当前消息，无法确认发言人' };

  const group = GROUP_HEADER.exec(head);
  if (group !== null) {
    const [, groupId, displayName, userId, roleText] = group;
    return {
      ok: true,
      format: 'onebot',
      scope: 'group',
      groupId,
      userId,
      displayName: displayName.trim(),
      roleText: roleText.trim(),
      // 只认「拥有者」这一个标记：群主/管理员不代表是 bot 的主人。
      isOwner: /拥有者/.test(roleText),
    };
  }

  const priv = PRIVATE_HEADER.exec(head);
  if (priv !== null) {
    const [, displayName, userId, roleText] = priv;
    return {
      ok: true,
      format: 'onebot',
      scope: 'private',
      groupId: '',
      userId,
      displayName: displayName.trim(),
      roleText: roleText.trim(),
      isOwner: /拥有者/.test(roleText),
    };
  }

  const official = OFFICIAL_GROUP_HEADER.exec(head);
  if (official !== null) {
    const [, displayName, userId] = official;
    return {
      ok: true,
      format: 'official',
      scope: 'group',
      groupId: '',
      userId,
      displayName: displayName.trim(),
      roleText: '',
      // 官方群消息头里没有身份字段，无法判定拥有者 → 保守为 false。
      isOwner: false,
    };
  }

  return {
    ok: false,
    error: '当前会话不是 QQ 会话（消息头里没有「[QQ群 …]」/「[QQ私聊 …]」/「[昵称 (openid)]」）',
  };
}

/**
 * 发言人与拥有者校验。
 *
 * @param {{speaker: any, ownerOnly: boolean}} opts
 * @returns {{ok: true} | {ok: false, error: string}}
 */
export function checkOwner(opts) {
  const { speaker, ownerOnly } = opts ?? {};
  if (speaker?.ok !== true) return { ok: false, error: speaker?.error ?? '无法确认发言人' };
  if (ownerOnly === true && speaker.isOwner !== true) {
    const who = speaker.roleText !== '' ? `身份:${speaker.roleText}` : (speaker.format === 'official' ? '官方协议消息头不含身份标记' : '未标注身份');
    return {
      ok: false,
      error: `语音只给拥有者用（当前发言人 ${speaker.displayName || speaker.userId}，${who}）`,
    };
  }
  return { ok: true };
}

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
