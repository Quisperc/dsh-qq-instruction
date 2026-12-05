/**
 * provider 注册表。
 *
 * 为什么要有这一层：share_post 只认「链接」，不认站点。新增一个站点（b站、youtube…）
 * 只要实现 `{id, match, fetchPost}` 并 `register()` 一次，工具层完全不用改。
 * 未知域名一律 `match → null`，由工具回 `unsupported_provider`，不猜。
 *
 * `match` 返回 `{provider, statusId}`：工具需要 provider 对象去 `fetchPost`。
 * 注册返回 disposer（可直接交给 `ctx.effect`，符合官方资源注册规范）。
 */

import { createTwitterProvider } from './twitter.js';

/**
 * 造一个独立的注册表。
 *
 * 模块默认表在文件尾部用真实 fetch 建好；测试用 `createRegistry({fetchImpl})`
 * 拿一张干净的、全程 mock 的表，互不污染。
 *
 * @param {{ fetchImpl?: typeof fetch }} [options]
 * @returns {{
 *   register: (provider: any) => () => void,
 *   match: (url: unknown) => {provider: any, statusId: string} | null,
 *   list: () => any[],
 * }}
 */
export function createRegistry(options = {}) {
  /** @type {any[]} */
  const providers = [];
  /** @type {typeof fetch | undefined} */
  const fetchImpl = typeof options.fetchImpl === 'function' ? options.fetchImpl : undefined;

  const registry = {
    /**
     * 注册一个 provider。
     *
     * @param {any} provider 必须实现 `{id, match, fetchPost}`
     * @returns {() => void} disposer：移除该 provider（重复移除是幂等的）
     */
    register(provider) {
      if (provider === null || typeof provider !== 'object') {
        throw new TypeError('provider 必须是对象');
      }
      if (typeof provider.id !== 'string' || provider.id === '') {
        throw new TypeError('provider.id 必须是非空字符串');
      }
      if (typeof provider.match !== 'function' || typeof provider.fetchPost !== 'function') {
        throw new TypeError(`provider "${provider.id}" 必须实现 match(url) 与 fetchPost(statusId)`);
      }
      providers.push(provider);
      return () => {
        const index = providers.indexOf(provider);
        if (index >= 0) providers.splice(index, 1);
      };
    },

    /**
     * 用链接找 provider。空串/未知域名 → null。
     *
     * @param {unknown} url
     * @returns {{provider: any, statusId: string} | null}
     */
    match(url) {
      const text = typeof url === 'string' ? url.trim() : '';
      if (text === '') return null;
      for (const provider of providers) {
        let hit;
        try {
          hit = provider.match(text);
        } catch {
          // provider 自己写崩了，不该让整次调用失败——跳过它，继续看下一个。
          continue;
        }
        if (hit === null || hit === undefined) continue;
        const statusId = typeof hit === 'string' ? hit : hit.statusId;
        if (typeof statusId !== 'string' || statusId === '') continue;
        return { provider, statusId };
      }
      return null;
    },

    /** @returns {any[]} 当前已注册的 provider（副本） */
    list: () => providers.slice(),
  };

  // 内置 provider 总是第一个：Twitter/X 是本包的存在意义。
  registry.register(createTwitterProvider(fetchImpl === undefined ? {} : { fetchImpl }));
  return registry;
}

/** 模块级默认注册表（真实网络）。 */
export const registry = createRegistry();

/**
 * 往默认表里注册（快捷函数，等价于 `registry.register`）。
 *
 * @param {any} provider
 * @returns {() => void}
 */
export const register = (provider) => registry.register(provider);

/**
 * 用默认表匹配链接。
 *
 * @param {unknown} url
 * @returns {{provider: any, statusId: string} | null}
 */
export const match = (url) => registry.match(url);

export { createTwitterProvider };
