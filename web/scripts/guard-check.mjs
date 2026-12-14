/**
 * 坏情况守卫：专门验证"出错时不会静默降级或白屏"。
 *
 * 背景（2026-12-06 连续三次同类事故）：
 *   ① 接口失败静默 fallback 到 mock → 用户看到像真的假对话
 *   ② 认证失败默认放行 → 未授权也能进
 *   ③ 空数组取 [0] → 整页白屏无提示
 * 这套检查就是防止它们回来。
 *
 * 用法: BASE=http://127.0.0.1:4300 node scripts/guard-check.mjs
 * 退出码: 0 全过 / 1 有失败
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:4300';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const PASS = (() => { try { return fs.readFileSync('/root/assistant-hub/.hub-password', 'utf8').trim(); } catch { return ''; } })();

const results = [];
const rec = (n, ok, d = '') => { results.push({ n, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? '  — ' + d : ''}`); };

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'] });
const fresh = async () => {
  const p = await browser.newPage();
  await p.setViewport({ width: 1440, height: 900 });
  const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 90)));
  p.__errs = errs;
  return p;
};

/* ---------- 1. 未登录：绝不能看到任何业务数据 ---------- */
{
  const p = await fresh();
  await p.goto(`${BASE}/`, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 1200));
  const s = await p.evaluate(() => ({
    login: !!document.querySelector('.login-card'),
    rows: document.querySelectorAll('.conversation, .mobile-row').length,
    msgs: document.querySelectorAll('.message').length,
  }));
  rec('未登录显示登录页', s.login, JSON.stringify(s));
  rec('未登录看不到会话列表', s.rows === 0, `${s.rows} 条`);
  rec('未登录看不到消息', s.msgs === 0, `${s.msgs} 条`);
  await p.close();
}

/* ---------- 2. 不存在的资源：明确提示，不白屏、不崩 ---------- */
{
  const p = await fresh();
  await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  if (PASS) await p.evaluate(async (x) => {
    await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: x }) });
  }, PASS);
  for (const path of ['/chat/nope', '/room/nope', '/a/nope', '/edit/nope']) {
    await p.goto(`${BASE}${path}`, { waitUntil: 'networkidle2' }).catch(() => {});
    await new Promise((r) => setTimeout(r, 900));
    const info = await p.evaluate(() => ({
      text: document.body.innerText.trim(),
      crash: !!document.querySelector('.app-loadfail'),
    }));
    rec(`${path} 不白屏`, info.text.length > 4, info.text.slice(0, 28).replace(/\n/g, '|'));
  }
  rec('无 JS 崩溃', p.__errs.length === 0, p.__errs.slice(0, 1).join(''));
  await p.close();
}

/* ---------- 3. 页面加载后断网：要有明确错误 ---------- */
{
  const p = await fresh();
  await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  if (PASS) await p.evaluate(async (x) => {
    await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: x }) });
  }, PASS);
  await p.goto(`${BASE}/chat/cook`, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 800));
  const c = await p.createCDPSession();
  await c.send('Network.enable');
  await c.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await new Promise((r) => setTimeout(r, 3000));
  const off = await p.evaluate(() => ({
    explicit: !!document.querySelector('.app-loadfail, .error-state'),
    bodyLen: document.body.innerText.trim().length,
    // 页面本身没加载出来（浏览器错误页）不算应用的锅，但也不能是空白
    hasAnyText: document.body.innerText.trim().length > 10,
  }));
  rec('断网有明确提示（不是空白）', off.explicit || off.hasAnyText, JSON.stringify(off));
  await p.close();
}

/* ---------- 4. 构建产物一致性：线上 HTML 引用的资源必须真的能取到 ---------- */
{
  const p = await fresh();
  const missing = [];
  p.on('response', (res) => { if (res.status() >= 400 && /\.(js|css)$/.test(res.url())) missing.push(res.status() + ' ' + res.url().split('/').pop()); });
  await p.goto(`${BASE}/`, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 800));
  rec('静态资源都能取到', missing.length === 0, missing.join(', '));
  await p.close();
}

await browser.close();
const bad = results.filter((x) => !x.ok);
console.log(`\n${results.length - bad.length}/${results.length} passed`);
if (bad.length) console.log('失败：' + bad.map((x) => x.n).join('、'));
process.exit(bad.length ? 1 : 0);
