import fs from 'node:fs';
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { currentSession } from './auth.mjs';

const data = new URL('./data/', import.meta.url);
const journal = fileURLToPath(new URL('approvals.jsonl', data));
const secretFile = new URL('.approval-secret', data);
const lifetime = 30_000;
const pending = new Map();
const used = new Map();
const bootId = randomUUID();
let secret;

function loadSecret() {
  if (secret) return secret;
  fs.mkdirSync(data, { recursive: true });
  try {
    const fd = fs.openSync(secretFile, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, randomBytes(32));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  const bytes = fs.readFileSync(secretFile);
  if (bytes.length !== 32) throw new Error('Invalid approval secret');
  return secret = bytes;
}

function sessionKey(slug, session) {
  return createHmac('sha256', loadSecret()).update(JSON.stringify([bootId, slug, session])).digest('base64url');
}

export function sandboxCredential(slug) {
  const session = randomUUID();
  return JSON.stringify({ slug, session, key: sessionKey(slug, session) });
}

function statusError(status, message) {
  return Object.assign(new Error(message), { status });
}

function consume(header, { assistantSlug, command, cwd }) {
  const [session, nonce, stamp, mac, ...extra] = (header || '').split('.');
  const now = Date.now();
  const age = now - Number(stamp);
  if (extra.length || !/^[\da-f-]{36}$/.test(session) || !/^[\da-f-]{36}$/.test(nonce)
      || !/^\d{13}$/.test(stamp) || !(age >= 0 && age < lifetime) || !mac) {
    throw statusError(403, 'Invalid approval token');
  }
  const expected = createHmac('sha256', sessionKey(assistantSlug, session))
    .update(JSON.stringify([nonce, stamp, command, cwd])).digest('base64url');
  const supplied = Buffer.from(mac);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, Buffer.from(expected))) {
    throw statusError(403, 'Invalid approval token');
  }
  for (const [id, expires] of used) if (expires <= now) used.delete(id);
  if (used.has(mac)) throw statusError(403, 'Consumed approval token');
  used.set(mac, Number(stamp) + lifetime);
}

function record(row) {
  let previous;
  try { previous = fs.readFileSync(journal, 'utf8'); }
  catch (err) { if (err.code !== 'ENOENT') throw err; previous = ''; }
  const tmp = journal + '.' + randomUUID() + '.tmp';
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, previous + JSON.stringify(row) + '\n');
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, journal);
  } finally { fs.rmSync(tmp, { force: true }); }
}

function finish(id, decision) {
  const item = pending.get(id);
  if (!item) return false;
  const expired = Date.now() >= item.row.expiresAt;
  const result = expired ? 'timeout' : decision;
  clearTimeout(item.timer);
  pending.delete(id);
  try { record({ id, decision: result, at: Date.now() }); }
  catch (err) { item.resolve('deny'); throw err; }
  item.resolve(result);
  return !expired;
}

export function createApproval({ assistantSlug, command, cwd }) {
  fs.mkdirSync(data, { recursive: true });
  const id = randomUUID();
  const row = { id, assistantSlug, command, cwd, expiresAt: Date.now() + lifetime };
  const token = randomBytes(32).toString('base64url');
  const { promise, resolve } = Promise.withResolvers();
  record(row);
  const expire = () => {
    try { finish(id, 'timeout'); } catch (err) { console.error('Approval expiry persistence failed', err); }
  };
  pending.set(id, { row, token, promise, resolve, expire, timer: setTimeout(expire, lifetime) });
  return { id, token };
}

export function waitDecision(id, timeoutMs = lifetime, token) {
  const item = pending.get(id);
  if (!item || item.waiting || (token !== undefined && item.token !== token)) return Promise.resolve('deny');
  item.waiting = true;
  delete item.token;
  clearTimeout(item.timer);
  item.timer = setTimeout(item.expire, Math.min(item.row.expiresAt - Date.now(), timeoutMs));
  return item.promise;
}

export function decide(id, decision, req) {
  if (!currentSession(req)) throw statusError(401, '需要登录');
  if (!['allow', 'deny'].includes(decision)) throw statusError(400, 'Invalid decision');
  if (!finish(id, decision)) throw statusError(409, 'Approval expired or resolved');
}

export function registerApprovalRequests(app) {
  app.post('/api/approvals', async (req, res, next) => {
    try {
      const body = req.body || {};
      consume(req.get('X-Approval-Token'), body);
      if (![body.command, body.cwd, body.assistantSlug].every(v => typeof v === 'string' && v.length)) {
        throw statusError(400, 'Invalid approval request');
      }
      const { id, token } = createApproval(body);
      res.once('close', () => {
        if (!res.writableEnded) {
          try { finish(id, 'deny'); } catch (err) { console.error('Approval cancellation persistence failed', err); }
        }
      });
      res.json({ decision: await waitDecision(id, lifetime, token) });
    } catch (err) { next(err); }
  });
}

export function registerApprovalDecisions(app) {
  app.get('/api/approvals/pending', (req, res) => {
    if (!currentSession(req)) return res.sendStatus(401);
    res.set('Cache-Control', 'no-store').json([...pending.values()].map(item => item.row)
      .filter(row => row.expiresAt > Date.now()));
  });
  app.post('/api/approvals/:id/decision', (req, res) => {
    decide(req.params.id, req.body?.decision, req);
    res.json({ ok: true });
  });
}
