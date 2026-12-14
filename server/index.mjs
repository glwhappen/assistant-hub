/**
 * assistant-hub BFF
 *
 * 为什么需要它: pi-web 的 Basic Auth 等于「整台机器的执行权限」。浏览器一旦直连，
 * 每个打开页面的人都拿到了它。所以凭据只存在服务端，浏览器只跟这一层说话。
 *
 * 这一层负责三件事:
 *   1. 把助手 (assistant) 映射到 pi 的一条会话 (session)，映射落盘到 data/state.json
 *   2. 转发聊天，并把 pi 的 SSE 事件裁剪成前端要的形状
 *   3. 提供助手列表 / 历史 / 能力探测
 *
 * 环境变量:
 *   PI_WEB_URL        默认 http://172.17.0.1:30141
 *   PI_WEB_USER       默认 pi
 *   PI_WEB_PASS       必填（或读 PI_WEB_PASS_FILE）
 *   PORT              默认 4300
 *   SITE_DIR          默认 ../site
 */
import express from 'express';
import { messageBodies, previewVersion, registerShares } from './shares.mjs';
import fs from 'node:fs';
import { parseDefinition, serializeDefinition } from './assistant-format.mjs';
import { readPublications, publish, unpublish } from './publications.mjs';
import { authRoutes, authGate, currentSession, requireAuth } from './auth.mjs';
import { personalUsage, resetAt, userDay } from './quota.mjs';
import { getUser, getUserByName, listUsers } from './users.mjs';
import { createRoomsRouter, writeState as writeJson } from './rooms.mjs';
import { createSandboxPool, ensureSandboxAgentDir, sandboxTopicSession, sandboxMessages } from './sandbox.mjs';
import path from 'node:path';
import { fork } from 'node:child_process';
import dns from 'node:dns/promises';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PI_URL = (process.env.PI_WEB_URL || 'http://172.17.0.1:30141').replace(/\/$/, '');
const PI_USER = process.env.PI_WEB_USER || 'pi';
const PI_PASS = process.env.PI_WEB_PASS
  || (process.env.PI_WEB_PASS_FILE && fs.readFileSync(process.env.PI_WEB_PASS_FILE, 'utf8').trim())
  || '';
const PORT = Number(process.env.PORT || 4300);
const SITE_DIR = path.resolve(__dirname, process.env.SITE_DIR || '../site');
const STATE_FILE = path.join(__dirname, 'data', 'state.json');
const ASSISTANTS_FILE = path.join(__dirname, 'assistants.json');
const ASSISTANTS_DIR = path.resolve(__dirname, '../assistants');

// sid -> 占位时间戳。带 TTL：pi 偶尔不返回 agent_end，锁不能永久卡死。
const sandboxPool = createSandboxPool({ ttlMs: 10 * 60_000 });
const busySessions = new Map();
const initializingTopics = new Set();
const BUSY_TTL_MS = 5 * 60_000;
const isBusy = (sid) => {
  const t = busySessions.get(sid);
  if (!t) return false;
  if (Date.now() - t > BUSY_TTL_MS) { busySessions.delete(sid); return false; }
  return true;
};
const AUTH = 'Basic ' + Buffer.from(`${PI_USER}:${PI_PASS}`).toString('base64');
const log = (...a) => console.log(new Date().toISOString(), ...a);

/* ---------- 状态 ---------- */
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}
// 助手的 cwd 支持相对路径（相对于 server/ 的父目录，即仓库根），这样仓库克隆到别的机器也能跑。
// 绝对路径仍然原样保留，兼容老配置。
const PROJECT_ROOT = path.resolve(__dirname, '..');
const definitions = () => readJson(ASSISTANTS_FILE, []);
const assistants = () => definitions().map((a) => ({
  ...a,
  cwd: typeof a.cwd === 'string' && a.cwd && !path.isAbsolute(a.cwd)
    ? path.join(PROJECT_ROOT, a.cwd)
    : a.cwd,
}));
function migrateState() {
  const current = readJson(STATE_FILE, null);
  if (!current || !current.sessions || current.assistants) return current || { assistants: {} };
  const backup = `${STATE_FILE}.bak.${Date.now()}`;
  fs.copyFileSync(STATE_FILE, backup);
  const migrated = { assistants: {} };
  for (const [slug, old] of Object.entries(current.sessions)) {
    if (!old?.sessionId) continue;
    const timestamp = Number(old.updatedAt) || Date.now();
    migrated.assistants[slug] = {
      activeTopicId: 't1',
      topics: [{ id: 't1', title: '默认话题', sessionId: old.sessionId, createdAt: timestamp, updatedAt: timestamp, favorite: false }],
    };
  }
  writeJson(STATE_FILE, migrated);
  log('migrated state.json to topic model', backup);
  return migrated;
}
const state = () => migrateState() || { assistants: {} };
function topicsFor(slug) { return state().assistants?.[slug]?.topics || []; }
function activeTopic(slug) {
  const data = state().assistants?.[slug];
  return data?.topics?.find((topic) => topic.id === data.activeTopicId) || data?.topics?.[0] || null;
}
const ownerOf = topic => topic.ownerId ?? 'admin';
function visibleTopics(data, actor) {
  return actor.role === 'admin' ? data.topics : data.topics.filter(topic => ownerOf(topic) === actor.userId);
}
function selectedId(data, actor) {
  return actor.role === 'admin' ? data.activeTopicId : data.userActive?.[actor.userId];
}
function saveTopics(slug, data) {
  const s = state();
  s.assistants[slug] = data;
  writeJson(STATE_FILE, s);
}
function selectTopic(data, actor, id) {
  if (actor.role === 'admin') data.activeTopicId = id;
  else data.userActive = { ...data.userActive, [actor.userId]: id };
}
function newTopic(data, actor, title) {
  const now = Date.now();
  const topic = { id: randomUUID(), ownerId: actor.userId, title, sessionId: null,
    createdAt: now, updatedAt: now, favorite: false };
  data.topics.push(topic);
  selectTopic(data, actor, topic.id);
  return topic;
}
function setTopicSession(slug, id, sessionId, extra = {}) {
  const data = ensureAssistantState(slug);
  const topic = data.topics.find(item => item.id === id);
  if (!topic) throw new Error('no such topic');
  Object.assign(topic, extra, { sessionId, updatedAt: Date.now() });
  saveTopics(slug, data);
}

function ensureAssistantState(slug) {
  const data = state().assistants?.[slug];
  if (data) return data;
  saveTopics(slug, { topics: [], activeTopicId: null });
  return state().assistants[slug];
}

/* ---------- pi-web 客户端 ---------- */
async function pi(pathname, init = {}) {
  const res = await fetch(`${PI_URL}${pathname}`, {
    ...init,
    headers: { Authorization: AUTH, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text; }
  if (!res.ok) {
    const err = new Error(`pi-web ${res.status}: ${typeof body === 'string' ? body.slice(0, 200) : JSON.stringify(body).slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

/** 确保这个助手有一条会话；没有就建一条（不执行任何 prompt，不烧钱） */
async function ensureSession(a, topic) {
  const existing = topic.sessionId;
  if (existing) return existing;
  const d = await pi('/api/agent/new', {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({
      cwd: a.cwd,
      type: 'ensure_session',
      ...(Array.isArray(a.tools) && a.tools.length ? { toolNames: a.tools } : {}),
      // 不传 model 会用 pi-web 的全局默认（可能是一个根本不通的模型）。
      // 助手配置里写了什么就用什么。
      ...(a.provider && a.model ? { provider: a.provider, modelId: a.model } : {}),
    }),
  });
  const sid = d.sessionId;
  setTopicSession(a.slug, topic.id, sid, { cwd: a.cwd });
  log('created session', a.slug, sid);
  return sid;
}


/* ---------- SSRF 防护：MCP 探测不许打内网 ---------- */
const isPrivateV4 = (ip) => {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return true;
  const [a, b] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 169 && b === 254)          // link-local / 云元数据
    || (a === 172 && b >= 16 && b <= 31) // 私网
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127); // CGNAT
};
const isPrivateV6 = (ip) => {
  const canonical = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  if (canonical.startsWith('::ffff:')) {
    const [high, low] = canonical.slice(7).split(':').map(word => parseInt(word, 16));
    return isPrivateV4([high >>> 8, high & 255, low >>> 8, low & 255].join('.'));
  }
  return canonical === '::1' || canonical === '::' || /^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(canonical);
};
async function assertPublicUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('地址格式不对'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('只允许 http/https');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) {
    if (net.isIPv4(host) ? isPrivateV4(host) : isPrivateV6(host)) throw new Error(`不允许访问内网地址（${host}）`);
    return;
  }
  let addrs = [];
  try { addrs = await dns.lookup(host, { all: true }); } catch { throw new Error(`域名解析失败：${host}`); }
  for (const a of addrs) {
    const bad = a.family === 4 ? isPrivateV4(a.address) : isPrivateV6(a.address);
    if (bad) throw new Error(`域名 ${host} 解析到内网地址（${a.address}），已拒绝`);
  }
}


/* ---------- 用量与成本 ---------- */
const USAGE_FILE = path.join(__dirname, 'data', 'usage.json');
function loadUsage() {
  try {
    return JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return { byAssistant: {}, byDay: {}, byAssistantDay: {}, total: { input: 0, output: 0, cost: 0, calls: 0 } };
  }
}
const pendingUsers = new Set();
function addUsage(slug, userId, usage, model) {
  if (!usage) return;
  const u = loadUsage();
  const inp = Number(usage.input || 0);
  const out = Number(usage.output || 0);
  const cost = Number(usage.cost?.total ?? usage.cost ?? 0);
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  u.total.input += inp; u.total.output += out; u.total.cost += cost; u.total.calls += 1;
  const a = u.byAssistant[slug] || { input: 0, output: 0, cost: 0, calls: 0, model };
  a.input += inp; a.output += out; a.cost += cost; a.calls += 1; a.model = model || a.model;
  u.byAssistant[slug] = a;
  u.byAssistantDay ??= {};
  const days = u.byAssistantDay[slug] ??= {};
  for (const ledger of [u.byDay, days]) {
    const entry = ledger[day] ??= { input: 0, output: 0, cost: 0, calls: 0 };
    entry.input += inp;
    entry.output += out;
    entry.cost += cost;
    entry.calls += 1;
  }
  u.byUser ??= {};
  u.byUserDay ??= {};
  const user = u.byUser[userId] ??= { cost: 0, calls: 0, input: 0, output: 0 };
  user.input += inp;
  user.output += out;
  user.cost += cost;
  user.calls++;
  const userDays = u.byUserDay[userId] ??= {};
  const entry = userDays[userDay(now)] ??= { cost: 0, calls: 0 };
  entry.cost += cost;
  entry.calls++;
  writeJson(USAGE_FILE, u);
}

function quotaStatus(assistant, usage, today) {
  const days = usage.byAssistantDay?.[assistant.slug] ?? {};
  const month = today.slice(0, 7);
  const monthlyCost = Object.entries(days).reduce((sum, [day, entry]) =>
    day.startsWith(month) ? sum + entry.cost : sum, 0);
  const period = (used, limit = null) => ({
    used, limit, percent: limit === null ? null : limit === 0 ? 100 : 100 * used / limit,
  });
  return {
    slug: assistant.slug,
    daily: period(days[today]?.cost ?? 0, assistant.quota?.dailyCost),
    monthly: period(monthlyCost, assistant.quota?.monthlyCost),
  };
}

function sharedQuotaExceeded(userId, a) {
  const user = getUser(userId);
  if (!user) return { error: 'Unknown user', code: 'forbidden' };
  const ledger = loadUsage();
  const now = new Date();
  const personal = personalUsage(user, ledger, now);
  const assistant = quotaStatus(a, ledger, now.toISOString().slice(0, 10));
  for (const period of ['daily', 'monthly']) {
    const personalSpent = period === 'daily' ? personal.today.cost : personal.month.cost;
    for (const { used, limit, reset, scope } of [
      { scope: 'user', used: personalSpent, limit: personal.quota[period], reset: personal.resetAt[period] },
      { scope: 'assistant', ...assistant[period], reset: resetAt(now, period, true) },
    ]) {
      if (limit !== null && used >= limit) {
        return { error: 'Quota exceeded', code: 'quota_exceeded', period, used, limit, resetAt: reset, scope };
      }
    }
  }
  return null;
}

/* ---------- MCP 探测 ---------- */
/**
 * 真连一个 MCP 服务器，走 initialize → notifications/initialized → tools/list。
 * 响应可能是 JSON，也可能是 SSE（text/event-stream），两种都处理。
 */
async function mcpProbe(url, extraHeaders = {}, timeoutMs = 15000) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    ...extraHeaders,
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const post = async (body) => {
    const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal, redirect: 'manual' });
    if (r.status >= 300 && r.status < 400) throw new Error('目标返回重定向，已拒绝跟随');
    const sid = r.headers.get('mcp-session-id');
    if (sid) headers['Mcp-Session-Id'] = sid;
    if (!r.ok && r.status !== 202) {
      const t = await r.text().catch(() => '');
      throw new Error(`${r.status} ${t.slice(0, 150)}`);
    }
    return r;
  };
  const parse = async (r) => {
    const ct = r.headers.get('content-type') || '';
    let text = await r.text();
    if (ct.includes('text/event-stream')) {
      const datas = text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean);
      text = datas.pop() || '{}';
    }
    try { return JSON.parse(text); } catch { return {}; }
  };
  try {
    const init = await parse(await post({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'assistant-hub', version: '0.1.0' } },
    }));
    if (init.error) throw new Error(init.error.message || 'initialize failed');
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }).catch(() => {});
    const list = await parse(await post({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }));
    if (list.error) throw new Error(list.error.message || 'tools/list failed');
    const tools = (list.result?.tools || []).map((t) => ({ name: t.name, description: t.description || '' }));
    return {
      tools,
      server: init.result?.serverInfo || null,
      protocolVersion: init.result?.protocolVersion || null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- HTTP ---------- */
const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' data: https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Content-Type-Options': 'nosniff',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  next();
});
app.use(express.json({ limit: '1mb' }));
authRoutes(app);
// Users may browse published cards without reaching the administrator API.
app.get('/api/assistants', requireAuth, (req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  if (currentSession(req).role !== 'user') return next();
  const records = readPublications();
  const userId = currentSession(req).userId;
  const cards = assistants().filter(a => a.owner === userId || records.has(a.slug)).map(a => {
    const publishedAt = records.get(a.slug)?.publishedAt ?? null;
    if (a.owner === userId) return { ...a, owned: true, publishedAt };
    const { slug, name, role, tagline, avatarSrc, owner } = a;
    return { slug, name, role, tagline, avatarSrc, owner, publishedAt };
  });
  res.json({ assistants: cards });
});
const chatApi = express.Router();
chatApi.param('slug', (req, res, next, slug) => {
  const actor = currentSession(req);
  if (!actor) return res.status(401).json({ error: 'unauthorized' });
  const assistant = assistants().find(a => a.slug === slug);
  if (!assistant || (actor.role !== 'admin' && assistant.owner !== actor.userId && !readPublications().has(slug))) {
    return res.status(404).json({ error: 'no such assistant' });
  }
  res.set('Cache-Control', 'private, no-store');
  req.actor = actor;
  req.assistant = assistant;
  next();
});
app.use(chatApi);
app.get('/api/usage/mine', requireAuth, (req, res) => {
  const user = getUser(currentSession(req).userId);
  if (!user) return res.sendStatus(403);
  res.set('Cache-Control', 'private, no-store').json(personalUsage(user, loadUsage(), new Date()));
});
app.get('/api/users/lookup', requireAuth, (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const name = req.query.username;
  if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'username required' });
  const user = getUserByName(name.trim());
  if (!user) return res.status(404).json({ error: 'user not found' });
  res.json({ id: user.id, username: user.username });
});
const roomApi = express.Router();
app.use('/api/rooms', requireAuth, (req, res, next) => {
  req.actor = currentSession(req);
  res.set('Cache-Control', 'private, no-store');
  next();
}, roomApi);
const management = express.Router();
app.use('/api/assistants', requireAuth, management);
management.use((req, res, next) => {
  req.actor = currentSession(req);
  res.set('Cache-Control', 'private, no-store');
  next();
});
management.param('slug', (req, res, next, slug) => {
  const a = assistants().find(item => item.slug === slug);
  if (!a || (req.actor.role !== 'admin' && a.owner !== req.actor.userId)) {
    return res.status(404).json({ error: 'not found' });
  }
  req.assistant = a;
  next();
});
function validateUserDefinition(req, res, next) {
  if (req.actor.role === 'admin') return next();
  const body = req.body || {};
  for (const key of ['name', 'tagline', 'role']) {
    const value = body[key];
    if (value === undefined || (key === 'name' && typeof value === 'string' && value.trim())) continue;
    if (!value || typeof value.zh !== 'string' || typeof value.en !== 'string' ||
        (key === 'name' && !value.zh.trim())) return res.status(400).json({ error: 'Invalid ' + key });
  }
  for (const key of ['avatarSrc', 'model', 'persona']) {
    if (body[key] !== undefined && typeof body[key] !== 'string') return res.status(400).json({ error: 'Invalid ' + key });
  }
  if (!proxyProvider) return res.status(503).json({ error: 'Sandbox provider unavailable' });
  next();
}
function userRestrictions(actor) {
  return actor.role === 'admin' ? {} : { sandbox: true, tools: ['read'], provider: proxyProvider };
}
app.use(authGate);
app.get('/api/users', (_req, res) => {
  const ledger = loadUsage();
  const now = new Date();
  res.set('Cache-Control', 'private, no-store').json({ users: listUsers().map(user => ({
    id: user.id, username: user.username, role: user.role, createdAt: user.createdAt,
    ...personalUsage(user, ledger, now),
  })) });
});
registerShares(app, { assistants, topicsFor, readTopicMessages, readJson });

app.get('/api/health', async (_req, res) => {
  // 健康检查只回答“本服务能不能干活”，不能被上游 pi-web 的抖动拖成连接失败
  // （实测 pi-web 偶发一次 17.8s，health 跟着超时 → 蹲控误报整个服务挂了）。
  const t = Date.now();
  try {
    await pi('/api/agent/running', { signal: AbortSignal.timeout(3000) });
    res.json({ ok: true, pi: 'up', piUrl: PI_URL, latencyMs: Date.now() - t, assistants: assistants().length });
  } catch (e) {
    // 超时/连不上：本服务正常，只是上游不可用。仍然 200，用 degraded 字段区分。
    res.json({
      ok: true,
      pi: 'degraded',
      piUrl: PI_URL,
      latencyMs: Date.now() - t,
      piError: String(e && e.message || e).slice(0, 160),
      assistants: assistants().length,
    });
  }
});

app.post('/api/connectors/probe', async (req, res) => {
  const { url, headers } = req.body || {};
  if (!url || !/^https?:\/\//.test(url)) return res.status(400).json({ ok: false, error: '需要一个 http(s) 地址' });
  const t0 = Date.now();
  try {
    await assertPublicUrl(url);
  } catch (e) {
    return res.status(400).json({ ok: false, error: e.message });
  }
  try {
    const r = await mcpProbe(url, headers || {});
    res.json({ ok: true, ms: Date.now() - t0, ...r });
  } catch (e) {
    res.status(200).json({ ok: false, ms: Date.now() - t0, error: String(e.message || e) });
  }
});

/**
 * 助手列表 + 每个会话的最后一条消息（左栏要显示"最后说了什么"，不然像静态假数据）。
 * 30 秒缓存，避免每开一次页面就打 N 次 pi。
 */
let listCache = { at: 0, data: null };
async function assistantsWithPreview() {
  if (listCache.data && Date.now() - listCache.at < 30_000) return listCache.data;
  const list = assistants();
  const st = state();
  const out = await Promise.all(list.map(async (a) => {
    const topic = activeTopic(a.slug);
    const sid = topic?.sessionId;
    const base = {
      slug: a.slug, name: a.name, tagline: a.tagline, avatarSrc: a.avatarSrc,
      model: a.model, role: a.role, toolCount: (a.tools || []).length,
      sandbox: Boolean(a.sandbox),
      hasSession: Boolean(sid),
      owner: a.owner, cwd: a.cwd, tools: a.tools, provider: a.provider,
    };
    if (!sid) return base;
    try {
      const raw = (await readTopicMessages(a, topic, AbortSignal.timeout(2000))).filter((m) => m.role === 'user' || m.role === 'assistant');
      const textOf = (m) => (Array.isArray(m.content)
        ? m.content.filter((c) => c.type === 'text').map((c) => c.text).join('')
        : String(m.content ?? ''));
      // 最后一条可能是纯 toolCall（没有正文），从后往前找第一条真有文字的
      let last = null;
      let lastText = '';
      for (let i = raw.length - 1; i >= 0; i -= 1) {
        const t = textOf(raw[i]).replace(/\s+/g, ' ').trim();
        if (t) { last = raw[i]; lastText = t; break; }
      }
      return {
        ...base,
        sessionId: sid,
        lastMessage: lastText.slice(0, 80),
        lastAt: last?.timestamp || topic.updatedAt,
        messageCount: raw.length,
      };
    } catch {
      return { ...base, sessionId: sid, previewUnavailable: true };
    }
  }));
  listCache = { at: Date.now(), data: out };
  return out;
}

app.get('/api/usage', (_req, res) => {
  const u = loadUsage();
  const today = new Date().toISOString().slice(0, 10);
  const usernames = new Map(listUsers().map(user => [user.id, user.username]));
  res.json({
    total: u.total,
    today: u.byDay[today] || { input: 0, output: 0, cost: 0, calls: 0 },
    byAssistant: u.byAssistant,
    byUser: Object.entries(u.byUser ?? {}).map(([id, totals]) => ({
      id, username: usernames.get(id) ?? id, cost: totals.cost, calls: totals.calls,
    })),
    days: Object.entries(u.byDay).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 7)
      .map(([d, v]) => ({ day: d, ...v })),
  });
});

app.get('/api/usage/quota', (_req, res) => {
  const usage = loadUsage();
  const today = new Date().toISOString().slice(0, 10);
  res.json({ assistants: assistants().map(a => quotaStatus(a, usage, today)) });
});

app.get('/api/assistants', async (_req, res, next) => {
  try {
    const list = await assistantsWithPreview();
    const records = readPublications();
    res.json({ assistants: list.map(a => ({ ...a, publishedAt: records.get(a.slug)?.publishedAt ?? null })) });
  } catch (error) { next(error); }
});

management.post('/:slug/publish', (req, res) => {
  const { slug } = req.params;
  res.json({ ok: true, publishedAt: publish(slug, currentSession(req).userId) });
});

management.delete('/:slug/publish', (req, res) => {
  const { slug } = req.params;
  unpublish(slug);
  res.json({ ok: true });
});

app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q.length < 2) return res.json([]);
  const st = state();
  const results = [];
  const textOf = (message) => (Array.isArray(message.content)
    ? message.content.filter((part) => part.type === 'text').map((part) => part.text).join('')
    : String(message.content ?? message.text ?? ''));
  for (const assistant of assistants()) {
    const topic = activeTopic(assistant.slug);
    if (!topic?.sessionId) continue;
    try {
      const messages = await readTopicMessages(assistant, topic);
      messages.forEach((message, index) => {
        if (message.role !== 'user' && message.role !== 'assistant') return;
        const fullText = textOf(message).replace(/\s+/g, ' ').trim();
        const matchAt = fullText.toLowerCase().indexOf(q);
        if (matchAt < 0) return;
        const start = Math.max(0, matchAt - 70);
        const end = Math.min(fullText.length, matchAt + q.length + 90);
        results.push({
          slug: assistant.slug,
          assistantName: assistant.name?.zh || assistant.slug,
          role: message.role,
          text: (start > 0 ? '…' : '') + fullText.slice(start, end) + (end < fullText.length ? '…' : ''),
          index,
        });
      });
    } catch { /* a single unavailable session should not break search */ }
    if (results.length >= 30) break;
  }
  res.json(results.slice(0, 30));
});

/**
 * 新建助手：写 assistants.json + 建目录 + 落 AGENTS.md（人设）。
 * 这是「自举」的第一块砖：以后 assistant.create 也会走同一个函数。
 */
management.post('/', validateUserDefinition, async (req, res) => {
  const b = req.body || {};
  const slug = String(b.slug || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,31}$/.test(slug)) {
    return res.status(400).json({ error: 'slug 只能是小写字母/数字/连字符，2-32 位' });
  }
  const list = definitions();
  if (list.some((a) => a.slug === slug)) return res.status(409).json({ error: '这个 slug 已经存在' });

  if (req.actor.role !== 'admin' && (slug in Object.prototype || fs.lstatSync(path.join(ASSISTANTS_DIR, slug), { throwIfNoEntry: false }))) {
    return res.status(409).json({ error: 'slug unavailable' });
  }
  const name = b.name?.zh || b.name || slug;
  const agent = {
    owner: currentSession(req).userId,
    slug,
    name: typeof b.name === 'object' ? b.name : { zh: name, en: name },
    role: b.role || { zh: '', en: '' },
    tagline: b.tagline || { zh: '', en: '' },
    avatarSrc: b.avatarSrc || '',
    model: b.model || 'deepseek-flash',
    cwd: path.join(ASSISTANTS_DIR, slug),
    tools: Array.isArray(b.tools) ? b.tools : ['read'],
    ...userRestrictions(req.actor),
  };
  try {
    fs.mkdirSync(agent.cwd, { recursive: true });
    const persona = String(b.persona || '').trim() || `# 你是谁\n\n你是「${name}」。\n`;
    fs.writeFileSync(path.join(agent.cwd, 'AGENTS.md'), persona.endsWith('\n') ? persona : persona + '\n');
    list.push(agent);
    writeJson(ASSISTANTS_FILE, list);
    log('assistant created', slug);
    listCache = { at: 0, data: null };
    res.json({ ok: true, assistant: agent });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/** 编辑助手：改配置 + 重写 AGENTS.md */
management.put('/:slug', validateUserDefinition, (req, res) => {
  const list = definitions();
  const idx = list.findIndex((a) => a.slug === req.params.slug);
  if (idx < 0) return res.status(404).json({ error: '没有这个助手' });
  const a = { ...req.assistant };
  const b = req.body || {};
  if (b.name) a.name = typeof b.name === 'object' ? b.name : { zh: b.name, en: b.name };
  if (b.tagline) a.tagline = b.tagline;
  if (b.role) a.role = b.role;
  if (b.model) a.model = b.model;
  if (b.avatarSrc !== undefined) a.avatarSrc = b.avatarSrc;
  if (Array.isArray(b.tools)) a.tools = b.tools;
  Object.assign(a, userRestrictions(req.actor));
  try {
    if (typeof b.persona === 'string' && b.persona.trim()) {
      fs.mkdirSync(a.cwd, { recursive: true });
      fs.writeFileSync(path.join(a.cwd, 'AGENTS.md'), b.persona.trim() + '\n');
    }
    list[idx] = { ...a, cwd: list[idx].cwd };
    writeJson(ASSISTANTS_FILE, list);
    // 人设改了，旧会话还带着旧系统提示，删掉映射让它下次重建
    if (req.actor.role === 'admin' && typeof b.persona === 'string' && b.persona.trim()) {
      const st = state();
      if (st.assistants) { delete st.assistants[a.slug]; writeJson(STATE_FILE, st); }
    }
    log('assistant updated', a.slug);
    listCache = { at: 0, data: null };
    res.json({ ok: true, assistant: a });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/** 删除助手（同时移除它的目录？不 —— 目录里可能有人放的东西，只解绑） */
management.delete('/:slug', (req, res) => {
  const list = definitions();
  const idx = list.findIndex((a) => a.slug === req.params.slug);
  if (idx < 0) return res.status(404).json({ error: 'not found' });
  const [removed] = list.splice(idx, 1);
  if (req.actor.role !== 'admin') {
    fs.rmSync(path.join(ASSISTANTS_DIR, removed.slug), { recursive: true, force: true });
    fs.rmSync(path.join(ASSISTANTS_DIR, `.${removed.slug}-agent`), { recursive: true, force: true });
  }
  unpublish(removed.slug);
  listCache = { at: 0, data: null };
  writeJson(ASSISTANTS_FILE, list);
  const st = state();
  if (st.assistants) { delete st.assistants[removed.slug]; writeJson(STATE_FILE, st); }
  res.json({ ok: true });
});

/* ---------- 分享 / 导出 / 克隆 ---------- */

/** 公开分享信息：只给名字/头像/介绍/人设摘要，不给 cwd、工具明细、会话 */
app.get('/api/share/:slug', (req, res) => {
  const a = assistants().find((x) => x.slug === req.params.slug);
  if (!a || (a.owner && a.owner !== 'admin' && currentSession(req)?.role !== 'admin' && !readPublications().has(a.slug))) {
    return res.status(404).json({ error: '没有这个助手' });
  }
  const personaPath = path.join(a.cwd, 'AGENTS.md');
  const persona = fs.existsSync(personaPath) ? fs.readFileSync(personaPath, 'utf8') : '';
  res.json({
    slug: a.slug,
    name: a.name,
    role: a.role,
    tagline: a.tagline,
    avatarSrc: a.avatarSrc,
    model: a.model,
    toolCount: (a.tools || []).length,
    personaPreview: persona.split('\n').filter(Boolean).slice(0, 6).join('\n'),
  });
});

/** 导出成可分享的一份文件 */
management.get('/:slug/export', (req, res) => {
  const a = req.assistant;
  res.type('text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${a.slug}.assistant.md"`);
  const persona = fs.readFileSync(path.join(a.cwd, 'AGENTS.md'), 'utf8');
  res.send(serializeDefinition({ ...a, persona }));
});

function prepareImport(definition, list) {
  const { front, persona, formatVersion, errors } = parseDefinition(definition);
  const preview = {
    ok: false, formatVersion, name: null, slug: null, slugConflict: false, model: null,
    tools: { granted: [], rejected: [] }, needsAuth: [], personaChars: [...persona].length, errors,
  };
  if (errors.length) return { preview };

  const base = (front.slug || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'assistant';
  if (base.length > 240) {
    errors.push('slug 过长');
    return { preview };
  }
  let slug = base;
  for (let i = 2; list.some(a => a.slug === slug) || fs.lstatSync(path.join(ASSISTANTS_DIR, slug), { throwIfNoEntry: false }); i++) {
    slug = `${base}-${i}`;
  }
  for (const tool of new Set(front.tools ?? ['read'])) {
    if (tool === 'bash' || tool === 'mcp') preview.needsAuth.push(tool);
    if (tool === 'read' || tool === 'write') preview.tools.granted.push(tool);
    else preview.tools.rejected.push(tool);
  }
  if (front.mcp?.length && !preview.needsAuth.includes('mcp')) preview.needsAuth.push('mcp');
  // ensureSession omits an empty toolNames array, which would enable runtime defaults.
  if (!preview.tools.granted.length) errors.push('至少需要一个可直接授权的工具（read 或 write）');
  Object.assign(preview, {
    ok: !errors.length, name: front.name || { zh: slug, en: slug }, slug,
    slugConflict: slug !== base, model: front.model || 'deepseek-flash',
  });
  return { preview, persona, front, base };
}

app.post('/api/assistants/import/preview', (req, res) => {
  const { preview } = prepareImport(req.body?.definition, assistants());
  res.status(preview.ok ? 200 : 400).json(preview);
});

management.post('/clone', (req, res) => {
  const list = definitions();
  let definition = req.body?.definition;
  if (req.actor.role !== 'admin') {
    if (!proxyProvider) return res.status(503).json({ error: 'Sandbox provider unavailable' });
    const slug = req.body?.sourceSlug;
    const source = assistants().find(a => a.slug === slug);
    if (!source || !readPublications().has(slug)) return res.status(404).json({ error: 'not found' });
    const persona = fs.readFileSync(path.join(source.cwd, 'AGENTS.md'), 'utf8');
    definition = serializeDefinition({ ...source, tools: ['read'], persona });
  }
  const { preview, persona, front, base } = prepareImport(definition, list);
  if (!preview.ok) return res.status(400).json({ ...preview, error: preview.errors.join('；') });
  const { slug, name, model, tools } = preview;
  const agent = {
    owner: currentSession(req).userId,
    slug, name, model,
    role: front.role || { zh: '', en: '' },
    tagline: front.tagline || { zh: '', en: '' },
    avatarSrc: front.avatar || '',
    cwd: path.join(ASSISTANTS_DIR, slug),
    tools: tools.granted,
    ...userRestrictions(req.actor),
    clonedFrom: base,
  };
  let created = false;
  try {
    fs.mkdirSync(ASSISTANTS_DIR, { recursive: true });
    fs.mkdirSync(agent.cwd);
    created = true;
    fs.writeFileSync(path.join(agent.cwd, 'AGENTS.md'), persona || `# 你是谁\n\n你是「${slug}」。\n`);
    list.push(agent);
    writeJson(ASSISTANTS_FILE, list);
  } catch (e) {
    if (created) fs.rmSync(agent.cwd, { recursive: true });
    return res.status(500).json({ error: e.message });
  }
  log('assistant cloned', base, '->', slug);
  listCache = { at: 0, data: null };
  res.json({ ok: true, assistant: agent, tools, needsAuth: preview.needsAuth });
});

/* ---------- 话题 ---------- */
chatApi.get('/api/assistants/:slug/topics', (req, res) => {
  const data = ensureAssistantState(req.assistant.slug);
  const topics = [...visibleTopics(data, req.actor)].sort((x, y) => y.updatedAt - x.updatedAt)
    .map(topic => ({ ...topic, ownerId: ownerOf(topic), active: topic.id === selectedId(data, req.actor) }));
  res.json({ topics });
});

chatApi.post('/api/assistants/:slug/topics', (req, res) => {
  const data = ensureAssistantState(req.assistant.slug);
  const topic = newTopic(data, req.actor, String(req.body?.title || '新话题').trim().slice(0, 80) || '新话题');
  saveTopics(req.assistant.slug, data);
  res.status(201).json({ topic: { ...topic, active: true } });
});

chatApi.param('tid', (req, res, next, tid) => {
  const data = ensureAssistantState(req.assistant.slug);
  req.topic = visibleTopics(data, req.actor).find(t => t.id === tid);
  if (!req.topic) return res.status(404).json({ error: 'no such topic' });
  req.topicData = data;
  next();
});
chatApi.patch('/api/assistants/:slug/topics/:tid', (req, res) => {
  const { topic, topicData } = req;
  if (req.body?.title !== undefined) topic.title = String(req.body.title).trim().slice(0, 80) || topic.title;
  if (req.body?.favorite !== undefined) topic.favorite = Boolean(req.body.favorite);
  topic.updatedAt = Date.now();
  saveTopics(req.assistant.slug, topicData);
  res.json({ topic: { ...topic, active: topic.id === selectedId(topicData, req.actor) } });
});

chatApi.delete('/api/assistants/:slug/topics/:tid', (req, res) => {
  const data = req.topicData;
  data.topics = data.topics.filter(t => t.id !== req.topic.id);
  const nextFor = owner => data.topics.filter(t => ownerOf(t) === owner).sort((a,b) => b.updatedAt - a.updatedAt)[0]?.id ?? null;
  if (data.activeTopicId === req.topic.id) data.activeTopicId = nextFor('admin');
  if (data.userActive?.[ownerOf(req.topic)] === req.topic.id) data.userActive[ownerOf(req.topic)] = nextFor(ownerOf(req.topic));
  saveTopics(req.assistant.slug, data);
  res.json({ ok: true, activeTopicId: selectedId(data, req.actor) ?? null });
});

chatApi.put('/api/assistants/:slug/topics/:tid/activate', (req, res) => {
  selectTopic(req.topicData, req.actor, req.topic.id);
  saveTopics(req.assistant.slug, req.topicData);
  res.json({ ok: true, activeTopicId: req.topic.id });
});

async function readTopicMessages(a, topic, signal) {
  if (a.sandbox || ownerOf(topic) !== 'admin') return sandboxMessages(sandboxTopicSession(a.slug, topic.id, ownerOf(topic)));
  const d = await pi(`/api/sessions/${topic.sessionId}`, { signal });
  return d?.context?.messages || d?.session?.messages || d?.messages || [];
}

chatApi.get('/api/assistants/:slug/topics/:tid/export.md', async (req, res) => {
  const { assistant, topic } = req;
  try {
    const messages = topic.sessionId ? messageBodies(await readTopicMessages(assistant, topic)) : [];
    const timestamp = new Date().toISOString();
    const name = assistant.name.zh || assistant.name.en;
    const sections = [`# ${topic.title}`, `> 助手：${name}　｜　导出时间：${timestamp}`, '---'];
    for (const { role, text } of messages) {
      sections.push(role === 'user' ? '**用户**' : '**助手**', text);
    }
    res.attachment(`${assistant.slug}-${timestamp.slice(0, 10)}.md`)
      .set('Cache-Control', 'no-store')
      .type('text/markdown').send(sections.join('\n\n') + '\n');
  } catch (err) {
    res.status(err.status || 500).json({ error: 'Could not export topic' });
  }
});

/** 历史：直接把 pi 的会话读回来，裁成 {role,text} 列表 */
chatApi.get(['/api/assistants/:slug/history', '/api/assistants/:slug/topics/:tid/messages'], async (req, res) => {
  const a = req.assistant;
  const data = ensureAssistantState(a.slug);
  const topic = req.topic ?? visibleTopics(data, req.actor).find(t => t.id === selectedId(data, req.actor));
  const sid = topic?.sessionId || null;
  if (!sid) return res.json({ sessionId: null, messages: [] });
  try {
    const raw = await readTopicMessages(a, topic);
    const messages = messageBodies(raw);
    res.json({ sessionId: sid, topicId: topic.id, messages, version: previewVersion(messages) });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

/**
 * 聊天：POST { message }  ->  text/event-stream
 * 事件: {type:'start'|'delta'|'done'|'error', ...}
 * 先挂上 pi 的 SSE 再发 prompt，避免漏掉开头。
 */
chatApi.post(['/api/assistants/:slug/chat', '/api/assistants/:slug/send', '/api/assistants/:slug/topics/:tid/send'], async (req, res) => {
  const shared = req.actor.role !== 'admin';
  const a = shared ? { ...req.assistant, sandbox: true, tools: ['read'] } : req.assistant;
  const data = ensureAssistantState(a.slug);
  const requested = req.params.tid ?? req.body?.topicId;
  const topicId = requested ?? selectedId(data, req.actor);
  let topic = visibleTopics(data, req.actor).find(t => t.id === topicId);
  if (requested != null && !topic) return res.status(404).json({ error: 'no such topic' });
  if (topic && ownerOf(topic) !== req.actor.userId) return res.status(409).json({ error: 'Select your own topic to send' });
  const message = String(req.body?.message || '').slice(0, 8000);
  if (!message.trim()) return res.status(400).json({ error: 'empty message' });

  const userId = shared ? req.actor.userId : 'admin';
  if (shared) {
    const quota = sharedQuotaExceeded(userId, a);
    if (quota) return res.status(quota.code === 'forbidden' ? 403 : 429).json(quota);
    if (pendingUsers.has(userId)) return res.status(409).json({ error: 'A message is already running' });
  }

  if (!topic) {
    topic = newTopic(data, req.actor, '默认话题');
    saveTopics(a.slug, data);
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const send = (obj) => !res.destroyed && res.write(`data: ${JSON.stringify(obj)}\n\n`);

  // 沙箱模式：走独立 bwrap 进程，不碰 pi-web
  if (a.sandbox) {
    if (shared) pendingUsers.add(userId);
    const finish = () => { if (shared) pendingUsers.delete(userId); res.end(); };
    try { handleSandboxChat(a, topic, shared, message, res, send, finish); }
    catch (e) { send({ type: 'error', error: e.message }); finish(); }
    return;
  }

  if (initializingTopics.has(topic.id)) {
    send({ type: 'error', error: '上一条还在回复，等它说完再发吧' });
    return res.end();
  }
  if (!topic.sessionId) initializingTopics.add(topic.id);
  let sid;
  try {
    sid = await ensureSession(a, topic);
  } catch (e) {
    send({ type: 'error', error: `创建会话失败: ${e.message}` });
    return res.end();
  } finally {
    initializingTopics.delete(topic.id);
  }

  // 同一会话同时只能有一条请求：两个 SSE 订阅者会互相串事件，pi 自己也会拒并发。
  if (isBusy(sid)) {
    log(`REJECT busy sid=${sid} held for ${Math.round((Date.now() - busySessions.get(sid)) / 1000)}s`);
    send({ type: 'error', error: '上一条还在回复，等它说完再发吧' });
    return res.end();
  }
  busySessions.set(sid, Date.now());
  log(`LOCK   sid=${sid}`);

  send({ type: 'start', sessionId: sid });

  // 挂 pi 的事件流
  let upstream;
  let finished = false;
  /**
   * 客户端跑了就把 pi 停下来，否则关掉页面它还在烧 token。
   * 注意：站在 NPM 后面时 `req.on('close')` 不一定触发（代理保持上游连接），
   * 所以要同时听 res 的 close/error，并用心跳写失败来兜底。
   */
  const abort = (why = 'client gone') => {
    try { upstream?.abort(); } catch {}
    // 无条件释放：不管是不是已经 finished，锁都必须还回去。
    // 之前写成 if (finished) return 在前面，导致 agent_end 分支自己把释放跳过了 —— 会话永久锁死。
    try { busySessions.delete(sid); } catch {}
    if (finished) return;
    finished = true;
    log(`UNLOCK sid=${sid} (${why})`);
    log(`chat stream closed (${why}), aborting pi session ${sid}`);
    pi(`/api/agent/${sid}`, { method: 'POST', body: JSON.stringify({ type: 'abort' }) })
      .catch(() => { /* 会话可能已结束 */ });
  };
  req.on('aborted', () => abort('req aborted'));
  res.on('close', () => abort('res close'));
  res.on('error', () => abort('res error'));

  // 心跳：写失败说明对端没了，立刻收敛
  const hb = setInterval(() => {
    if (finished) { clearInterval(hb); return; }
    try {
      if (res.writableEnded || res.destroyed) { clearInterval(hb); abort('socket gone'); return; }
      res.write(': ping\n\n');
    } catch { clearInterval(hb); abort('write failed'); }
  }, 5000);
  const stopHb = () => clearInterval(hb);
  res.on('finish', stopHb);
  try {
    upstream = new AbortController();
    const ev = await fetch(`${PI_URL}/api/agent/${sid}/events`, {
      headers: { Authorization: AUTH, Accept: 'text/event-stream' },
      signal: upstream.signal,
    });
    if (!ev.ok) throw new Error(`events ${ev.status}`);

    let buf = '';
    const reader = ev.body.getReader();
    const dec = new TextDecoder();

    // 一边读流一边把 prompt 发出去
    // 抢发/停止后立即发送时，上游可能还在收尾上一条，会返回 prompt_rejected。
    // 这种情况改用 followUp 排队，而不是把 500 抛给用户。
    const postPrompt = (extra) => pi(`/api/agent/${sid}`, {
      method: 'POST',
      body: JSON.stringify(extra ? { type: 'prompt', message, ...extra } : { type: 'prompt', message }),
    });
    const promptPromise = postPrompt().catch(async (e) => {
      if (/already processing/i.test(e.message)) {
        try {
          await postPrompt({ streamingBehavior: 'followUp' });
          return;
        } catch (e2) {
          send({ type: 'error', error: `发送失败: ${e2.message}` });
          return;
        }
      }
      send({ type: 'error', error: `发送失败: ${e.message}` });
    });

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        let d; try { d = JSON.parse(line.slice(5).trim()); } catch { continue; }
        const ae = d.assistantMessageEvent;
        const clip = (v, n = 4000) => {
          const s = typeof v === 'string' ? v : JSON.stringify(v ?? null);
          return s && s.length > n ? s.slice(0, n) + '…' : s;
        };
        if (d.type === 'message_update' && ae) {
          if (ae.type === 'text_delta' && ae.delta) send({ type: 'delta', text: ae.delta });
          else if (ae.type === 'thinking_start') send({ type: 'thinking_start' });
          else if (ae.type === 'thinking_delta' && ae.delta) send({ type: 'thinking_delta', text: ae.delta });
          else if (ae.type === 'thinking_end') send({ type: 'thinking_end' });
          else if (ae.type === 'toolcall_start') send({ type: 'tool_start', id: ae.id, name: ae.toolName });
          else if (ae.type === 'toolcall_delta' && ae.delta) send({ type: 'tool_args', delta: ae.delta });
          else if (ae.type === 'toolcall_end') send({ type: 'tool_call', toolCall: clip(ae.toolCall, 1200) });
        } else if (d.type === 'tool_execution_start') {
          send({ type: 'tool_exec', id: d.toolCallId, name: d.toolName, args: clip(d.args, 800) });
        } else if (d.type === 'message_end' && d.message?.role === 'toolResult') {
          // 工具结果是以一条独立消息回来的（tool_execution_end 不带 result）
          const m = d.message;
          const out = (m.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
          send({ type: 'tool_result', id: m.toolCallId, name: m.toolName, result: clip(out), isError: !!m.isError, ms: m.durationMs });
        } else if (d.type === 'turn_end') {
          send({ type: 'turn_end' });
        } else if (d.type === 'message_end' && d.message?.role === 'assistant' && d.message?.usage) {
          addUsage(a.slug, userId, d.message.usage, d.message.model);
        } else if (d.type === 'agent_end') {
          // 整个 agent 运行结束（含所有工具调用与最终回答），这才是"这一轮说完了"
          finished = true;
          busySessions.delete(sid);
          log(`UNLOCK sid=${sid} (agent_end)`);
          const data = ensureAssistantState(a.slug);
          const current = data.topics.find(t => t.id === topic.id);
          if (current) {
            if (current.title === '新话题' || current.title === '默认话题') current.title = message.slice(0, 24);
            current.updatedAt = Date.now();
            saveTopics(a.slug, data);
          }
          send({ type: 'done', sessionId: sid });
          abort();
          await promptPromise;
          return res.end();
        } else if (d.type === 'startup_error') {
          send({ type: 'error', error: d.message || '运行时启动失败' });
          abort();
          return res.end();
        }
      }
    }
    // 流正常结束但没收到 agent_end 时会走到这里 —— 同样要放锁，否则该会话永久锁死
    await promptPromise;
    try { busySessions.delete(sid); } catch {}
    log(`UNLOCK sid=${sid} (stream end)`);
    send({ type: 'done', sessionId: sid });
    res.end();
  } catch (e) {
    try { busySessions.delete(sid); } catch {}
    log(`UNLOCK sid=${sid} (error: ${e.name})`);
    if (e.name !== 'AbortError') send({ type: 'error', error: e.message });
    res.end();
  }
});

/**
 * 沙箱模式聊天：助手跑在 bwrap 里的独立 pi 进程，只能读写自己的目录。
 * 和 pi-web 模式的区别只在"谁执行"，SSE 事件格式保持一致，前端无感。
 */
function handleSandboxChat(a, topic, shared, message, res, send, finish) {
  if (!proxyConnected || a.provider !== proxyProvider) throw new Error('Sandbox credential proxy unavailable');

  const storage = sandboxTopicSession(a.slug, topic.id, ownerOf(topic));
  if (sandboxPool.get(storage.sessionId)?.listeners.size) {
    send({ type: 'error', error: '上一条还在回复，等它说完再发吧' });
    return finish();
  }
  setTopicSession(a.slug, topic.id, storage.sessionId);
  const session = sandboxPool.acquire({
    ...storage,
    shared,
    sandboxDir: shared ? path.join(ASSISTANTS_DIR, a.slug) : a.cwd,
    provider: a.provider,
    model: a.model,
    toolNames: a.tools,
  });

  let finished = false;
  let text = '';
  const done = (reason) => {
    if (finished) return;
    finished = true;
    off();
    if (reason !== 'agent_end') sandboxPool.release(storage.sessionId);
    log(`sandbox chat closed (${reason}) for ${a.slug}`);
    finish(reason);
  };

  const off = session.onEvent((ev) => {
    const ae = ev.assistantMessageEvent;
    if (ev.type === 'message_update' && ae) {
      if (ae.type === 'text_delta' && ae.delta) { text += ae.delta; send({ type: 'delta', text: ae.delta }); }
      else if (ae.type === 'thinking_delta' && ae.delta) send({ type: 'thinking_delta', text: ae.delta });
      else if (ae.type === 'toolcall_start') send({ type: 'tool_start', id: ae.id, name: ae.toolName });
    } else if (ev.type === 'tool_execution_start') {
      send({ type: 'tool_exec', id: ev.toolCallId, name: ev.toolName, args: JSON.stringify(ev.args || {}).slice(0, 800) });
    } else if (ev.type === 'tool_execution_end') {
      send({ type: 'tool_result', id: ev.toolCallId, name: ev.toolName, result: '', isError: !!ev.isError });
    } else if (ev.type === 'message_end' && ev.message?.role === 'assistant' && ev.message.usage) {
      try {
        addUsage(a.slug, shared ? ownerOf(topic) : 'admin', ev.message.usage, ev.message.model);
      } catch (err) {
        send({ type: 'error', error: `用量写入失败: ${err.message}` });
        done('usage_error');
      }
    } else if (ev.type === 'agent_end') {
      off();
      // 沙箱会话的历史留在它自己的 .pi/sessions 里，这里只负责把这一轮记进话题
      const data = ensureAssistantState(a.slug);
      const current = data.topics.find(item => item.id === topic.id);
      if (current) {
        if (current.title === '新话题' || current.title === '默认话题') current.title = message.slice(0, 24);
        current.updatedAt = Date.now();
        saveTopics(a.slug, data);
      }
      if (!shared || data.activeTopicId === topic.id) listCache.at = 0;
      const failed = ev.messages?.findLast(m => m.role === 'assistant' && ['error', 'aborted'].includes(m.stopReason));
      if (failed) send({ type: 'error', error: failed.errorMessage || failed.stopReason });
      else send({ type: 'done', sessionId: storage.sessionId });
      done('agent_end');
    } else if (ev.type === 'response' && ev.success === false) {
      send({ type: 'error', error: ev.error });
      done('prompt_failed');
    } else if (ev.type === 'sandbox_exit') {
      off();
      send({ type: 'error', error: ev.error || `沙箱进程退出了（code=${ev.code}）` });
      done('sandbox_exit');
    } else if (ev.type === 'sandbox_stderr') {
      log(`sandbox stderr[${a.slug}]: ${String(ev.text).slice(0, 200)}`);
    }
  });

  // 注意：req 的 close 会在「请求体读完」时就触发，不能当成客户端断开（rooms.mjs 里踩过同一个坑）。
  // 只有 res 关闭 / 写失败才代表对端真的走了。
  let clientGone = false;
  const gone = () => { if (clientGone) return; clientGone = true; if (shared) { session.abort(); return; } off(); done('client gone'); };
  res.on('close', () => { if (!res.writableEnded) gone(); });
  res.on('error', gone);
  try {
    if (shared) {
      log('shared sandbox', a.slug, 'tools=["read"]', 'topic', topic.id);
      send({ type: 'start', topicId: topic.id, sessionId: storage.sessionId });
    }
    session.prompt(message);
  } catch (e) {
    off();
    send({ type: 'error', error: `沙箱启动失败: ${e.message}` });
    done('start_failed');
  }
}

/* ---------- 群聊房间 ---------- */
// rooms.mjs 需要 pi(path, init) 形态，并且对 /events 传 stream:true 时要拿到原始 Response
const piForRooms = (pathname, init = {}) => {
  if (init.stream) {
    return fetch(`${PI_URL}${pathname}`, {
      method: init.method || 'GET',
      headers: { Authorization: AUTH, Accept: 'text/event-stream' },
    });
  }
  return pi(pathname, init);
};
piForRooms.events = (sid) => piForRooms(`/api/agent/${sid}/events`, { method: 'GET', stream: true });
// Each sandbox session belongs to the triggering principal, room and assistant.
function roomSandboxEvents(assistant, roomId, actor, prompt) {
  const shared = actor.role !== 'admin';
  if (!proxyConnected || assistant.provider !== proxyProvider) throw new Error('Sandbox credential proxy unavailable');
  const storage = sandboxTopicSession(assistant.slug, 'room/' + roomId, actor.userId);
  const session = sandboxPool.acquire({
    ...storage, shared, provider: assistant.provider, model: assistant.model,
    sandboxDir: shared ? path.join(ASSISTANTS_DIR, assistant.slug) : assistant.cwd,
    toolNames: assistant.tools,
  });
  let off;
  const cleanup = () => { off?.(); sandboxPool.release(storage.sessionId); };
  return new ReadableStream({
    start(controller) {
      off = session.onEvent(event => {
        try {
          if (event.type === 'sandbox_exit' || (event.type === 'response' && event.success === false))
            throw new Error(event.error || 'Sandbox exited');
          if (event.type === 'message_end' && event.message?.role === 'assistant' && event.message.usage)
            addUsage(assistant.slug, actor.userId, event.message.usage, event.message.model);
          if (event.type === 'agent_end') {
            const failed = event.messages?.findLast(m => ['error', 'aborted'].includes(m.stopReason));
            if (failed) throw new Error(failed.errorMessage || failed.stopReason);
            controller.enqueue(event);
            controller.close();
            cleanup();
          } else if (event.type !== 'sandbox_stderr') controller.enqueue(event);
        } catch (error) { controller.error(error); cleanup(); }
      });
      try {
        session.prompt(prompt);
        if (shared) log('shared room sandbox', assistant.slug, '--tools read', 'room', roomId);
      } catch (error) { controller.error(error); cleanup(); }
    },
    cancel: cleanup,
  });
}
roomApi.use(createRoomsRouter({
  roomSandboxEvents, readPublications, getUser, pendingUsers, sharedQuotaExceeded,
  pi: piForRooms,
  getAssistants: assistants,
  statePath: path.join(__dirname, 'data', 'rooms.json'),
}));

/* ---------- 静态站 ---------- */
const SITE_ROOT = path.resolve(SITE_DIR);
app.use((req, res, next) => {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || req.path.startsWith('/api/')) return next();
  // 目录穿越防护：解码后解析成绝对路径，必须仍在站点根目录内
  let rel;
  try { rel = decodeURIComponent(req.path); } catch { return res.status(400).end('bad path'); }
  if (rel.includes('\0')) return res.status(400).end('bad path');
  const target = path.resolve(SITE_ROOT, '.' + rel);
  if (target !== SITE_ROOT && !target.startsWith(SITE_ROOT + path.sep)) {
    return res.status(403).end('forbidden');
  }
  const isFile = fs.existsSync(target) && fs.statSync(target).isFile();
  const file = isFile ? target : path.join(SITE_ROOT, 'index.html');
  if (!isFile && !/^\/(?:usage|capabilities|settings|dev|create|room-invite|(?:chat|room|edit|a|s)\/[^/]+)?\/?$/.test(req.path)) {
    res.status(404);
  }
  const ext = path.extname(file);
  const cache = file.includes(`${path.sep}assets${path.sep}`)
    ? 'public, max-age=31536000, immutable'
    : 'no-cache, must-revalidate';
  res.setHeader('Cache-Control', cache);
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2' };
  if (types[ext]) res.setHeader('Content-Type', types[ext]);
  res.sendFile(file);
});

const sandboxes = assistants().filter(a => a.sandbox);
const providers = new Set(sandboxes.map(a => a.provider));
if (providers.size > 1) throw new Error('Sandbox credential proxy supports one configured provider');
const [proxyProvider] = providers;
let proxyConnected = false;
if (sandboxes.length) {
  if (!proxyProvider) throw new Error('Missing sandbox provider');
  for (const a of sandboxes) ensureSandboxAgentDir(a.cwd, proxyProvider);
  const child = fork(new URL('./credential-proxy.mjs', import.meta.url), [proxyProvider]);
  child.once('exit', (code, signal) => {
    proxyConnected = false;
    console.error('Credential proxy exited:', code, signal);
    process.exit(1);
  });
  process.once('exit', () => child.kill());
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => process.exit(0));
  await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('message', message => message === 'ready' ? resolve() : reject(new Error('Invalid proxy startup response')));
  });
  proxyConnected = true;
}

app.listen(PORT, '172.17.0.1', () => log(`BFF listening on 172.17.0.1:${PORT}  pi=${PI_URL}  site=${SITE_DIR}`));

import { registerApprovalDecisions, registerApprovalRequests } from './approvals.mjs';
registerApprovalDecisions(app);
const approvalIngress = express();
approvalIngress.use(express.json({ limit: '1mb' }));
registerApprovalRequests(approvalIngress);
approvalIngress.use(app);
approvalIngress.listen(PORT, '127.0.0.1');
