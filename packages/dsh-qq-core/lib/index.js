/** dsh-qq-core：官方 QQ 协议的通用底座（无业务、无工具、无配置）。 */
export * as transport from './transport.js';
export * as peer from './peer.js';
export * as media from './media.js';
export * as hash from './hash.js';
export { createTransport, FILE_TYPE, QqApiError, TOKEN_URL, API_BASE, messagePath, filesPath } from './transport.js';
export { resolvePeer, parseSessionKey, findPeer, prefsPath, readPrefs } from './peer.js';
export { downloadWithLimit, formatBytes } from './media.js';
export { sha256Hex, hashFile } from './hash.js';
