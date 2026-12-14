import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRoomsRouter } from './rooms.mjs';

const statePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rooms-')), 'rooms.json');
const assistants = ['cook', 'critic', 'writer'].map((slug) => ({ slug, cwd: `/tmp/${slug}`, tools: [] }));
let sessionNo = 0;
const pi = async (pathname) => {
  if (pathname === '/api/agent/new') return { sessionId: `session-${++sessionNo}` };
  if (pathname.startsWith('/api/agent/')) return { ok: true };
  throw new Error(`unexpected pi call: ${pathname}`);
};
pi.events = async function* () {
  yield { type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'mock reply' } };
  yield { type: 'agent_end' };
};

const app = express();
app.use(express.json());
app.use(createRoomsRouter({ pi, assistants, statePath, timeoutMs: 2_000 }));
const server = await new Promise((resolve) => {
  const value = app.listen(0, '127.0.0.1', () => resolve(value));
});
const base = `http://127.0.0.1:${server.address().port}`;
const request = async (pathname, init = {}) => {
  const response = await fetch(`${base}${pathname}`, { ...init, headers: { 'content-type': 'application/json', ...(init.headers || {}) } });
  return { response, text: await response.text() };
};
const sse = (text) => text.split('\n').filter((line) => line.startsWith('data: ')).map((line) => JSON.parse(line.slice(6)));

const created = await request('/api/rooms', { method: 'POST', body: JSON.stringify({ name: '自测房间', memberSlugs: assistants.map((a) => a.slug) }) });
assert.equal(created.response.status, 201);
const roomId = JSON.parse(created.text).room.id;
const first = await request(`/api/rooms/${roomId}/message`, { method: 'POST', body: JSON.stringify({ message: '请依次回答' }) });
const firstEvents = sse(first.text);
const starts = firstEvents.filter((event) => event.type === 'start');
assert.ok(starts.length <= 6, `too many assistant messages: ${starts.length}`);
assert.deepEqual(new Set(starts.map((event) => event.assistant)), new Set(assistants.map((a) => a.slug)));
assert.equal(firstEvents.at(-1).type, 'room_end');

let circuitReason = null;
for (let i = 0; i < 13; i += 1) {
  const result = await request(`/api/rooms/${roomId}/message`, { method: 'POST', body: JSON.stringify({ message: `第 ${i + 1} 次` }) });
  const events = sse(result.text);
  const end = events.find((event) => event.type === 'room_end');
  if (end?.reason === 'budget' || end?.reason === 'cool_down') { circuitReason = end.reason; break; }
}
assert.ok(circuitReason, 'circuit breaker did not fire');
assert.ok(fs.existsSync(statePath));
server.close();
console.log(JSON.stringify({ ok: true, firstAssistantMessages: starts.length, circuitReason, statePath }, null, 2));
