import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { getUserByName } from './users.mjs';

const MAX_INVITES_PER_ROOM = 32;
const INVITE_TTL = 24 * 60 * 60 * 1000;
const inviteDigest = token => crypto.createHash('sha256').update(token).digest('hex');
const DEFAULT_TIMEOUT = 30_000;
const MAX_MESSAGE = 8_000;
const MAX_ASSISTANT_MESSAGES = 6;
const MAX_SAME_SPEAKER = 2;
const COOLDOWN_MS = 3_000;
const CIRCUIT_WINDOW_MS = 60_000;
const CIRCUIT_LIMIT = 12;
const HUMAN_IDLE_MS = 120_000;
const EPOCH_TOKEN_LIMIT = 12_000;

function readState(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid rooms state');
    return value;
  } catch (err) {
    if (err.code === 'ENOENT') return { rooms: {} };
    throw err;
  }
}

export function writeState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  const fd = fs.openSync(tmp, 'wx', 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(state, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.unlinkSync(tmp);
    throw err;
  }
}

function textOf(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((x) => x?.type === 'text').map((x) => x.text || '').join('');
  return value == null ? '' : String(value);
}

function clip(value, limit = 1_200) {
  const text = textOf(value);
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function timeout(promise, ms, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => clearTimeout(timer));
}

async function* responseEvents(response, timeoutMs) {
  if (response instanceof ReadableStream) {
    const reader = response.getReader();
    try {
      while (true) {
        const { done, value } = await timeout(reader.read(), timeoutMs, 'sandbox events timeout');
        if (done) break;
        yield value;
      }
    } finally { try { await reader.cancel(); } finally { reader.releaseLock(); } }
    return;
  }
  if (response?.[Symbol.asyncIterator]) {
    for await (const event of response) yield typeof event === 'string' ? JSON.parse(event) : event;
    return;
  }
  const reader = response?.body?.getReader?.();
  if (!reader) throw new Error('pi events response is not a readable stream');
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await timeout(reader.read(), timeoutMs, 'pi events timeout');
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        try { yield JSON.parse(line.slice(5).trim()); } catch { /* 忽略损坏的单条事件 */ }
      }
    }
  } finally {
    try { await reader.cancel(); } finally { reader.releaseLock(); }
  }
}

function defaultStrategy(room, epoch) {
  const members = room.memberSlugs;
  return members.length ? members[epoch.nextIndex % members.length] : null;
}

/**
 * 创建群聊路由。pi 需要支持 pi(path, init)，并通过 pi.events(sid) 或
 * pi('/api/agent/:sid/events', { stream: true }) 返回 Response/AsyncIterable。
 * strategy 可替换助手选择规则，默认按成员顺序轮转。
 */
export function createRoomsRouter({ pi, assistants = [], getAssistants = () => assistants, roomSandboxEvents, readPublications, getUser, pendingUsers, sharedQuotaExceeded, statePath, strategy = defaultStrategy, timeoutMs = DEFAULT_TIMEOUT }) {
  if (typeof pi !== 'function') throw new TypeError('createRoomsRouter requires pi');
  const router = express.Router();
  const file = statePath || path.join(process.cwd(), 'server/data/rooms.json');
  const readAssistants = () => new Map(getAssistants().map((a) => [a.slug, a]));
  const busy = new Set();
  const load = () => {
    const state = readState(file);
    state.rooms ??= {};
    for (const room of Object.values(state.rooms)) {
      if (room.invites) {
        // Digest keys are stored in issuance order, including in older state files.
        const keys = Object.keys(room.invites);
        for (const key of keys.slice(0, Math.max(0, keys.length - MAX_INVITES_PER_ROOM))) delete room.invites[key];
      }
      room.ownerId ??= 'admin';
      room.participantIds ??= [];
    }
    return state;
  };
  const save = (s) => writeState(file, s);
  const canManage = (room, actor) => actor.role === 'admin' || room.ownerId === actor.userId;
  const visible = (room, actor) => canManage(room, actor) ||
    (Array.isArray(room.participantIds) && room.participantIds.includes(actor.userId));
  const catalogFor = actor => {
    const catalog = readAssistants();
    if (actor.role === 'admin') return catalog;
    const published = readPublications();
    return new Map([...catalog].filter(([slug]) => published.has(slug)));
  };
  function validMembers(slugs, actor) {
    const catalog = catalogFor(actor);
    return Array.isArray(slugs) && slugs.length >= 1 && slugs.length <= 6 && slugs.every(slug => catalog.has(slug));
  }
  function validParticipants(ids, actor, ownerId) {
    return Array.isArray(ids) && new Set(ids).size <= 20 && ids.every(id =>
      typeof id === 'string' && id !== actor.userId && id !== ownerId && getUser(id)?.role === 'user');
  }
  router.param('id', (req, res, next, id) => {
    const state = load();
    const room = Object.hasOwn(state.rooms, id) && state.rooms[id];
    if (!room || !visible(room, req.actor)) return res.status(404).json({ error: 'room not found' });
    if ((['PATCH', 'DELETE'].includes(req.method) || ['/:id/participants', '/:id/invite-link'].includes(req.route.path)) && !canManage(room, req.actor))
      return res.status(403).json({ error: 'owner required' });
    if (busy.has(id) && !['HEAD', 'GET'].includes(req.method))
      return res.status(409).json({ error: 'room busy' });
    req.room = room;
    next();
  });

  // 允许真实挂载方显式提供 pi.events，测试和替代 BFF 也可返回 fetch Response。
  const openEvents = async (sid) => {
    if (typeof pi.events === 'function') return timeout(Promise.resolve(pi.events(sid)), timeoutMs, '打开 pi 事件流超时');
    return timeout(Promise.resolve(pi(`/api/agent/${sid}/events`, { method: 'GET', stream: true })), timeoutMs, '打开 pi 事件流超时');
  };
  const sendPi = (sid, message) => timeout(pi(`/api/agent/${sid}`, {
    method: 'POST', body: JSON.stringify({ type: 'prompt', message }),
  }), timeoutMs, '发送助手消息超时');

  /**
   * 每个助手是独立会话，互相看不见。所以每次发言前把「房间里最近说过什么」
   * 拼进 prompt —— 否则每个助手都以为用户重复问了同样的话（踩过）。
   */
  const buildPrompt = (room, assistantSlug, userMessage, assistantMap, shared) => {
    // Keep earlier tenant instructions out of a privileged turn's prompt.
    const recent = (room.messages || []).filter(m => shared || (m.triggeredBy ?? 'admin') === 'admin').slice(-10);
    const lines = recent.map((m) => {
      if (m.role === 'user') return `用户：${m.text}`;
      const who = assistantMap.get(m.assistant)?.name?.zh || m.assistant || '某位助手';
      return `${who}：${String(m.text || '').slice(0, 600)}`;
    });
    const me = assistantMap.get(assistantSlug)?.name?.zh || assistantSlug;
    const others = lines.length
      ? `房间里最近说过的话：\n${lines.join('\n')}\n\n`
      : '';
    return `${others}用户刚才说：「${userMessage}」\n\n现在轮到你（${me}）发言。`
      + '不要重复别人已经说过的内容：如果你同意，就简短补充；如果不同意，直接说出你的不同意见。'
      + '一两句话就够，别写长文。\n\n'
      + '**重要**：如果你看完上面的对话，觉得没有需要补充的（别人已经说清、你说不出新东西、'
      + '或者这话题跟你没关系），就**只输出** [[PASS]]，一个字都不要多说。'
      + '不要为了凑热闹而发言。';
  };

  function publicRoom(room, actor) {
    const catalog = catalogFor(actor);
    const last = room.messages?.at(-1);
    const person = id => ({ id, username: getUser?.(id)?.username ?? id });
    return {
      viewerId: actor.userId, owner: person(room.ownerId), participants: room.participantIds.map(person),
      id: room.id, name: room.name, memberSlugs: room.memberSlugs, createdAt: room.createdAt,
      updatedAt: room.updatedAt, ownerId: room.ownerId, participantIds: room.participantIds,
      canManage: canManage(room, actor),
      members: room.memberSlugs.map(slug => {
        const { name, role, avatarSrc } = catalog.get(slug) || {};
        return { slug, name, role, avatarSrc };
      }),
      lastMessage: last ? { role: last.role, assistant: last.assistant, text: clip(last.text, 300), createdAt: last.createdAt } : null,
    };
  }

  router.get('/', (req, res) => {
    const rooms = Object.values(load().rooms).filter(room => visible(room, req.actor));
    res.json({ rooms: rooms.sort((a, b) => b.updatedAt - a.updatedAt).map(room => publicRoom(room, req.actor)) });
  });

  router.post('/', (req, res) => {
    const { name, memberSlugs, participantIds = [] } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 40 ||
        !validMembers(memberSlugs, req.actor) || !validParticipants(participantIds, req.actor, req.actor.userId))
      return res.status(400).json({ error: 'invalid room name, members or participants' });
    const id = crypto.randomUUID();
    const now = Date.now();
    const room = { id, name: name.trim(), memberSlugs: [...new Set(memberSlugs)], ownerId: req.actor.userId,
      participantIds: [...new Set(participantIds)], createdAt: now, updatedAt: now, messages: [], sessions: {}, circuit: [], epoch: null };
    const state = load(); state.rooms[id] = room; save(state);
    res.status(201).json({ room: publicRoom(room, req.actor) });
  });

  router.get(['/:id', '/:id/messages'], (req, res) => {
    res.json({ room: publicRoom(req.room, req.actor), messages: req.room.messages || [] });
  });

  router.patch('/:id', (req, res) => {
    const { name, memberSlugs, participantIds } = req.body || {};
    if ((name === undefined && memberSlugs === undefined && participantIds === undefined) ||
        (name !== undefined && (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 40)) ||
        (memberSlugs !== undefined && !validMembers(memberSlugs, req.actor)) ||
        (participantIds !== undefined && !validParticipants(participantIds, req.actor, req.room.ownerId)))
      return res.status(400).json({ error: 'invalid room update' });
    const state = load();
    const room = state.rooms[req.params.id];
    if (name !== undefined) room.name = name.trim();
    if (memberSlugs !== undefined) room.memberSlugs = [...new Set(memberSlugs)];
    if (participantIds !== undefined) room.participantIds = [...new Set(participantIds)];
    room.updatedAt = Date.now();
    save(state);
    res.json({ room: publicRoom(room, req.actor), messages: room.messages || [] });
  });

  router.post('/:id/invite-link', (req, res) => {
    const state = load();
    const room = state.rooms[req.params.id];
    const now = Date.now();
    room.invites ??= {};
    if (req.body?.keepCurrent === true && Object.values(room.invites).some(invite =>
      !invite.revoked && !invite.usedBy && invite.expiresAt > now)) {
      return res.status(409).json({ error: 'active_invite' });
    }
    for (const [digest, invite] of Object.entries(room.invites)) {
      if (invite.expiresAt <= now) delete room.invites[digest];
      else if (!invite.usedBy) invite.revoked = true;
    }
    const retained = Object.keys(room.invites);
    if (retained.length === MAX_INVITES_PER_ROOM) delete room.invites[retained[0]];
    const token = crypto.randomBytes(32).toString('base64url');
    room.invites[inviteDigest(token)] = { expiresAt: now + INVITE_TTL };
    save(state);
    res.status(201).json({ token });
  });

  router.delete('/:id/invite-link', (req, res) => {
    const state = load();
    for (const invite of Object.values(state.rooms[req.params.id].invites || {})) {
      if (!invite.usedBy) invite.revoked = true;
    }
    save(state);
    res.sendStatus(204);
  });

  function resolveInvite(req, res, join) {
    const { roomId, token } = req.body || {};
    if (typeof roomId !== 'string' || typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token))
      return res.status(404).json({ error: 'invalid' });
    const state = load();
    const room = Object.hasOwn(state.rooms, roomId) && state.rooms[roomId];
    const invite = room?.invites?.[inviteDigest(token)];
    if (!invite) return res.status(404).json({ error: 'invalid' });
    const member = visible(room, req.actor);
    if (invite.usedBy && !(member && invite.usedBy === req.actor.userId))
      return res.status(410).json({ error: 'used' });
    if (invite.revoked) return res.status(410).json({ error: 'revoked' });
    if (Date.now() >= invite.expiresAt) return res.status(410).json({ error: 'expired' });
    if (!join) return res.json({ name: room.name, member });
    if (!member) {
      if (busy.has(roomId)) return res.status(409).json({ error: 'busy' });
      if (room.participantIds.length >= 20) return res.status(409).json({ error: 'full' });
      room.participantIds.push(req.actor.userId);
      room.updatedAt = Date.now();
      invite.usedBy = req.actor.userId;
      save(state);
    }
    res.json({ roomId });
  }
  router.post('/invite/preview', (req, res) => resolveInvite(req, res, false));
  router.post('/invite/join', (req, res) => resolveInvite(req, res, true));

  router.post('/:id/participants', (req, res) => {
    const { usernames } = req.body || {};
    if (!Array.isArray(usernames) || !usernames.length || usernames.some(name => typeof name !== 'string' || !name.trim()))
      return res.status(400).json({ error: 'usernames required' });
    const state = load();
    const room = state.rooms[req.params.id];
    const ids = new Set(room.participantIds);
    for (const name of new Set(usernames.map(name => name.trim()))) {
      const user = getUserByName(name);
      if (!user) return res.status(400).json({ error: `Unknown username: ${name}` });
      if (user.id === req.actor.userId || user.id === room.ownerId)
        return res.status(400).json({ error: 'Cannot invite yourself or the room owner' });
      if (user.role === 'admin') return res.status(400).json({ error: 'Administrator already has room access' });
      ids.add(user.id);
      if (ids.size > 20) return res.status(400).json({ error: 'Maximum 20 participants' });
    }
    room.participantIds = [...ids];
    room.updatedAt = Date.now();
    save(state);
    res.json({ room: publicRoom(room, req.actor) });
  });

  router.delete('/:id/participants/:userId', (req, res) => {
    const state = load();
    const room = state.rooms[req.params.id];
    if (!room.participantIds.includes(req.params.userId))
      return res.status(404).json({ error: 'participant not found' });
    room.participantIds = room.participantIds.filter(id => id !== req.params.userId);
    room.updatedAt = Date.now();
    save(state);
    res.json({ room: publicRoom(room, req.actor) });
  });

  router.delete('/:id', (req, res) => {
    const state = load();
    delete state.rooms[req.params.id];
    save(state);
    res.json({ ok: true });
  });
  router.get('/:id/export.md', (req, res) => {
    try {
      const room = req.room;
      const names = new Map(getAssistants().map(item => [item.slug, item.name?.zh]));
      const nameOf = slug => {
        const name = names.get(slug);
        if (!name) throw new Error('Room member name unavailable');
        return name;
      };
      const timestamp = new Date().toISOString();
      const sections = [`# ${room.name}`, `> 成员：${room.memberSlugs.map(nameOf).join('、')}　｜　导出时间：${timestamp}`, '---'];
      for (const { role, assistant, text } of room.messages || []) {
        if ((role === 'user' || role === 'assistant') && typeof text === 'string') {
          sections.push(`**${role === 'user' ? '用户' : nameOf(assistant)}**`, text);
        }
      }
      res.attachment(`room-${room.id.slice(0, 8)}-${timestamp.slice(0, 10)}.md`)
        .set('Cache-Control', 'no-store')
        .type('text/markdown').send(sections.join('\n\n') + '\n');
    } catch (err) {
      if (err.code === 'ENOENT') return res.status(404).json({ error: '房间不存在' });
      res.status(500).json({ error: 'Could not export room' });
    }
  });

  async function sendMessage(req, res) {
    const room = req.room;
    const saveRoom = () => {
      const state = load();
      state.rooms[room.id] = room;
      save(state);
    };
    const message = String(req.body?.message || '').slice(0, MAX_MESSAGE);
    if (!message.trim()) return res.status(400).json({ error: 'empty message' });
    const shared = req.actor.role !== 'admin';
    if (shared) {
      if (pendingUsers.has(req.actor.userId)) return res.status(409).json({ error: 'A message is already running' });
      const catalog = catalogFor(req.actor);
      for (const slug of room.memberSlugs) {
        const assistant = catalog.get(slug);
        if (!assistant) continue;
        const quota = sharedQuotaExceeded(req.actor.userId, assistant);
        if (quota) return res.status(quota.code === 'forbidden' ? 403 : 429).json(quota);
      }
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    const send = (event) => { if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`); };
    const now = Date.now();
    room.messages ||= [];
    room.messages.push({ role: 'user', triggeredBy: req.actor.userId, text: message, createdAt: now });
    room.updatedAt = now;
    room.epoch = { startedAt: now, humanAt: now, count: 0, tokens: 0, nextIndex: 0, lastSpeaker: null, consecutive: 0 };
    saveRoom();
    busy.add(room.id);
    if (shared) pendingUsers.add(req.actor.userId);
    let closed = false;
    let roundSeen = 0;   // 本轮已判断人数
    let roundSpoke = 0;  // 本轮接话人数
    // request 的 close 会在请求体读完时触发，不能把它误判成客户端断开。
    req.on('aborted', () => { closed = true; });
    res.on('close', () => { if (!res.writableEnded) closed = true; });
    const end = (reason) => { send({ type: 'room_end', reason }); saveRoom(); if (!res.writableEnded) res.end(); };
    const reasonBeforeTry = () => {
      const epoch = room.epoch;
      if (!epoch || epoch.count >= MAX_ASSISTANT_MESSAGES) return 'budget';
      if (epoch.tokens >= EPOCH_TOKEN_LIMIT) return 'budget';
      if (Date.now() - epoch.humanAt >= HUMAN_IDLE_MS) return 'human_left';
      const fresh = (room.circuit || []).filter((t) => Date.now() - t < CIRCUIT_WINDOW_MS);
      room.circuit = fresh;
      return fresh.length >= CIRCUIT_LIMIT ? 'cool_down' : null;
    };
    try {
      while (!closed) {
        const stop = reasonBeforeTry();
        if (stop) return end(stop);
        const epoch = room.epoch;
        const assistantSlug = strategy(room, epoch);
        if (!assistantSlug) return end('done');
        const assistantMap = catalogFor(req.actor);
        const configured = assistantMap.get(assistantSlug);
        const assistant = configured && (!shared ? configured : { ...configured, sandbox: true, tools: ['read'] });
        const denied = !assistant && 'assistant unavailable';
        if (denied) {
          send({ type: 'error', role: 'system', assistant: assistantSlug, error: denied });
          epoch.nextIndex += 1;
          roundSeen += 1;
          if (roundSeen >= room.memberSlugs.length) {
            if (roundSpoke === 0) return end('done');
            roundSeen = 0;
            roundSpoke = 0;
          }
          continue;
        }
        if (epoch.lastSpeaker === assistantSlug && epoch.consecutive >= MAX_SAME_SPEAKER) {
          // 单成员房间无法满足“连续最多两条”后继续轮转，安全结束本轮。
          if (room.memberSlugs.length === 1) return end('done');
          epoch.nextIndex += 1; continue;
        }
        if (epoch.lastSpeaker === assistantSlug && Date.now() - epoch.lastSpeakerAt < COOLDOWN_MS) {
          send({ type: 'room_end', reason: 'cool_down' }); saveRoom(); return res.end();
        }
        room.circuit.push(Date.now());
        epoch.count += 1;
        epoch.nextIndex += 1;
        const previousSpeaker = epoch.lastSpeaker;
        epoch.lastSpeaker = assistantSlug;
        epoch.consecutive = previousSpeaker === assistantSlug ? epoch.consecutive + 1 : 1;
        epoch.lastSpeakerAt = Date.now();
        send({ type: 'start', assistant: assistantSlug });
        let output = '';
        try {
          if (shared && sharedQuotaExceeded(req.actor.userId, assistant)) throw new Error('Quota exceeded');
          const promptText = buildPrompt(room, assistantSlug, message, assistantMap, shared);
          let events;
          let prompt;
          if (assistant.sandbox) {
            events = roomSandboxEvents(assistant, room.id, req.actor, promptText);
          } else {
            let sid = room.sessions[assistantSlug];
            const toolsPolicy = JSON.stringify(assistant.tools ?? null);
            const previousPolicy = room.sessionTools?.[assistantSlug];
            // Old room sessions have no recorded policy. Recreate explicit allow-lists once.
            if (!sid || (previousPolicy !== toolsPolicy && (previousPolicy !== undefined || Array.isArray(assistant.tools)))) {
              const created = await timeout(pi('/api/agent/new', { method: 'POST', body: JSON.stringify({ cwd: assistant.cwd, type: 'ensure_session', ...(Array.isArray(assistant.tools) ? { toolNames: assistant.tools } : {}), ...(assistant.provider && assistant.model ? { provider: assistant.provider, modelId: assistant.model } : {}) }) }), timeoutMs, '创建助手会话超时');
              sid = created?.sessionId;
              if (!sid) throw new Error('pi did not return sessionId');
              room.sessions[assistantSlug] = sid;
              room.sessionTools ||= {};
              room.sessionTools[assistantSlug] = toolsPolicy;
              saveRoom();
            }
            events = await openEvents(sid);
            // Opening the stream yields to configuration edits. Check again at prompt dispatch.
            const current = readAssistants().get(assistantSlug);
            const error = !current || current.sandbox;
            if (error || JSON.stringify(current.tools ?? null) !== toolsPolicy) {
              await events.body?.cancel();
              send({ type: 'error', role: 'system', assistant: assistantSlug, error: '助手工具配置已更改，请重新发送。' });
              return end('done');
            }
            prompt = sendPi(sid, promptText);
            prompt.catch(() => {});
          }
          for await (const event of responseEvents(events, timeoutMs)) {
            const ae = event.assistantMessageEvent;
            if (event.type === 'message_update' && ae) {
              if (ae.type === 'text_delta' && ae.delta) { output += ae.delta; epoch.tokens += Math.ceil(String(ae.delta).length / 4); send({ type: 'delta', assistant: assistantSlug, text: ae.delta }); }
              else if (ae.type === 'thinking_delta' && ae.delta) send({ type: 'thinking_delta', assistant: assistantSlug, text: ae.delta });
              else if (ae.type === 'toolcall_start') send({ type: 'tool_start', assistant: assistantSlug, id: ae.id, name: ae.toolName });
              else if (ae.type === 'toolcall_delta') send({ type: 'tool_args', assistant: assistantSlug, delta: ae.delta });
              else if (ae.type === 'toolcall_end') send({ type: 'tool_call', assistant: assistantSlug, toolCall: clip(ae.toolCall) });
            } else if (event.type === 'tool_execution_start') send({ type: 'tool_exec', assistant: assistantSlug, id: event.toolCallId, name: event.toolName, args: clip(event.args, 800) });
            else if (event.type === 'tool_execution_end') send({ type: 'tool_result', assistant: assistantSlug, id: event.toolCallId, result: clip(event.result), isError: !!event.isError });
            else if (event.type === 'message_end' && event.message?.role === 'toolResult') send({ type: 'tool_result', assistant: assistantSlug, id: event.message.toolCallId, name: event.message.toolName, result: clip(event.message.content), isError: !!event.message.isError });
            if (event.type === 'agent_end') break;
          }
          await prompt;
          const trimmed = String(output || '').trim();
          // 模型可能给 [[PASS]] 加上 markdown 包裹或标点
          const core = trimmed.replace(/[*_`~\s]/g, '');
          const passed = trimmed === ''
            || (/\[\[\s*PASS\s*\]\]/i.test(core) && core.length <= 20)
            || core.toLowerCase() === 'pass';

          // 按"轮"统计：房间里每个人本轮各判断一次，只要有人接话就再来一轮，
          // 一整轮全员都不接话才算讨论自然结束。
          roundSeen += 1;
          if (passed) {
            epoch.count = Math.max(0, epoch.count - 1); // 不接话不消耗发言额度
            send({ type: 'pass', assistant: assistantSlug });
          } else {
            roundSpoke += 1;
            room.messages.push({ role: 'assistant', triggeredBy: req.actor.userId, assistant: assistantSlug, text: trimmed, createdAt: Date.now() });
            room.updatedAt = Date.now();
            send({ type: 'done', assistant: assistantSlug });
          }

          if (roundSeen >= room.memberSlugs.length) {
            const spoke = roundSpoke;
            roundSeen = 0; roundSpoke = 0; epoch.round = (epoch.round || 0) + 1;
            if (spoke === 0) return end('all_passed');
          }
        } catch (error) {
          send({ type: 'error', assistant: assistantSlug, error: error.message });
          send({ type: 'done', assistant: assistantSlug });
          return end('done');
        }
        saveRoom();
      }
      end('done');
    } catch (error) {
      send({ type: 'error', error: error.message });
      end('budget');
    } finally {
      busy.delete(room.id);
      if (shared) pendingUsers.delete(req.actor.userId);
    }
  }
  router.post('/:id/message', (req, res, next) => sendMessage(req, res).catch(next));

  return router;
}
