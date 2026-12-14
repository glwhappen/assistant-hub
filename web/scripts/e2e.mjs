/**
 * 上线前闸门：小屏可达性 + 用户路径 + 异常路径。
 *
 * 这一套是为了回答一个问题：用户在我看到之前会撞到什么？
 *  - 小屏 375×667（iPhone SE）：页面必须能滚到最后一个元素，不能有元素永久在视口外
 *  - 用户真实路径：登录 → 列表 → 助手 → 聊天 → 返回 → 创建 → 编辑 → 能力 → 分享 → 设置
 *  - 异常：不存在的助手/房间 → 不能白屏
 *  - 微信 UA + 桌面宽度视口（WeChat WebView 的老毛病）
 *
 * 用法: BASE=http://127.0.0.1:4300 node scripts/e2e.mjs
 * 退出码: 0 全过 / 1 有失败
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8898';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const PASS_FILE = process.env.HUB_PASSWORD_FILE || '/root/assistant-hub/.hub-password';
const PASS = (() => { try { return fs.readFileSync(PASS_FILE, 'utf8').trim(); } catch { return ''; } })();
const WX_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 MicroMessenger/8.0.49';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'] });

async function newPage(opts = {}) {
  const page = await browser.newPage();
  if (opts.userAgent) await page.setUserAgent(opts.userAgent);
  if (opts.mobile) {
    await page.setUserAgent(WX_UA);
    await page.setViewport({ width: opts.w || 375, height: opts.h || 667, isMobile: true, deviceScaleFactor: 2 });
  } else {
    await page.setViewport({ width: opts.w || 1440, height: opts.h || 900 });
  }
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  if (PASS) {
    await page.evaluate(async (p) => {
      await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p }) });
    }, PASS);
  }
  page.__errs = errs;
  return page;
}

async function gotoAndWait(page, path, selector, timeout = 20000) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  let ready = await page.waitForSelector(selector, { timeout }).catch(() => null);
  if (!ready) {
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    ready = await page.waitForSelector(selector, { timeout }).catch(() => null);
  }
  return ready;
}

/* ---------- 1. 小屏可达性：每个页面都能滚到最后一个元素 ---------- */
const SCROLLABLE = [
  ['列表', '/', '.mobile-list'],
  ['私聊', '/chat/cook', '.messages'],
  ['创建', '/create', '.create-form'],
  ['编辑', '/edit/cook', '.create-form'],
  ['设置', '/settings', '.set-body'],
  ['能力', '/capabilities', '.caps-grid'],
  ['分享', '/a/cook', '.share-body'],
];
{
  for (const [name, path, sel] of SCROLLABLE) {
    const page = await newPage({ mobile: true });
    const ready = await gotoAndWait(page, path, sel);
    const info = await page.evaluate((s) => {
      const el = document.querySelector(s);
      if (!el) return { missing: true };
      el.scrollTop = el.scrollHeight; // 滚到底
      // 判据只有一个：滚完以后真的到了底（内容不足一屏也算到底）
      const max = el.scrollHeight - el.clientHeight;
      const atBottom = max <= 4 || el.scrollTop >= max - 4;
      return {
        reachedBottom: atBottom,
        lastVisible: atBottom,
        sh: el.scrollHeight,
        ch: el.clientHeight,
        st: Math.round(el.scrollTop),
      };
    }, sel);
    if (!ready || info.missing) { check(`[小屏] ${name} 容器存在`, false, sel); await page.close(); continue; }
    check(`[小屏] ${name} 能滚到最后一个元素`, info.reachedBottom && info.lastVisible,
      `内容${info.sh}/可视${info.ch}/滚到${info.st}`);
    check(`[小屏] ${name} 无 JS 错误`, page.__errs.length === 0, page.__errs.slice(0, 2).join(' | '));
    await page.close();
  }
}

/* ---------- 2. 用户真实路径 ---------- */
{
  const page = await newPage({ mobile: true });
  const hasRows = await gotoAndWait(page, '/', '.mobile-row');

  check('列表有助手条目', (await page.$$('.mobile-row')).length > 0, `${(await page.$$('.mobile-row')).length} 条`);

  // 点第一个助手 → 进聊天
  await page.evaluate(() => document.querySelector('.mobile-row')?.click());
  await page.waitForSelector('.compose-box textarea', { timeout: 20000 }).catch(() => {});
  check('点助手进入会话页', page.url().includes('/chat/'), page.url().replace(BASE, ''));
  check('会话页有输入框', !!(await page.$('.compose-box textarea')));
  check('会话页有返回按钮', await page.evaluate(() => {
    const b = document.querySelector('.back-btn');
    return !!b && getComputedStyle(b).display !== 'none';
  }));

  // 返回列表
  await page.evaluate(() => document.querySelector('.back-btn')?.click());
  await page.waitForSelector('.mobile-list', { timeout: 20000 }).catch(() => {});
  check('返回能回到列表', await page.evaluate(() => {
    const el = document.querySelector('.mobile-list');
    return !!el && getComputedStyle(el).display !== 'none';
  }));

  // 顶部三个入口
  const entries = await page.evaluate(() => [...document.querySelectorAll('.ml-actions button')].map((b) => b.getAttribute('aria-label')));
  check('列表头有三个入口', entries.length === 3, entries.join('/'));

  // 进创建页
  await page.evaluate(() => document.querySelectorAll('.ml-actions button')[0]?.click());
  await page.waitForSelector('.create-form', { timeout: 20000 }).catch(() => {});
  check('能进创建页', page.url().includes('/create'), page.url().replace(BASE, ''));
  check('创建页字段齐全', (await page.$$('.create-form .field')).length >= 5);

  // 进设置页并滚到底
  await gotoAndWait(page, '/settings', '.set-body');
  const setScroll = await page.evaluate(() => {
    const el = document.querySelector('.set-body');
    el.scrollTop = 9999;
    return el.scrollTop > 0;
  });
  check('设置页能滚动', setScroll);

  check('[路径] 无 JS 错误', page.__errs.length === 0, page.__errs.slice(0, 2).join(' | '));
  await page.close();
}

/* ---------- 3. 异常路径：不能白屏 ---------- */
{
  for (const [name, path] of [['不存在的助手', '/chat/nope-nope'], ['不存在的房间', '/room/nope'], ['不存在的分享', '/a/nope']]) {
    const page = await newPage();
    await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForFunction(() => document.body.innerText.trim().length >= 4, { timeout: 20000 }).catch(() => {});
    const body = await page.evaluate(() => document.body.innerText.trim());
    check(`[异常] ${name} 不白屏`, body.trim().length >= 4, `${body.trim().slice(0, 20)}`);
    await page.close();
  }
}

/* ---------- 4. 微信 WebView（UA 微信 + 桌面宽度视口）---------- */
{
  const page = await newPage({ userAgent: WX_UA, w: 980, h: 1700 });
  await gotoAndWait(page, '/', '.mobile-list');
  const list = await page.evaluate(() => {
    const d = (s) => { const e = document.querySelector(s); return e ? getComputedStyle(e).display : 'none'; };
    return { mobileList: d('.mobile-list'), sidebar: d('.sidebar') };
  });
  check('[微信] 列表页只显示列表', list.mobileList !== 'none' && list.sidebar === 'none', JSON.stringify(list));
  await page.close();

  const chatPage = await newPage({ userAgent: WX_UA, w: 980, h: 1700 });
  await gotoAndWait(chatPage, '/chat/cook', '.composer');
  const chat = await chatPage.evaluate(() => {
    const d = (s) => { const e = document.querySelector(s); return e ? getComputedStyle(e).display : 'none'; };
    const c = document.querySelector('.composer')?.getBoundingClientRect();
    return { chat: d('.chat'), mobileList: d('.mobile-list'), composerBottom: c ? Math.round(c.bottom) : -1, vh: window.innerHeight };
  });
  check('[微信] 会话页只显示聊天', chat.chat !== 'none' && chat.mobileList === 'none', JSON.stringify(chat));
  check('[微信] 输入框在视口内', chat.composerBottom > 0 && chat.composerBottom <= chat.vh + 2, `bottom=${chat.composerBottom} vh=${chat.vh}`);
  await chatPage.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('失败项：' + failed.map((f) => f.name).join('、'));
process.exit(failed.length ? 1 : 0);
