/**
 * 逐配置项导出/导入的核心验收。
 *
 * 用户的原始诉求：「改成每一个导入的配置项都进行对比，由用户进行多选确认再导入；
 * 导出也更新为根据每一个配置项，由用户多选后确认导出。」
 *
 * 这里锁住三件事：
 *   1. 导出选定项 → 预览**只报这些项**（不会顺带把整段都列出来）；
 *   2. 只应用其中 1 项 → 目标配置里**其余字节完全不变**（注释、缩进、未选中的键一字不改）；
 *   3. 配置项**动态发现**：插件新增的一级键与二级键不需要改代码就会出现在清单里。
 *
 * 配置形状是官方 QQ Bot 协议（2026-12-02）：`im-qqbot` / `dsh-qq-whale` / `dsh-qq-voice`，
 * 其中 `access.*` 与 `sendFile.*` 是映射型一级键 → 拆成二级项参与勾选。
 *
 * 全程 /tmp 合成目录，不碰真实 profile。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { collectItems, previewImport, resolvePaths, runExport, runImport } from '../lib/bundle.js';
import { writeItemBlock } from '../lib/items.js';

/**
 * 目标机器的配置：刻意带大量注释、缩进、以及「不该被动的键」。
 * 任何一处被重排，测试都会失败——这正是"非侵入式"的定义。
 */
const TARGET_PATCH = `# ═══ 顶部说明：这一段注释必须原样保留 ═══
- id: ui-settings-general
  config:
    welcomeNoticeVersion: 1
- id: im-qqbot
  name: '@tencent-connect/dsh-qqbot'
  config:
    # ① 凭据与路由
    appId: '102049577'
    appSecret: 'TARGET-SECRET'
    preset: qq
    cwd: /data/dsh/home/Documents/deepseek-harness/QQ_msg
    # ② 准入（映射型：每条子键都是独立配置项）
    access:
      c2cMode: open
      c2cAllow: []
      groupMode: open
      groupAllow: []
    # ③ 发文件路径白名单
    sendFile:
      restrictPaths: true
      extraRoots:
        - /data/dsh/home/Documents/deepseek-harness/QQ_msg/voice-out
- id: dsh-qq-whale
  name: 'dsh-qq-whale'
  config:
    # ④ 工具面
    mode: hide
- id: dsh-github
  name: '@perrylink/dsh-github'
`;

/** 源机器：凭据 / 准入 / 工具面三项都与目标不同，用于验证「只同步被勾选的那项」。 */
const SOURCE_PATCH = TARGET_PATCH
  .replace("'TARGET-SECRET'", "'SOURCE-SECRET'")
  .replace('      c2cMode: open', '      c2cMode: allowlist')
  .replace('    mode: hide', '    mode: guard');

/** 造一对源/目标目录树。 */
function makePair() {
  const make = (patch) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-gran-'));
    const profileDir = path.join(root, 'profiles', 'web');
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), patch, 'utf8');
    const workspace = path.join(root, 'QQ_msg');
    fs.mkdirSync(path.join(workspace, '.dsh-meow'), { recursive: true });
    fs.writeFileSync(path.join(workspace, '.dsh-meow', 'memory.db'), 'DB');
    const repoRoot = path.join(root, 'repo');
    fs.mkdirSync(path.join(repoRoot, 'persona'), { recursive: true });
    fs.writeFileSync(path.join(repoRoot, 'persona', 'whale.md'), '# 源人格\n', 'utf8');
    return { root, paths: resolvePaths({ home: root, profile: 'web', workspace, repoRoot }) };
  };
  return { src: make(SOURCE_PATCH), dst: make(TARGET_PATCH) };
}

/** 断言用：返回发生变化的行号。 */
function diffLines(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if (a[i] !== b[i]) out.push(i);
  }
  return out;
}

test('导出 3 项：包里只有这 3 项，manifest.items 逐项带 id/sha256', () => {
  const { src } = makePair();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-gran-out-'));
  try {
    const exported = runExport({
      items: ['im-qqbot.appSecret', 'im-qqbot.access.c2cMode', 'whale.mode'],
      paths: src.paths,
      outDir,
    });
    assert.equal(exported.ok, true, exported.error);
    assert.deepEqual(
      exported.files.map((file) => file.id).sort(),
      ['im-qqbot.access.c2cMode', 'im-qqbot.appSecret', 'whale.mode'],
    );
    assert.deepEqual(
      exported.files.map((file) => file.path).sort(),
      ['items/im-qqbot.access.c2cMode.yml', 'items/im-qqbot.appSecret.yml', 'items/whale.mode.yml'],
    );
    const items = exported.manifest.items;
    assert.equal(items.length, 3);
    for (const item of items) {
      assert.ok(typeof item.id === 'string' && item.id.length > 0, 'item 必须有 id');
      assert.ok(item.path.startsWith('items/'), '项文件应放在 items/ 下');
      assert.ok(item.bytes > 0);
      assert.match(item.sha256, /^[0-9a-f]{64}$/);
    }
    // 没勾的项不能被打包
    assert.ok(!exported.files.some((file) => file.id === 'im-qqbot.appId'), '没勾的 appId 不该出现');
  } finally {
    fs.rmSync(src.root, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('预览只报包里那 2 项，并逐项给出 current/incoming 与动作', () => {
  const { src, dst } = makePair();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-gran-out-'));
  try {
    const exported = runExport({ items: ['im-qqbot.appSecret', 'im-qqbot.access.c2cMode'], paths: src.paths, outDir });
    const preview = previewImport({ bundlePath: exported.path, paths: dst.paths });
    assert.equal(preview.ok, true, preview.error);
    assert.deepEqual(preview.items.map((item) => item.id).sort(), ['im-qqbot.access.c2cMode', 'im-qqbot.appSecret']);
    assert.deepEqual(preview.items.map((item) => item.action), ['replace', 'replace']);
    for (const item of preview.items) {
      assert.equal(item.changed, true);
      assert.equal(typeof item.current.bytes, 'number');
      assert.equal(typeof item.incoming.bytes, 'number');
      assert.ok(item.current.preview.length > 0, '应给当前内容预览');
      assert.ok(item.incoming.preview.length > 0, '应给包内内容预览');
      if (item.sensitive === true) {
        // 密钥默认脱敏：两边预览都是 ***，看不出差异是刻意设计；差异由 action/changed 表达
        assert.match(item.current.preview, /\*\*\*/);
        assert.doesNotMatch(item.current.preview, /SECRET/);
      } else {
        assert.notEqual(item.current.preview, item.incoming.preview, '非敏感项两边内容应确实不同');
      }
    }
    assert.ok(!preview.items.some((item) => item.id === 'im-qqbot.access.groupMode'), '未打包的项不该出现');
  } finally {
    fs.rmSync(src.root, { recursive: true, force: true });
    fs.rmSync(dst.root, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('只应用 1 项：其余配置（含注释、缩进、未选中的键）逐字不变', () => {
  const { src, dst } = makePair();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-gran-out-'));
  try {
    const before = fs.readFileSync(dst.paths.patchPath, 'utf8');
    const exported = runExport({
      items: ['im-qqbot.appSecret', 'im-qqbot.access.c2cMode', 'whale.mode'],
      paths: src.paths,
      outDir,
    });
    const imported = runImport({
      bundlePath: exported.path,
      paths: dst.paths,
      write: true,
      items: ['whale.mode'],
    });
    assert.equal(imported.ok, true, imported.error);
    assert.deepEqual(imported.failed, []);

    const after = fs.readFileSync(dst.paths.patchPath, 'utf8');
    const changed = diffLines(before, after);
    assert.equal(changed.length, 1, `只应有一行变化，实际变化行：${changed.join(',')}`);
    assert.match(after.split('\n')[changed[0]], /mode: guard/);

    // 没勾的项保持目标机原值
    assert.ok(after.includes("appSecret: 'TARGET-SECRET'"), '没勾 appSecret → 密钥不许被改');
    assert.ok(after.includes('      c2cMode: open'), '没勾 c2cMode → 准入不许被改');
    // 注释与无关条目原样
    assert.ok(after.includes('# ═══ 顶部说明：这一段注释必须原样保留 ═══'));
    assert.ok(after.includes('# ① 凭据与路由'));
    assert.ok(after.includes('# ② 准入（映射型：每条子键都是独立配置项）'));
    assert.ok(after.includes('# ③ 发文件路径白名单'));
    assert.ok(after.includes('- id: dsh-github'));
    assert.equal(after.split('- id: im-qqbot').length - 1, 1);
  } finally {
    fs.rmSync(src.root, { recursive: true, force: true });
    fs.rmSync(dst.root, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('动态发现：新增的一级键与二级键都自动出现在清单里', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-gran-new-'));
  try {
    const profileDir = path.join(root, 'profiles', 'web');
    fs.mkdirSync(profileDir, { recursive: true });
    fs.writeFileSync(path.join(profileDir, 'cordis.patch.yml'), `- id: im-qqbot
  config:
    appId: '1'
    streaming: true
    vision:
      maxBytes: 4096
      maxTokens: 512
- id: dsh-qq-whale
  config:
    mode: hide
    allowTools:
      - read
`, 'utf8');
    const paths = resolvePaths({ home: root, profile: 'web', workspace: path.join(root, 'w'), repoRoot: root });
    const items = collectItems(paths);
    const ids = items.items.map((item) => item.id);
    assert.ok(ids.includes('im-qqbot.streaming'), '新增的一级键应被发现');
    assert.ok(ids.includes('im-qqbot.vision.maxBytes'), '新增的二级键应被发现');
    assert.ok(ids.includes('whale.mode'), 'whale 的配置项也要发现');
    assert.ok(ids.includes('whale.allowTools'));
    assert.ok(!ids.includes('im-qqbot.vision'), '映射型一级键本身不该在清单里');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('目标机器缺整段时：该项记为 create，导入后新增而不破坏其它条目', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-gran-create-'));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-gran-out-'));
  const srcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-gran-src-'));
  try {
    const srcProfile = path.join(srcRoot, 'profiles', 'web');
    fs.mkdirSync(srcProfile, { recursive: true });
    fs.writeFileSync(path.join(srcProfile, 'cordis.patch.yml'), `- id: dsh-qq-voice
  name: 'dsh-qq-voice'
  config:
    enabled: true
    ttsModel: qwen-audio-3.0-tts-flash
`, 'utf8');
    const srcPaths = resolvePaths({ home: srcRoot, profile: 'web', workspace: path.join(srcRoot, 'w'), repoRoot: srcRoot });

    const dstProfile = path.join(root, 'profiles', 'web');
    fs.mkdirSync(dstProfile, { recursive: true });
    const dstPatch = path.join(dstProfile, 'cordis.patch.yml');
    fs.writeFileSync(dstPatch, '# 目标机原有内容\n- id: dsh-github\n  name: x\n', 'utf8');
    const dstPaths = resolvePaths({ home: root, profile: 'web', workspace: path.join(root, 'w'), repoRoot: root });

    const exported = runExport({ items: ['voice.ttsModel'], paths: srcPaths, outDir });
    assert.equal(exported.ok, true, exported.error);

    const preview = previewImport({ bundlePath: exported.path, paths: dstPaths });
    const item = preview.items.find((entry) => entry.id === 'voice.ttsModel');
    assert.equal(item.action, 'create', '目标没有这项 → create');
    assert.equal(item.current.present, false);

    const imported = runImport({ bundlePath: exported.path, paths: dstPaths, write: true, items: ['voice.ttsModel'] });
    assert.equal(imported.ok, true, imported.error);
    const after = fs.readFileSync(dstPatch, 'utf8');
    assert.ok(after.includes('# 目标机原有内容'), '原有注释要保留');
    assert.ok(after.includes('- id: dsh-github'), '原有条目要保留');
    assert.ok(after.includes('- id: dsh-qq-voice'), '应新增 voice 段');
    assert.ok(after.includes('ttsModel: qwen-audio-3.0-tts-flash'));
  } finally {
    for (const dir of [root, outDir, srcRoot]) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('未勾选的项就算包里有也不写：显式 items 白名单是唯一入口', () => {
  const { src, dst } = makePair();
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-gran-out-'));
  try {
    const exported = runExport({ items: ['im-qqbot.appSecret', 'im-qqbot.access.c2cMode'], paths: src.paths, outDir });
    const imported = runImport({
      bundlePath: exported.path,
      paths: dst.paths,
      write: true,
      items: ['im-qqbot.access.c2cMode'],
    });
    assert.equal(imported.ok, true, imported.error);
    const after = fs.readFileSync(dst.paths.patchPath, 'utf8');
    assert.ok(after.includes("appSecret: 'TARGET-SECRET'"), '没勾 appSecret 就不能改密钥');
    assert.ok(after.includes('      c2cMode: allowlist'), '勾了的 c2cMode 应来自源机器');
    assert.ok(after.includes('      groupMode: open'), '兄弟键不能被动');
  } finally {
    fs.rmSync(src.root, { recursive: true, force: true });
    fs.rmSync(dst.root, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('行内流式 config（config: {…}）：明确报错并原样返回，绝不写重复键', () => {
  const patch = `- id: im-qqbot
  name: 'x'
  config: {appId: '1'}
- id: other
  y: 1
`;
  const result = writeItemBlock(patch, '- id: im-qqbot', 'preset', 'preset: qq');
  assert.equal(result.ok, false, '流式写法必须拒绝，而不是插一个重复的 config:');
  assert.match(result.error, /行内流式/);
  assert.equal(result.text, patch, '拒绝时原文必须一字不改');
});
