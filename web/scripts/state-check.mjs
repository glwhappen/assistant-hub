/**
 * 状态画廊回归：遍历 /dev 里所有对话状态，逐条断言。
 *
 * 用途: 改过消息渲染 / 样式 / 布局之后先跑这个，避免"只测顺利路径"。
 * 用法: node scripts/state-check.mjs
 *       BASE=http://127.0.0.1:4300 node scripts/state-check.mjs
 * 断言: 无 pageerror、无横向溢出、各状态的关键元素数量符合预期
 * 退出码: 0 全过 / 1 有失败
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const PASS_FILE = process.env.HUB_PASSWORD_FILE || '/root/assistant-hub/.hub-password';
const readPass = () => { try { return fs.readFileSync(PASS_FILE, 'utf8').trim(); } catch { return ''; } };
const login = async (page, base) => {
  const pw = readPass();
  if (!pw) return;
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async (p) => {
    await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p }) });
  }, pw);
};


const BASE = process.env.BASE || 'http://127.0.0.1:8898';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';

// 每个状态期望的 DOM 元素数量。null = 不检查
const EXPECT = {
  empty:        { mine: 0, proc: 0, tool: 0, empty: true },
  waiting:      { mine: 1, proc: 0, tool: 0, empty: false },
  thinking:     { mine: 1, proc: 1, tool: 0, empty: false },
  'tool-running': { mine: 1, proc: 1, tool: 1, empty: false, spinning: true },
  'tool-done':  { mine: 1, proc: 1, tool: 1, empty: false },
  'multi-tools': { mine: 1, proc: 1, tool: 4, empty: false, hasError: true },
  'tool-error': { mine: 1, proc: 1, tool: 1, empty: false, hasError: true },
  rich:         { mine: 0, proc: 0, tool: 0, empty: false, hasCode: true },
  long:         { mine: 6, proc: 0, tool: 0, empty: false },
  error:        { mine: 1, proc: 0, tool: 0, empty: true, hasErrText: true },
};

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'],
});

for (const width of [1600, 390]) {
  const page = await browser.newPage();
  await login(page, BASE);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // 网络抖动（断网/超时）不算 JS 错误，否则检查会偶发假失败、掩盖真问题
    if (/Failed to load resource|net::ERR|ERR_TIMED_OUT|ERR_INTERNET_DISCONNECTED/i.test(m.text())) return;
    errors.push(m.text());
  });
  await page.setViewport({ width, height: width === 390 ? 844 : 1000, isMobile: width === 390 });
  await page.goto(`${BASE}/dev`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('.g-item', { timeout: 10000 });

  const labels = await page.$$eval('.g-item b', (els) => els.map((e) => e.textContent.trim()));
  check(`[${width}] 画廊有 ${labels.length} 个状态`, labels.length === 10, labels.join('/'));

  const ids = Object.keys(EXPECT);
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    await page.evaluate((idx) => document.querySelectorAll('.g-item')[idx].click(), i);
    await new Promise((r) => setTimeout(r, 220));

    const got = await page.evaluate(() => {
      const f = document.querySelector('.g-frame');
      return {
        mine: f.querySelectorAll('.mine').length,
        proc: f.querySelectorAll('.process').length,
        tool: f.querySelectorAll('.tool-line').length,
        empty: !!f.querySelector('.empty'),
        spinning: !!f.querySelector('.spin'),
        hasError: !!f.querySelector('.tool-line.is-error'),
        hasCode: !!f.querySelector('.msg-code'),
        hasErrText: !!f.querySelector('.empty') && /失败|error|Error/i.test(f.querySelector('.empty')?.textContent || ''),
        overflowX: f.scrollWidth > f.clientWidth + 2,
      };
    });

    const exp = EXPECT[id];
    const bad = [];
    for (const k of ['mine', 'proc', 'tool', 'empty', 'spinning', 'hasError', 'hasCode', 'hasErrText']) {
      if (exp[k] === undefined) continue;
      if (got[k] !== exp[k]) bad.push(`${k}=${got[k]} 期望 ${exp[k]}`);
    }
    if (got.overflowX) bad.push('横向溢出');

    check(`[${width}] ${id}`, bad.length === 0, bad.join('; '));
  }
  check(`[${width}] 无 JS 错误`, errors.length === 0, errors.slice(0, 2).join(' | '));
  await page.close();
}

// 手机宽度下的额外检查：输入框不能小于 16px（否则 iOS 会自动放大）
{
  const page = await browser.newPage();
  await login(page, BASE);
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.goto(`${BASE}/dev`, { waitUntil: 'networkidle2' });
  const fs = await page.evaluate(() => getComputedStyle(document.querySelector('.g-frame textarea')).fontSize);
  check('手机宽度输入框 ≥16px（防 iOS 自动放大）', parseFloat(fs) >= 16, `font-size=${fs}`);
  await page.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('失败项：' + failed.map((f) => f.name).join('、'));
process.exit(failed.length ? 1 : 0);
