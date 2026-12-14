/**
 * P0 shell smoke test — real browser, real assertions.
 *
 * 用途: 用真实 Chrome 逐条验证 P0 验收清单，避免“build 过了但页面白屏”。
 * 用法: node scripts/smoke.mjs            （需要先起一个静态服务）
 *       SMOKE_URL=http://127.0.0.1:4173 node scripts/smoke.mjs
 * 依赖: puppeteer-core + 本机 Chrome（CHROME_PATH 可覆盖，默认 /usr/bin/google-chrome）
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


const BASE = process.env.SMOKE_URL || 'http://127.0.0.1:8898';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const visible = (page, sel) => page.evaluate((s) => {
  const el = document.querySelector(s);
  if (!el) return false;
  const r = el.getBoundingClientRect();
  const st = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0';
}, sel);

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'],
});

// ---------- 桌面 ----------
{
  const page = await browser.newPage();
  await login(page, BASE);
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    // 网络抖动（断网/超时）不算 JS 错误，否则检查会偶发假失败、掩盖真问题
    if (/Failed to load resource|net::ERR|ERR_TIMED_OUT|ERR_INTERNET_DISCONNECTED/i.test(m.text())) return;
    errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.goto(`${BASE}/chat/cook`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('.chat', { timeout: 10000 });

  check('桌面左右两栏齐全', !!(await page.$('.sidebar')) && !!(await page.$('.chat')));
  check('消息区存在', !!(await page.$('.messages')));
  check('输入框存在', !!(await page.$('.compose-box textarea')));
  const headCount = (await page.$$('.chat-head-actions button')).length;
  check('头部有编辑/分享入口', headCount >= 2, `${headCount} 个按钮`);

  // 语言切换
  const before = await page.evaluate(() => document.body.innerText);
  await page.click('.top-tools button');
  await wait(400);
  const after = await page.evaluate(() => document.body.innerText);
  check('中英切换生效', before !== after && /Recipe|Film|Message|Group/.test(after), `after 含英文=${/Recipe|Film|Message|Group/.test(after)}`);

  // 主题切换 + 持久化
  await page.click('.side-head .icon-btn');
  await wait(300);
  const theme = await page.evaluate(() => document.documentElement.dataset.theme);
  const persisted = await page.evaluate(() => localStorage.getItem('theme'));
  check('主题切到暗色', theme === 'dark', `data-theme=${theme}`);
  check('主题持久化到 localStorage', persisted === 'dark', `localStorage.theme=${persisted}`);

  check('console 无错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  await page.close();
}

// ---------- 移动端 ----------
{
  const page = await browser.newPage();
  await login(page, BASE);
  await page.setViewport({ width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle2' });
  await page.waitForSelector('.mobile-list', { timeout: 10000 });

  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  check('390px 无横向滚动', sw <= 390, `scrollWidth=${sw}`);
  check('移动端显示列表页', await visible(page, '.mobile-list'));
  check('移动端隐藏侧栏', !(await visible(page, '.sidebar')));

  await page.click('.mobile-row');
  await wait(500);
  check('点进会话切到聊天页', await visible(page, '.chat'));
  check('聊天页有返回按钮', await visible(page, '.back-btn'));

  await page.click('.back-btn');
  await wait(400);
  check('返回回到列表页', await visible(page, '.mobile-list'));
  await page.close();
}

await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) {
  console.log('失败项：' + failed.map((f) => f.name).join('、'));
}
process.exit(failed.length ? 1 : 0);
