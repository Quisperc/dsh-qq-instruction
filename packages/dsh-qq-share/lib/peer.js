/**
 * 从当前 DSH 会话反查 QQ 的发送目标（peer）。
 *
 * 为什么要反查：工具拿到的是 `exec.agent.session.id`（如 `session-74f4ea3e-…`），
 * 但 QQ 的 REST 接口要的是 `openid` + `c2c/group`。官方 QQ 插件把两者的映射写在自己的
 * `~/.dsh-qqbot/model-prefs.json` 里（`sessionIds` 段，键是
 * `qqbot:<appId>:<c2c|group>:<openid>`），这里只读那个文件，**不写、不改**，
 * 也不去碰官方插件的运行时对象——这样两个插件互不依赖、也互不干扰。
 *
 * 读不到文件 / 没有匹配项时返回 null，由调用方回 `not_a_qq_session`：
 * 这是「在 Web GUI 里点了个链接」的正常情况，不是错误。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * 默认的 model-prefs 路径。
 *
 * 官方插件用的是 `~/.dsh-qqbot/model-prefs.json`（容器内即
 * `/data/dsh/home/.dsh-qqbot/model-prefs.json`）。用环境变量留一个逃生口，
 * 便于测试/多 profile 部署，不在代码里写死宿主布局。
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {string}
 */
export function prefsPath(env = process.env) {
  const custom = typeof env.DSH_QQBOT_PREFS === 'string' ? env.DSH_QQBOT_PREFS.trim() : '';
  if (custom !== '') return custom;
  return path.join(os.homedir(), '.dsh-qqbot', 'model-prefs.json');
}

/**
 * 解析 QQ 会话键：`qqbot:<appId>:<c2c|group>:<openid>`。
 *
 * openid 是十六进制串，理论上不含冒号；但为了不让将来的格式变化把整条键判死，
 * 第四段之后的内容一律拼回 openid。
 *
 * @param {unknown} key
 * @returns {{appId: string, kind: 'c2c'|'group', openid: string} | null}
 */
export function parseSessionKey(key) {
  if (typeof key !== 'string') return null;
  const parts = key.split(':');
  if (parts.length < 4) return null;
  const [scheme, appId, kind] = parts;
  const openid = parts.slice(3).join(':');
  if (scheme !== 'qqbot') return null;
  if (appId === '') return null;
  if (kind !== 'c2c' && kind !== 'group') return null;
  if (openid === '') return null;
  return { appId, kind, openid };
}

/**
 * 在 model-prefs 的内容里找 `value === sessionId` 的键。
 *
 * @param {unknown} prefs model-prefs.json 解析后的对象
 * @param {unknown} sessionId 当前 agent.session.id
 * @returns {{appId: string, kind: 'c2c'|'group', openid: string} | null}
 */
export function findPeer(prefs, sessionId) {
  if (typeof sessionId !== 'string' || sessionId === '') return null;
  const map = prefs !== null && typeof prefs === 'object' ? prefs.sessionIds : undefined;
  if (map === null || typeof map !== 'object' || Array.isArray(map)) return null;
  for (const [key, value] of Object.entries(map)) {
    if (value !== sessionId) continue;
    const peer = parseSessionKey(key);
    if (peer !== null) return peer;
  }
  return null;
}

/**
 * 读并解析 model-prefs.json；文件不存在/损坏都返回 null（不抛）。
 *
 * @param {string} [file]
 * @returns {any | null}
 */
export function readPrefs(file = prefsPath()) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 解析当前会话对应的 QQ peer。
 *
 * @param {unknown} sessionId
 * @param {{ prefs?: unknown, prefsPath?: string }} [options]
 *   `prefs` 直接给内容（测试用）；否则按 `prefsPath` 读文件。
 * @returns {{appId: string, kind: 'c2c'|'group', openid: string} | null}
 */
export function resolvePeer(sessionId, options = {}) {
  if (typeof sessionId !== 'string' || sessionId === '') return null;
  const prefs = options.prefs !== undefined ? options.prefs : readPrefs(options.prefsPath ?? prefsPath());
  return findPeer(prefs, sessionId);
}
