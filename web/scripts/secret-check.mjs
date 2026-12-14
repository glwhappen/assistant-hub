#!/usr/bin/env node
/**
 * 凭据泄漏守卫：防止 API key / 密码再次进入仓库或落到沙箱可读处。
 *
 * 背景（2026-12-07 实测）：沙箱助手的 bash 能读出真 DeepSeek key，
 * 且该 key 早已被误提交进 git 历史（提交 657154c）。这套检查防止重演。
 *
 * 用法: node scripts/secret-check.mjs
 * 退出码: 0 全过 / 1 有失败
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const results = [];
const rec = (n, ok, d = '') => {
  results.push({ n, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`);
};

const git = (...args) => {
  try { return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return ''; }
};

/* 1. .gitignore 必须覆盖凭据路径 */
const IGNORE_PATTERNS = [
  '**/.pi/auth.json',
  '**/.pi/models-store.json',
];
const ignoreTxt = (() => { try { return fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8'); } catch { return ''; } })();
const missing = IGNORE_PATTERNS.filter((p) => !ignoreTxt.includes(p));
rec('.gitignore 覆盖凭据文件', missing.length === 0, missing.length ? `缺: ${missing.join(', ')}` : '');

/* 2. 工作区里的凭据文件必须真的被忽略 */
const candidates = [];
for (const dir of ['assistants', 'server/data']) {
  const base = path.join(ROOT, dir);
  if (!fs.existsSync(base)) continue;
  for (const entry of fs.readdirSync(base)) {
    for (const f of ['.pi/auth.json', '.pi/models-store.json', `${entry}-agent/auth.json`]) {
      const p = path.join(base, entry, f);
      if (fs.existsSync(p)) candidates.push(path.relative(ROOT, p));
    }
  }
}
const notIgnored = candidates.filter((rel) => {
  try { execFileSync('git', ['check-ignore', '-q', rel], { cwd: ROOT, stdio: 'ignore' }); return false; }
  catch { return true; }
});
rec('工作区凭据文件均被 git 忽略', notIgnored.length === 0,
  notIgnored.length ? `未忽略: ${notIgnored.slice(0, 3).join(', ')}` : `${candidates.length} 个文件`);

/* 3. 当前被 git 跟踪的文件里不能有凭据 */
const tracked = git('ls-files').split('\n').filter(Boolean);
const trackedSecrets = tracked.filter((f) => /(^|\/)auth\.json$|models-store\.json$/.test(f));
rec('git 跟踪的文件里没有凭据', trackedSecrets.length === 0,
  trackedSecrets.length ? trackedSecrets.slice(0, 3).join(', ') : `${tracked.length} 个文件已查`);

/* 4. 当前 HEAD 的树里不应有 sk- 明文（历史泄漏单独提示，需 rewrite 才能清除） */
const headLeak = (() => {
  const out = git('grep', '-I', '-E', 'sk-[A-Za-z0-9]{20,}', 'HEAD', '--', '.');
  return out ? out.split('\n').filter(Boolean) : [];
})();
rec('当前 HEAD 树里无 sk- 明文', headLeak.length === 0,
  headLeak.length ? headLeak.slice(0, 2).join(' | ') : '');

const historyHits = (() => {
  const out = git('log', '-S', 'sk-', '--oneline', '-200', '--all');
  return out ? out.split('\n').filter(Boolean) : [];
})();

/* 5. 沙箱 agent 目录不能在 sandboxDir 内部（否则 /work 可见） */
const sandboxSrc = (() => { try { return fs.readFileSync(path.join(ROOT, 'server/sandbox.mjs'), 'utf8'); } catch { return ''; } })();
const agentDirInside = /path\.join\(sandboxDir,\s*['"]\.pi['"]\)/.test(sandboxSrc);
rec('沙箱 agent 配置目录不在 sandboxDir 内', !agentDirInside,
  agentDirInside ? '仍用 sandboxDir/.pi，/work 会暴露凭据' : '');

/* 6. 子进程环境必须收紧（白名单或敏感项过滤，二选一都算合格） */
const envTightened = /const childEnv = \{|SENSITIVE\s*=|PI_OFFLINE/.test(sandboxSrc);
rec('沙箱子进程收紧环境变量', envTightened, envTightened ? '' : 'spawn 直接传了 process.env');

console.log('');
const failed = results.filter((r) => !r.ok);
console.log(`${results.length - failed.length}/${results.length} passed`);
if (historyHits.length) {
  console.log(`\n提示：${historyHits.length} 个历史提交的 diff 里出现过 sk-（含“删除 key 的修复提交”，不必都算泄漏）。`);
  console.log('  若确认历史里存过真 key，需 git filter-repo 清理后强推；清理前请先轮换该 key。');
}
process.exit(failed.length ? 1 : 0);
