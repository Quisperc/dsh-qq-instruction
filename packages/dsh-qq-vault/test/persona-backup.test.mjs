/**
 * 人格备份的回归测试。
 *
 * 人设卡由 `dsh-qq-whale` 的 preset（`persona.prefix`）承载，仓库文件 `persona/whale.md`
 * 是它的编辑真源。这里锁住的承诺：
 *   1. `persona.source` 是**独立 item**，备份的是仓库里那份文件，不冒充任何配置项；
 *   2. 导入它只改仓库文件，**配置一字不动**；
 *   3. 仓库没有该文件时只是少一个可选项，不报错。
 *
 * 所有用例都在 /tmp 的合成目录里跑，绝不碰真实 profile。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { execFileSync } from 'node:child_process';
import { previewImport, resolvePaths, runExport, runImport, collectItems } from '../lib/bundle.js';

/** 官方协议下的 profile：两个插件段 + 一个无关段。 */
const PATCH = `# 顶部注释：迁移时要保住
- id: im-qqbot
  name: '@tencent-connect/dsh-qqbot'
  config:
    appId: '102049577'
    appSecret: 'SECRET-TARGET'
    preset: qq
- id: dsh-github
  name: '@perrylink/dsh-github'
`;

/** 造一套目录树；repoPersona 为 null 表示仓库里没有人格文件。 */
function makeTree(root, opts = {}) {
  const profileDir = path.join(root, 'profiles', 'web');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), opts.patch ?? PATCH, 'utf8');
  const workspace = path.join(root, 'QQ_msg');
  fs.mkdirSync(path.join(workspace, '.dsh-meow'), { recursive: true });
  fs.writeFileSync(path.join(workspace, '.dsh-meow', 'memory.db'), 'DB');
  const repoRoot = path.join(root, 'repo');
  if (opts.repoPersona !== null) {
    fs.mkdirSync(path.join(repoRoot, 'persona'), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, 'persona', 'whale.md'), opts.repoPersona ?? '# 仓库源文件\n', 'utf8');
  }
  return resolvePaths({ home: root, profile: 'web', workspace, repoRoot });
}

test('导出：persona.source 备份的是仓库文件（独立 item，不冒充配置项）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-p-src-'));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-p-out-'));
  try {
    const paths = makeTree(root, { repoPersona: '# 大肥鱼人设卡\n正文\n' });
    const exported = runExport({ items: ['persona.source'], paths, outDir });
    assert.equal(exported.ok, true, exported.error);
    assert.deepEqual(exported.files.map((file) => file.path), ['persona/whale.md']);

    const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-p-x-'));
    try {
      execFileSync('tar', ['xzf', exported.path, '-C', staging], { stdio: 'ignore' });
      const text = fs.readFileSync(path.join(staging, 'persona', 'whale.md'), 'utf8');
      assert.match(text, /大肥鱼人设卡/, '必须是仓库里那份原文');
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  } finally {
    for (const dir of [root, outDir]) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('仓库没有人格源文件时：清单里少这一项 + 一条 warning，不影响其它项', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-p-nosrc-'));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-p-out4-'));
  try {
    const paths = makeTree(root, { repoPersona: null });
    const all = collectItems(paths);
    assert.ok(!all.items.some((item) => item.id === 'persona.source'), '没有文件就不该列出来');
    assert.ok(all.warnings.some((w) => w.includes('人格源文件')), '要给一条可读的 warning');

    const exported = runExport({ items: ['im-qqbot.appSecret'], paths, outDir });
    assert.equal(exported.ok, true, exported.error);
    assert.deepEqual(exported.files.map((file) => file.id), ['im-qqbot.appSecret']);
  } finally {
    for (const dir of [root, outDir]) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('全链路：只导入 persona.source → 仓库文件被替换，profile 一字不改', () => {
  const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-p-src2-'));
  const dstRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-p-dst2-'));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-p-out2-'));
  try {
    const src = makeTree(srcRoot, { repoPersona: '# 源人格卡\n新文案\n' });
    const dst = makeTree(dstRoot, { repoPersona: '# 目标人格卡\n旧文案\n' });
    const beforePatch = fs.readFileSync(dst.patchPath, 'utf8');

    const exported = runExport({ items: ['persona.source'], paths: src, outDir });
    assert.equal(exported.ok, true, exported.error);

    const preview = previewImport({ bundlePath: exported.path, paths: dst });
    assert.equal(preview.ok, true, preview.error);
    const item = preview.items.find((entry) => entry.id === 'persona.source');
    assert.ok(item, `预览应包含 persona.source，实际：${preview.items.map((i) => i.id).join(',')}`);
    assert.equal(item.action, 'replace');
    assert.equal(item.changed, true);

    const imported = runImport({ bundlePath: exported.path, paths: dst, write: true, items: ['persona.source'] });
    assert.equal(imported.ok, true, imported.error);
    assert.deepEqual(imported.failed, []);

    const card = fs.readFileSync(dst.personaPath, 'utf8');
    assert.match(card, /源人格卡/, '仓库文件应被替换成源机器那份');
    assert.doesNotMatch(card, /旧文案/);
    // 核心承诺：配置一字不动
    assert.equal(fs.readFileSync(dst.patchPath, 'utf8'), beforePatch, '导入人格源文件不该碰 profile');
    // 导入前的备份存在（persona 文件会留 .bak-vault-*）
    const backups = fs.readdirSync(path.dirname(dst.personaPath)).filter((n) => n.includes('.bak-vault-'));
    assert.ok(backups.length >= 1, '覆盖前应备份原文件');
  } finally {
    for (const dir of [srcRoot, dstRoot, outDir]) fs.rmSync(dir, { recursive: true, force: true });
  }
});
