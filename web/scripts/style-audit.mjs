/**
 * 样式体检：暗色适配 + 对比度 + 硬编码颜色 + 布局溢出。
 * 用法: BASE=http://127.0.0.1:4300 node scripts/style-audit.mjs
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:8898';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
const PASS_FILE = process.env.HUB_PASSWORD_FILE || '/root/assistant-hub/.hub-password';
const readPass = () => { try { return fs.readFileSync(PASS_FILE, 'utf8').trim(); } catch { return ''; } };

const PAGES = [
  ['列表', '/'],
  ['私聊', '/chat/cook'],
  ['创建', '/create'],
  ['编辑', '/edit/cook'],
  ['设置', '/settings'],
  ['能力', '/capabilities'],
  ['分享', '/a/cook'],
  ['画廊', '/dev'],
];

const luminance = (rgb) => {
  const m = rgb.match(/\d+/g);
  if (!m) return null;
  const [r, g, b] = m.slice(0, 3).map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const la = luminance(a); const lb = luminance(b);
  if (la == null || lb == null) return null;
  const [x, y] = la > lb ? [la, lb] : [lb, la];
  return (x + 0.05) / (y + 0.05);
};

const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'] });
const results = [];

for (const theme of ['light', 'dark']) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const pw = readPass();
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  if (pw) await page.evaluate(async (p) => {
    await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p }) });
  }, pw);

  for (const [name, path] of PAGES) {
    await page.goto(`${BASE}${path}${path.includes('?') ? '&' : '?'}theme=${theme}`, { waitUntil: 'networkidle2' }).catch(() => {});
    await new Promise((r) => setTimeout(r, 700));

    const info = await page.evaluate((th) => {
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const hardcoded = [];
      const lowContrast = [];
      const seen = new Set();
      const isDark = th === 'dark';

      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width < 24 || r.height < 12) continue;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || cs.display === 'none' || cs.opacity === '0') continue;
        const key = el.className && typeof el.className === 'string' ? el.className : el.tagName;
        if (seen.has(key)) continue;

        const bg = cs.backgroundColor;
        const color = cs.color;
        // 暗色主题下出现纯白/近白背景 = 硬编码没跟主题
        if (isDark && /^rgb\(2[45][0-9], 2[45][0-9], 2[45][0-9]\)$/.test(bg) && r.height > 30) {
          hardcoded.push({ sel: key.slice(0, 40), bg });
          seen.add(key);
        }
        // 亮色主题下出现纯黑背景 = 同样可疑
        if (!isDark && /^rgb\(([0-9]|1[0-9]|2[0-9]), ?([0-9]|1[0-9]|2[0-9]), ?([0-9]|1[0-9]|2[0-9])\)$/.test(bg) && r.height > 30) {
          hardcoded.push({ sel: key.slice(0, 40), bg });
          seen.add(key);
        }
        // 对比度：只查有直接文字的元素
        const hasText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 2);
        // 半透明背景不能直接当对比底色算（会把 rgba(37,99,235,.1) 当成纯蓝，得出蓝字配蓝底的假结论）
        const alphaMatch = cs.backgroundColor.match(/rgba?\([^)]*,\s*([\d.]+)\)$/);
        const bgAlpha = alphaMatch ? Number(alphaMatch[1]) : 1;
        if (hasText && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && bgAlpha > 0.9) {
          const c = (function (fg, bgc) {
            const f = (s) => { const m = s.match(/\d+/g); if (!m) return null; const [r2, g2, b2] = m.slice(0, 3).map((v) => { const x = Number(v) / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r2 + 0.7152 * g2 + 0.0722 * b2; };
            const la = f(fg), lb = f(bgc);
            if (la == null || lb == null) return null;
            const [x, y] = la > lb ? [la, lb] : [lb, la];
            return (x + 0.05) / (y + 0.05);
          })(color, bg);
          if (c != null && c < 3.0) {
            const k2 = key + '|' + color;
            if (!seen.has(k2)) { lowContrast.push({ sel: key.slice(0, 34), color, bg, ratio: Math.round(c * 10) / 10 }); seen.add(k2); }
          }
        }
      }
      return {
        bodyBg,
        overflowX: document.documentElement.scrollWidth > window.innerWidth + 2,
        hardcoded: hardcoded.slice(0, 6),
        lowContrast: lowContrast.slice(0, 6),
      };
    }, theme);

    results.push({ theme, name, ...info });
  }
  await page.close();
}
await browser.close();

let bad = 0;
for (const r of results) {
  const issues = [];
  if (r.overflowX) issues.push('横向溢出');
  if (r.hardcoded.length) issues.push(`硬编码背景 ${r.hardcoded.map((h) => h.sel).join(', ')}`);
  if (r.lowContrast.length) issues.push(`低对比度 ${r.lowContrast.map((h) => `${h.sel}(${h.ratio})`).join(', ')}`);
  if (issues.length) { bad += 1; console.log(`FAIL [${r.theme}] ${r.name}: ${issues.join(' | ')}`); }
  else console.log(`PASS [${r.theme}] ${r.name}  bodyBg=${r.bodyBg}`);
}
console.log(`\n${results.length - bad}/${results.length} 页面干净`);
process.exit(bad ? 1 : 0);
