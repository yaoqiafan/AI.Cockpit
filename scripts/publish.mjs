#!/usr/bin/env node
// 发布到私有 npm 仓库
//
//   npm run release                    # 用 package.json 中的当前版本发布
//   npm run release -- patch           # 版本号 +0.0.1，提交并打 tag 后发布（也可 minor / major / 1.2.3）
//   npm run release -- --dry-run       # 只构建并预演，不修改版本、不上传
//   npm run release -- patch --push    # 发布成功后推送提交和 tag 到 git 远程
//
// 选项：
//   --registry <url>   指定仓库地址（默认取 package.json 的 publishConfig.registry，或环境变量 AICOCKPIT_REGISTRY）
//   --allow-dirty      允许工作区有未提交的改动
//   --skip-build       跳过构建（直接发布现有 dist/）
//
// 不会修改全局 npm registry 配置，也不保存任何密码：未登录时会调用 npm login，由你在终端里输入账号。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const readPkg = () => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const bump = argv.find((a, i) => !a.startsWith('--') && argv[i - 1] !== '--registry');
const dryRun = flag('--dry-run');
const registry = (option('--registry') || process.env.AICOCKPIT_REGISTRY || readPkg().publishConfig?.registry || '').trim();

if (bump && !/^(patch|minor|major|prepatch|preminor|premajor|prerelease|\d+\.\d+\.\d+(-[\w.]+)?)$/.test(bump)) {
  fail(`无效的版本参数：${bump}（可用 patch / minor / major / x.y.z）`);
}
if (!/^https?:\/\//.test(registry)) fail('未配置仓库地址：请在 package.json 的 publishConfig.registry 中设置，或使用 --registry <url>');

// ---------- 工具函数 ----------
function fail(msg) {
  console.error(`\n✖ ${msg}`);
  process.exit(1);
}
function step(msg) {
  console.log(`\n▶ ${msg}`);
}
/** 运行命令；inherit=true 时直接接管终端（用于交互/长输出） */
function sh(cmd, { inherit = true, allowFail = false } = {}) {
  const r = spawnSync(cmd, { cwd: root, shell: true, stdio: inherit ? 'inherit' : 'pipe', encoding: 'utf8' });
  if (r.status !== 0 && !allowFail) fail(`命令失败：${cmd}${inherit ? '' : `\n${(r.stderr || r.stdout || '').trim()}`}`);
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}
const reg = `--registry ${registry}`;

// ---------- 1. 环境检查 ----------
const pkg = readPkg();
console.log(`包：${pkg.name}@${pkg.version}\n仓库：${registry}${dryRun ? '\n模式：预演（--dry-run）' : ''}`);
if (registry.startsWith('http://')) console.log('⚠ 仓库使用 HTTP 明文传输，账号和令牌在网络上不加密。');

step('检查仓库连通性');
if (!sh(`npm ping ${reg}`, { inherit: false, allowFail: true }).ok) fail(`无法连接仓库 ${registry}`);
console.log('  ✓ 可连接');

const inGit = existsSync(join(root, '.git'));
if (inGit && !flag('--allow-dirty')) {
  step('检查 git 工作区');
  const status = sh('git status --porcelain', { inherit: false }).out;
  if (status) fail(`工作区有未提交的改动，请先提交，或加 --allow-dirty：\n${status}`);
  console.log('  ✓ 干净');
}

// ---------- 2. 登录 ----------
step('检查登录状态');
let who = sh(`npm whoami ${reg}`, { inherit: false, allowFail: true });
if (!who.ok) {
  if (dryRun) {
    console.log('  未登录（预演模式下跳过登录）');
  } else {
    console.log('  未登录，请输入私有仓库的账号密码（邮箱可随意填写）：');
    // legacy：Verdaccio 等私有仓库使用用户名/密码登录，而不是 npm 官方的网页登录
    sh(`npm login ${reg} --auth-type=legacy`);
    who = sh(`npm whoami ${reg}`, { inherit: false, allowFail: true });
    if (!who.ok) fail('登录失败');
  }
}
if (who.ok) console.log(`  ✓ 已登录：${who.out}`);

// ---------- 3. 构建 ----------
if (!flag('--skip-build')) {
  step('类型检查与构建');
  sh('npm run build');
}
if (!existsSync(join(root, 'dist', 'cli.js')) || !existsSync(join(root, 'dist', 'web', 'index.html'))) {
  fail('dist/ 不完整，请先执行 npm run build');
}

// ---------- 4. 版本号 ----------
if (bump && !dryRun) {
  step(`更新版本号（${bump}）`);
  // 在 git 仓库中会自动提交并打 tag：v<版本>
  sh(`npm version ${bump} -m "release: v%s"`, { inherit: false });
} else if (bump) {
  console.log(`\n（预演：跳过版本号更新 ${bump}）`);
}
const version = readPkg().version;

step(`检查 ${pkg.name}@${version} 是否已发布`);
const exists = sh(`npm view ${pkg.name}@${version} version ${reg}`, { inherit: false, allowFail: true });
if (exists.ok && exists.out) {
  fail(`${pkg.name}@${version} 已存在于仓库，npm 不允许覆盖。请指定新版本，例如：npm run release -- patch`);
}
console.log('  ✓ 未发布过');

// ---------- 5. 发布 ----------
step(dryRun ? '预演发布' : '发布');
// 构建已在上面完成，--ignore-scripts 避免 prepublishOnly 重复构建
const pub = sh(`npm publish ${reg} --ignore-scripts${dryRun ? ' --dry-run' : ''}`, { allowFail: true });
if (!pub.ok) {
  if (bump && inGit) {
    console.error(`\n发布失败。如需撤销版本号提交：git tag -d v${version} && git reset --hard HEAD~1`);
  }
  fail('npm publish 失败');
}

// ---------- 6. 推送 ----------
if (!dryRun && inGit && flag('--push')) {
  step('推送提交与 tag');
  sh('git push --follow-tags');
}

console.log(`\n✔ ${dryRun ? '预演完成' : '发布成功'}：${pkg.name}@${version}`);
if (!dryRun) {
  console.log(`\n安装 / 升级：\n  npm install -g ${pkg.name} --registry ${registry}`);
  if (bump && inGit && !flag('--push')) console.log('\n别忘了推送版本提交：git push --follow-tags');
}
