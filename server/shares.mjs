import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { writeState } from './rooms.mjs';

const sharesFile = fileURLToPath(new URL('./data/shares.json', import.meta.url));

export function messageBodies(raw) {
  const messages = [];
  for (const message of raw) {
    if (message?.role !== 'user' && message?.role !== 'assistant') continue;
    const content = message.content;
    const text = Array.isArray(content)
      ? content.filter(part => part?.type === 'text' && typeof part.text === 'string').map(part => part.text).join('\n')
      : typeof content === 'string' ? content : '';
    if (text.trim()) messages.push({ role: message.role, text });
  }
  return messages;
}

export function previewVersion(messages) {
  return createHash('sha256').update(JSON.stringify(messages)).digest('base64url');
}

export function registerShares(app, { assistants, topicsFor, readTopicMessages, readJson }) {
  const load = () => {
    const rows = readJson(sharesFile, {});
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) throw new Error('Invalid shares state');
    return rows;
  };
  const summary = (token, count) => ({ token, url: '/s/' + token, messageCount: count });

  app.get('/api/topics/:tid/shares', (req, res) => {
    const shares = Object.entries(load())
      .filter(([, row]) => row.topicId === req.params.tid && row.assistantSlug === req.query.assistantSlug)
      .map(([token, row]) => summary(token, row.messages.length));
    res.set('Cache-Control', 'no-store').json({ shares });
  });

  app.post('/api/topics/:tid/shares', async (req, res) => {
    const { assistantSlug, messageIndexes, version } = req.body || {};
    const assistant = assistants().find(a => a.slug === assistantSlug);
    const topic = assistant && topicsFor(assistantSlug).find(t => t.id === req.params.tid);
    if (!topic) return res.status(404).json({ error: 'Unknown topic' });
    try {
      const bodies = topic.sessionId ? messageBodies(await readTopicMessages(assistant, topic)) : [];
      if (version !== undefined && version !== previewVersion(bodies)) {
        return res.status(409).json({ error: 'Preview changed' });
      }
      if (messageIndexes !== undefined && (!Array.isArray(messageIndexes) ||
          messageIndexes.some(i => !Number.isInteger(i) || i < 0 || i >= bodies.length))) {
        return res.status(400).json({ error: 'Invalid message indexes' });
      }
      const selected = messageIndexes && new Set(messageIndexes);
      const messages = selected ? bodies.filter((_, i) => selected.has(i)) : bodies;
      if (!messages.length) return res.status(400).json({ error: 'No messages selected' });

      const token = randomBytes(16).toString('base64url');
      const rows = load();
      const name = assistant.name;
      const assistantName = { zh: typeof name?.zh === 'string' ? name.zh : '', en: typeof name?.en === 'string' ? name.en : '' };
      rows[token] = { topicId: topic.id, assistantSlug, assistantName, messages };
      writeState(sharesFile, rows);
      res.status(201).json(summary(token, messages.length));
    } catch (err) {
      res.status(err.status || 500).json({ error: 'Could not publish snapshot' });
    }
  });

  app.get('/api/public/chats/:token', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const rows = load();
    if (!Object.hasOwn(rows, req.params.token)) return res.status(404).json({ error: 'Snapshot not found' });
    const { assistantName, messages } = rows[req.params.token];
    res.json({ assistantName, messages });
  });

  app.delete('/api/topics/:tid/shares/:token', (req, res) => {
    const rows = load();
    const { tid, token } = req.params;
    if (!Object.hasOwn(rows, token) || rows[token].topicId !== tid) {
      return res.status(404).json({ error: 'Snapshot not found' });
    }
    delete rows[token];
    writeState(sharesFile, rows);
    res.json({ ok: true });
  });
}
