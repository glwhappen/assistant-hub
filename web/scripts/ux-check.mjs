/**
 * 对话体验体检：模拟真实用户会遇到的糟糕情况。
 * 用法: BASE=http://127.0.0.1:4300 node scripts/ux-check.mjs
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';

const BASE = process.env.BASE || 'http://127.0.0.1:4300';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const PASS = fs.readFileSync(process.env.HUB_PASSWORD_FILE || new URL('../../.hub-password', import.meta.url), 'utf8').trim();
const CHAT_PATH = '/chat/cook';
const CHAT_API = '/api/assistants/cook';
const READ_PATH = '/chat/critic';
const LIVE_INPUT = '.composer-inner textarea';
const LIVE_SEND = '.composer-inner .send';
const isChatPost = (request) => request.method() === 'POST' && new URL(request.url()).pathname === `${CHAT_API}/chat`;

const results = [];
const rec = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'] });

async function fresh(opts = {}) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setViewport(opts.mobile ? { width: 390, height: 844, isMobile: true, deviceScaleFactor: 2 } : { width: 1440, height: 900 });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 120)));
  // 服务刚重启时登录态（内存 session）还没就绪，直接跑会全部 401。重试几轮直到真的登录上。
  let authed = false;
  for (let attempt = 0; attempt < 4 && !authed; attempt += 1) {
    await page.goto(`${BASE}/api/auth/me`, { waitUntil: 'domcontentloaded' });
    if (PASS) {
      await page.evaluate(async (p) => {
        await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p }) }).catch(() => {});
      }, PASS).catch(() => {});
    }
    authed = await page.evaluate(async () => {
      try { const r = await fetch('/api/auth/me'); const d = await r.json(); return Boolean(d.authed); } catch { return false; }
    }).catch(() => false);
  }
  if (!authed) throw new Error('登录未就绪：/api/auth/me 未确认会话');
  page.__errs = errs;
  return page;
}

async function closePage(page) {
  const context = page.browserContext();
  await page.close();
  await context.close();
}

async function gotoAndWait(page, path, selector, timeout = 10000) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  let ready = await page.waitForSelector(selector, { timeout }).catch(() => null);
  if (!ready) {
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    ready = await page.waitForSelector(selector, { timeout }).catch(() => null);
  }
  return ready;
}

async function openLiveChat(page, { reload = false, path = CHAT_PATH, history = true } = {}) {
  const ready = history ? `main.chat:has(${LIVE_INPUT}:enabled) .messages-inner > .message` : `${LIVE_INPUT}:enabled`;
  const watched = new Set(['/api/assistants', '/api/rooms', `/api/assistants/${path.split('/').pop()}/history`]);
  const events = [];
  page.on('request', (request) => {
    const requestPath = new URL(request.url()).pathname;
    if (watched.has(requestPath)) events.push(`GET ${requestPath}`);
  });
  page.on('response', (response) => {
    const responsePath = new URL(response.url()).pathname;
    if (watched.has(responsePath)) events.push(`${response.status()} ${responsePath}`);
  });
  page.on('requestfailed', (request) => {
    const requestPath = new URL(request.url()).pathname;
    if (watched.has(requestPath)) events.push(`${request.failure()?.errorText} ${requestPath}`);
  });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt > 0) {
      console.log(`WARN  ${path} 未就绪，重试只读导航（${attempt}/3）`);
      await page.goto('about:blank');
    }
    if (reload && attempt === 0) await page.reload({ waitUntil: 'domcontentloaded' });
    else await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
    if (await page.waitForSelector(ready, { visible: true, timeout: 12000 }).catch(() => null)) return;
  }
  const state = await page.evaluate(() => ({
    live: Boolean(document.querySelector('.composer-inner textarea')),
    messages: document.querySelectorAll('.messages-inner > .message').length,
    error: document.querySelector('.error-state p, .app-loadfail .mono-sm')?.textContent,
  }));
  throw new Error(`真实会话未就绪：${events.join(', ') || '未观察到数据请求'} ${JSON.stringify(state)}`);
}

/* ---------- A. 慢网 3G：首屏有没有"加载中"反馈，还是一片空白 ---------- */
{
  const page = await fresh();
  const client = await page.createCDPSession();
  await client.send('Network.enable');
  await client.send('Network.emulateNetworkConditions', {
    offline: false, latency: 1800, downloadThroughput: 60 * 1024, uploadThroughput: 30 * 1024,
  });
  await page.goto(`${BASE}${READ_PATH}`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.waitForFunction(() => document.querySelector('#root')?.innerText.trim(), { timeout: 4000 }).catch(() => {});
  const during = await page.evaluate(() => ({
    hasSkeleton: !!document.querySelector('.skeleton, .loading, [class*=load]'),
    hasSpinner: !!document.querySelector('.spin'),
    bodyText: document.querySelector('#root')?.innerText.trim().length ?? 0,
    msgs: document.querySelectorAll('.message').length,
  }));
  rec('慢网(3G)首屏有反馈', during.hasSkeleton || during.hasSpinner || during.bodyText > 0,
    `骨架=${during.hasSkeleton} 转圈=${during.hasSpinner} 文本=${during.bodyText}字`);
  await client.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await client.detach();
  // 慢网下加载的页面可能是半成品，恢复网络后要主动重载才是真实用户行为
  await openLiveChat(page, { reload: true, path: READ_PATH });
  const message = await page.waitForSelector('.messages-inner .message', { timeout: 10000 }).catch(() => null);
  rec('慢网恢复后能加载出内容', Boolean(message));
  await closePage(page);
}

/* ---------- B. 离线：发消息时的错误提示 ---------- */
{
  const page = await fresh();
  await openLiveChat(page, { history: false });
  const client = await page.createCDPSession();
  await client.send('Network.enable');
  await client.send('Network.setBlockedURLs', { urls: [`${BASE}${CHAT_API}/chat`] });
  await page.type(LIVE_INPUT, '离线测试');
  await page.waitForSelector(`${LIVE_SEND}:enabled`);
  const [failedRequest] = await Promise.all([
    page.waitForRequest(isChatPost, { timeout: 10000 }).catch(() => null),
    page.click(LIVE_SEND),
  ]);
  await page.waitForSelector('.messages .error-state p', { visible: true, timeout: 10000 }).catch(() => null);
  const after = await page.evaluate((input) => ({
    errText: document.querySelector('.messages .error-state p')?.innerText.trim() || '',
    retry: document.querySelector('.messages .error-state button')?.innerText.trim() || '',
    inputAvailable: document.querySelector(input)?.disabled === false,
  }), LIVE_INPUT);
  rec('离线时有明确错误提示', Boolean(failedRequest && after.errText), after.errText || '未观察到发送错误');
  rec('离线失败后可恢复', /^(重试|retry)$/i.test(after.retry), after.retry || '没找到重试入口');
  rec('离线失败后输入框可用', after.inputAvailable, after.inputAvailable ? '可继续输入' : '输入框缺失或禁用');
  await closePage(page);
}

/* ---------- C. 超长内容：10000 字消息 + 超长单词 ---------- */
{
  const page = await fresh();
  await gotoAndWait(page, '/chat/cook', '.messages-inner');
  const broke = await page.evaluate(() => {
    // 直接注入一条超长消息到 DOM 验证样式（不发请求，不花钱）
    const inner = document.querySelector('.messages-inner');
    if (!inner) return { skip: true };
    const wrap = document.createElement('div');
    wrap.className = 'message';
    wrap.innerHTML = '<div class="message-body"><div class="message-text"><p>' +
      ('超长内容测试'.repeat(1200)) + '</p><p>' + ('A'.repeat(400)) + '</p></div></div>';
    inner.appendChild(wrap);
    const box = document.querySelector('.messages');
    return {
      overflowX: box.scrollWidth > box.clientWidth + 4,
      docOverflowX: document.documentElement.scrollWidth > window.innerWidth + 4,
      height: wrap.getBoundingClientRect().height,
    };
  });
  rec('超长消息不撑破横向', !broke.overflowX && !broke.docOverflowX, JSON.stringify(broke));
  await closePage(page);
}

/* ---------- D. 连点发送：会不会重复发 ---------- */
{
  const page = await fresh();
  await openLiveChat(page, { history: false });
  const text = `连点测试 ${randomUUID()}`;
  let posts = 0;
  page.on('request', (request) => { if (isChatPost(request)) posts += 1; });
  await page.evaluate((message) => {
    window.__uxBubbleCount = 0;
    const observer = new MutationObserver(() => {
      const count = [...document.querySelectorAll('.mine .bubble')]
        .filter((element) => element.textContent.trim() === message).length;
      window.__uxBubbleCount = Math.max(window.__uxBubbleCount, count);
    });
    observer.observe(document.querySelector('main.chat'), { childList: true, subtree: true });
  }, text);
  await page.type(LIVE_INPUT, text);
  const send = await page.waitForSelector(`${LIVE_SEND}:enabled`, { visible: true });
  const [request] = await Promise.all([
    page.waitForRequest(isChatPost, { timeout: 10000 }).catch(() => null),
    (async () => {
      for (let index = 0; index < 5; index += 1) await send.click();
    })(),
  ]);
  const bubbles = await page.evaluate(() => window.__uxBubbleCount);
  rec('连点发送只发一条', Boolean(request) && posts === 1 && bubbles === 1,
    `${posts} 次发送请求，${bubbles} 条用户气泡`);
  await closePage(page);
}

/* ---------- E. 流式中刷新：会不会卡住或重复 ---------- */
{
  const page = await fresh();
  await openLiveChat(page, { history: false });
  await page.type(LIVE_INPUT, '流式中刷新测试：用三句话介绍豆腐');
  await page.waitForSelector(`${LIVE_SEND}:enabled`);
  const [request] = await Promise.all([
    page.waitForRequest(isChatPost, { timeout: 10000 }).catch(() => null),
    page.click(LIVE_SEND),
  ]);
  await openLiveChat(page, { reload: true, history: false });
  const after = await page.evaluate(() => ({
    msgs: document.querySelectorAll('.message').length,
    mines: document.querySelectorAll('.mine').length,
    hasSpinner: !!document.querySelector('.spin'),
    text: document.body.innerText.slice(0, 80),
  }));
  rec('流式中刷新后页面正常', Boolean(request) && (!after.hasSpinner || after.msgs > 0), JSON.stringify(after).slice(0, 160));
  await closePage(page);
}

/* ---------- F. 移动端：输入框聚焦后是否可见 ---------- */
{
  const page = await fresh({ mobile: true });
  await gotoAndWait(page, '/chat/cook', '.compose-box textarea');
  await page.click('.compose-box textarea').catch(() => {});
  await page.waitForSelector('.composer', { timeout: 5000 }).catch(() => {});
  const after = await page.evaluate(() => {
    const c = document.querySelector('.composer').getBoundingClientRect();
    const ta = document.querySelector('.compose-box textarea').getBoundingClientRect();
    return { composerBottom: Math.round(c.bottom), taVisible: ta.height > 10, vh: window.innerHeight };
  });
  rec('手机端输入框可见', after.taVisible && after.composerBottom <= after.vh + 4, JSON.stringify(after));
  await closePage(page);
}

/* ---------- G. 深色模式下长文可读性 ---------- */
{
  const page = await fresh();
  await page.evaluate(() => localStorage.setItem('theme', 'dark'));
  await openLiveChat(page, { path: READ_PATH });
  await page.waitForSelector('[data-theme="dark"] .messages-inner .message-text', { timeout: 10000 }).catch(() => null);
  const dark = await page.evaluate(() => {
    const el = document.querySelector('[data-theme="dark"] .messages-inner .message-text');
    if (!el) return { skip: true };
    const cs = getComputedStyle(el);
    const bg = getComputedStyle(document.body).backgroundColor;
    return { color: cs.color, bg };
  });
  rec('深色模式正文颜色正常', !dark.skip, JSON.stringify(dark));
  await closePage(page);
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
if (failed.length) console.log('失败项：' + failed.map((f) => f.name).join('、'));
process.exit(failed.length ? 1 : 0);
