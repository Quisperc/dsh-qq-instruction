/**
 * dsh-qq-share —— 把 Twitter/X 链接解析成内容，并以「原生媒体流」发到当前 QQ 会话。
 *
 * 只做三件事：
 *   1. 往工具注册表里加一个 `share_post`（链接 → 正文/图片/视频 → 发到当前会话）；
 *   2. 解析交给 provider 注册表（目前只有 twitter/fxtwitter，加站点不用动工具层）；
 *   3. 发送走自己的 QQ REST 客户端（不启 WebSocket，不碰官方插件的连接与会话状态）。
 *
 * 明确不做的事：
 *   - 不用图床：QQ 的卡片/图片消息要求资源在 QQ 自己域内，外网域名会 40034141 失败；
 *     我们把字节用 `/files` 上传、再 `msg_type=7` 发出，既不依赖图床也不受该限制
 *     （详见 lib/transport.js 顶部说明）。
 *   - 不做被动回复：主动消息频控 60qpm（bot）/20qpm（单关系）/每群每天 1000 条，够用，
 *     也就不必为拿 msg_id 去改官方插件的消息链路。
 *
 * 一条不能丢的约定：配置**每次现读**（volatile 字段是引用对象），
 * 只在启动时读一次的话，设置页改完不会生效。
 */

import { Config, DEFAULT_CONFIG, hasCredentials, readConfig } from './config.js';
import { createShareTool, TOOL_DESCRIPTION, TOOL_NAME } from './tools/share.js';

export { Config, DEFAULT_CONFIG, hasCredentials, readConfig };
export { TOOL_DESCRIPTION, TOOL_NAME };
export { createShareTool } from './tools/share.js';
export { createRegistry, match, register, registry } from './providers/index.js';
export { createTwitterProvider, normalizePost, matchStatusUrl } from './providers/twitter.js';
export { buildMarkdown, buildStatsLine, buildTitle, formatCount, truncateText } from './render.js';
export { createTransport, FILE_TYPE } from './transport.js';
export { findPeer, parseSessionKey, prefsPath, readPrefs, resolvePeer } from './peer.js';
export { downloadWithLimit } from './media.js';

export const name = 'dsh-qq-share';

// 工具注册是插件的存在意义，tools 不是可选服务；声明后 apply 在 tools 就绪后运行。
export const inject = ['tools'];

/**
 * 注册工具：宿主 tools 服务的取法在 0.2.x 里有两种形态，这里都覆盖。
 *
 * @param {any} ctx
 * @param {() => any} make 每次调用返回新的工具定义（restrict/registrar 可能重建）
 * @returns {boolean} 是否已同步注册成功
 */
function registerTool(ctx, make) {
  const ready = (typeof ctx.get === 'function') ? ctx.get('tools') : undefined;
  if (ready !== undefined && ready !== null && typeof ready.register === 'function') {
    ctx.effect(() => ready.register(make()));
    return true;
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (child) => {
      child.effect(() => child.get('tools').register(make()));
    });
    return false;
  }
  ctx.effect(() => ctx.tools.register(make()));
  return true;
}

/**
 * 插件入口。
 *
 * @param {any} ctx Cordis 上下文
 * @param {any} rawConfig 插件配置（volatile 字段是引用，运行时会被就地更新）
 */
export function apply(ctx, rawConfig) {
  /** 每次现读，绝不缓存。 */
  const current = () => readConfig(rawConfig);
  const tool = createShareTool({ getConfig: current, logger: ctx.logger });

  void (async () => {
    let defineTool;
    try {
      ({ defineTool } = await import('@deepseek-ai/dsh-tools'));
    } catch (error) {
      ctx.logger?.warn?.(`[dsh-qq-share] 拿不到 @deepseek-ai/dsh-tools，${TOOL_NAME} 未注册：${error instanceof Error ? error.message : String(error)}`);
      return;
    }

    registerTool(ctx, () => (typeof defineTool === 'function' ? defineTool(tool) : tool));

    const cfg = current();
    if (cfg.enabled !== true) {
      ctx.logger?.info?.('[dsh-qq-share] 已加载但未启用（enabled=false）；到设置页打开后生效');
    } else if (!hasCredentials(cfg)) {
      ctx.logger?.info?.(`[dsh-qq-share] ${TOOL_NAME} 已注册，但缺 appId/appSecret：目前只能 send=false 解析`);
    } else {
      ctx.logger?.info?.(`[dsh-qq-share] ${TOOL_NAME} 已注册（appId=${cfg.appId}；图片 ≤${cfg.maxImages} 张/≤${cfg.maxImageMB}MB，视频 ≤${cfg.maxVideoSeconds}s/≤${cfg.maxVideoMB}MB）`);
    }
  })();
}
