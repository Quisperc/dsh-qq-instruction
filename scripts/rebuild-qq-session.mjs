#!/usr/bin/env node
/**
 * 重建 QQ 会话（安全版）：备份 → 删会话目录 → 清三处引用。
 *
 * 为什么要这个脚本：2026-12-06 手工删会话时漏了 `~/.dsh-qqbot/model-prefs.json`
 * 里的 `sessionIds` 映射，官方插件仍去 resume 已删除的文件，下一条消息直接
 * ENOENT 崩溃（「⚠️ 本轮异常结束」）。手工做这件事**一定**会漏，所以脚本化。
 *
 * 用法：
 *   node scripts/rebuild-qq-session.mjs --list
 *   node scripts/rebuild-qq-session.mjs --all
 *   node scripts/rebuild-qq-session.mjs --session session-xxxx
 *   node scripts/rebuild-qq-session.mjs --all --dry-run
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync, cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const SESSIONS_ROOT = process.env.QQ_SESSIONS_ROOT
  ?? '/data/dsh/sessions/--data-dsh-home-Documents-deepseek-harness-QQ_msg--';
const PREFS = process.env.QQ_PREFS ?? join(homedir(), '.dsh-qqbot', 'model-prefs.json');
const WORKSPACE = process.env.QQ_WORKSPACE ?? '/data/dsh/storages/workspace.json';
const PROJCACHE = '/data/dsh/storages/session_projcache/sessions';
const BACKUP_ROOT = '/data/dsh/home/QQBotV2/backups';

const argv = process.argv.slice(2);
const dryRun = argv.includes('--dry-run');
const all = argv.includes('--all');
const listOnly = argv.includes('--list');
const idx = argv.indexOf('--session');
const only = idx >= 0 ? argv[idx + 1] : undefined;

const readJson = (p, fallback) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return fallback; } };

function sessionsOnDisk() {
  if (!existsSync(SESSIONS_ROOT)) return [];
  return readdirSync(SESSIONS_ROOT).filter((n) => n.startsWith('session-') && existsSync(join(SESSIONS_ROOT, n, 'session.v4.jsonl.zstd')));
}

function liveMappings() {
  const prefs = readJson(PREFS, {});
  const entries = Object.entries(prefs.sessionIds ?? {});
  return entries.filter(([, v]) => existsSync(join(SESSIONS_ROOT, v, 'session.v4.jsonl.zstd')));
}

if (listOnly) {
  console.log('磁盘上的 QQ 会话：');
  for (const n of sessionsOnDisk()) console.log('  ', n);
  console.log('\nmodel-prefs 映射：');
  for (const [k, v] of Object.entries(readJson(PREFS, {}).sessionIds ?? {})) {
    const alive = existsSync(join(SESSIONS_ROOT, v, 'session.v4.jsonl.zstd'));
    console.log(`   ${alive ? '✓' : '✗ 失效'} ${k} → ${v}`);
  }
  process.exit(0);
}

const targets = all ? sessionsOnDisk() : (only ? [only] : []);
if (targets.length === 0) {
  console.error('什么都没选。用 --list 看现状，--all 全重建，或 --session <id> 指定一个。');
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const backupDir = join(BACKUP_ROOT, `qq-session-rebuild-${stamp}`);

if (dryRun) {
  console.log('[dry-run] 将备份到', backupDir);
  console.log('[dry-run] 将删除:', targets.join(', '));
  console.log('[dry-run] 将清理 model-prefs / workspace / projcache 中指向它们的引用');
  process.exit(0);
}

mkdirSync(backupDir, { recursive: true });
for (const id of targets) {
  const dir = join(SESSIONS_ROOT, id);
  if (existsSync(dir)) cpSync(dir, join(backupDir, id), { recursive: true });
}

// 1) 删会话目录
for (const id of targets) rmSync(join(SESSIONS_ROOT, id), { recursive: true, force: true });

// 2) 清 model-prefs（漏这步就会 ENOENT）
const prefs = readJson(PREFS, { sessionIds: {} });
for (const [k, v] of Object.entries(prefs.sessionIds ?? {})) {
  if (targets.includes(v)) delete prefs.sessionIds[k];
}
writeFileSync(PREFS, JSON.stringify(prefs, null, 2));

// 3) 清 workspace sessionIds
if (existsSync(WORKSPACE)) {
  const ws = readJson(WORKSPACE, {});
  for (const w of Object.values(ws.tables?.workspaces ?? {})) {
    if (Array.isArray(w.sessionIds)) w.sessionIds = w.sessionIds.filter((x) => !targets.includes(x));
  }
  writeFileSync(WORKSPACE, JSON.stringify(ws, null, 2));
}

// 4) 清投影缓存
for (const id of targets) rmSync(join(PROJCACHE, `${id}.json`), { force: true });

console.log(`已重建 ${targets.length} 个会话；备份在 ${backupDir}`);
console.log('下一步：在 QQ 里发一条消息，会话会按当前 preset 新建。');
