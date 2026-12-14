/**
 * 最小可用的认证：密码登录 + httpOnly cookie。
 *
 * 为什么必须要有：BFF 后面是能执行 bash 的 agent，公网裸奔等于把机器交出去。
 * 这一版故意做得简单（内存 session），目标是先堵住"任何人打开就能用"这个洞；
 * 之后接 auth.example.com 单点登录时，只要替换 verify() 一处。
 *
 * 环境变量:
 *   HUB_PASSWORD    管理员密码（未配置时关闭管理员登录）
 *   HUB_SESSION_TTL 会话有效期秒数，默认 7 天
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createUser, verifyUser, getUser, InvalidUser } from './users.mjs';

const PASSWORD = process.env.HUB_PASSWORD
  || (process.env.HUB_PASSWORD_FILE && fs.existsSync(process.env.HUB_PASSWORD_FILE)
      ? fs.readFileSync(process.env.HUB_PASSWORD_FILE, 'utf8').trim() : '');
const TTL = Number(process.env.HUB_SESSION_TTL || 7 * 24 * 3600);
const COOKIE = 'hub_sid';

const sessions = new Map();

/**
 * 登录失败限速：同一 IP 5 分钟内错 6 次锁 15 分钟；全局错 60 次锁 10 分钟。
 * 密码短的时候（比如 6 位）这条是必须的，否则公网上就是无限次尝试。
 */
const fails = new Map();       // ip -> { count, resetAt }
const FAIL_WINDOW = 5 * 60_000;
const FAIL_LIMIT = 6;
const LOCK_MS = 15 * 60_000;
const GLOBAL_WINDOW = 10 * 60_000;
let globalFails = [];
let globalLockUntil = 0;

function clientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}
function retryAfter(req) {
  const now = Date.now();
  const rec = fails.get(clientIp(req));
  if (rec && now >= Math.max(rec.resetAt, rec.lockedUntil || 0)) fails.delete(clientIp(req));
  const ipUntil = rec?.lockedUntil || 0;
  return Math.max(0, Math.ceil((Math.max(globalLockUntil, ipUntil) - now) / 1000));
}
function recordFail(req) {
  const ip = clientIp(req);
  const now = Date.now();
  const rec = fails.get(ip) && now < fails.get(ip).resetAt ? fails.get(ip) : { count: 0, resetAt: now + FAIL_WINDOW };
  rec.count += 1;
  if (rec.count >= FAIL_LIMIT) rec.lockedUntil = now + LOCK_MS;
  fails.set(ip, rec);
  globalFails = globalFails.filter(time => time > now - GLOBAL_WINDOW);
  globalFails.push(now);
  if (globalFails.length > 60) globalLockUntil = now + GLOBAL_WINDOW;
}
function clearFail(req) {
  fails.delete(clientIp(req));
  globalFails = [];
  globalLockUntil = 0;
}

const enabled = () => PASSWORD.length > 0;

function newToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    try {
      out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // 畸形 cookie（比如 hub_sid=%）直接忽略，不能让它抛到请求层
    }
  }
  return out;
}

export function currentSession(req) {
  const sid = parseCookies(req)[COOKIE];
  if (!sid) return null;
  const s = sessions.get(sid);
  if (!s) return null;
  if (Date.now() - s.createdAt > TTL * 1000) {
    sessions.delete(sid);
    return null;
  }
  s.lastSeen = Date.now();
  if (!Object.hasOwn(s, 'userId')) Object.assign(s, { userId: 'admin', username: 'admin', role: 'admin' });
  return { sid, ...s };
}

export function isAuthed(req) {
  return Boolean(currentSession(req));
}

/** 需要在写操作上挂的中间件 */
export function requireAuth(req, res, next) {
  if (isAuthed(req)) return next();
  res.status(401).json({ error: '需要登录', code: 'unauthorized' });
}

const registrations = new Map();

function signIn(req, res, user) {
  const token = newToken();
  const now = Date.now();
  sessions.set(token, { createdAt: now, lastSeen: now, userId: user.id, username: user.username, role: user.role });
  const secure = req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https');
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'lax', secure, maxAge: TTL * 1000 });
  return res.json({ ok: true });
}

export function authRoutes(app) {
  if (process.env.HUB_TRUSTED_PROXIES) app.set('trust proxy', process.env.HUB_TRUSTED_PROXIES);
  app.get('/api/auth/me', (req, res) => {
    const s = currentSession(req);
    res.set('Cache-Control', 'no-store');
    if (!s) return res.status(401).json({ authEnabled: true, authed: false, code: 'unauthorized' });
    res.json({ authEnabled: true, authed: true, ttl: TTL, userId: s.userId, username: s.username, role: s.role });
  });

  app.post('/api/auth/login', async (req, res, next) => {
    const seconds = retryAfter(req);
    if (seconds) {
      return res.set('Retry-After', String(seconds)).status(429).json({ error: `尝试次数太多，请 ${seconds} 秒后再试` });
    }
    let user;
    if (Object.hasOwn(req.body || {}, 'username')) {
      try { user = await verifyUser(req.body.username, req.body.password); } catch (error) { return next(error); }
    } else if (enabled() && typeof req.body?.password === 'string') {
      const given = Buffer.from(req.body.password);
      const expected = Buffer.from(PASSWORD);
      if (given.length === expected.length && crypto.timingSafeEqual(given, expected)) user = getUser('admin');
    }
    if (!user) {
      recordFail(req);
      return res.status(401).json({ error: '密码不对' });
    }
    if (user.role === 'admin') clearFail(req);
    return signIn(req, res, user);
  });

  app.post('/api/auth/register', async (req, res, next) => {
    const now = Date.now();
    for (const [ip, attempts] of registrations) {
      if (attempts.at(-1) <= now - FAIL_WINDOW) registrations.delete(ip);
    }
    const ip = clientIp(req);
    const attempts = (registrations.get(ip) || []).filter(time => time > now - FAIL_WINDOW);
    if (attempts.length >= 5) return res.set('Retry-After', String(Math.ceil((attempts[0] + FAIL_WINDOW - now) / 1000))).status(429).json({ error: '注册尝试过于频繁' });
    registrations.set(ip, [...attempts, now]);
    try { return signIn(req, res, await createUser(req.body?.username, req.body?.password)); }
    catch (error) {
      if (error instanceof InvalidUser) return res.status(400).json({ error: error.message });
      return next(error);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const sid = parseCookies(req)[COOKIE];
    if (sid) sessions.delete(sid);
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    res.json({ ok: true });
  });
}

/**
 * 写操作保护：所有非 GET 的 /api 请求都要求登录，白名单除外。
 * 放在业务路由之前。
 */
export function authGate(req, res, next) {
  // 只管 API；静态资源（前端代码）本来就是要给所有人下载的
  if (!/^\/api(?:\/|$)/i.test(req.path)) return next();
  const session = currentSession(req);
  if (session?.role === 'admin') return next();
  if (session) return res.status(403).json({ error: '仅管理员可访问', code: 'forbidden_role' });

  // 公开只读：分享页需要匿名可看（只暴露展示信息，不含 cwd/历史）
  if (req.method === 'GET' && /^\/api\/share\//.test(req.path)) return next();
  if (req.method === 'GET' && /^\/api\/public\/chats\/[^/]+$/.test(req.path)) return next();

  res.status(401).json({ error: '需要登录', code: 'unauthorized' });
}
