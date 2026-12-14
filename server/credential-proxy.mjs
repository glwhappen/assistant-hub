import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const proxyUrl = new URL('http://127.0.0.1:18090');
const agentDir = path.join(os.homedir(), '.pi', 'agent');

function readConfig(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(agentDir, name), 'utf8'));
  } catch {
    throw new Error(`Cannot read or parse host ${name}`);
  }
}

export function providerModels(provider) {
  const models = readConfig('models-store.json')[provider]?.models;
  if (!Array.isArray(models) || !models.length) throw new Error('Missing sandbox provider models');
  return models;
}

function listen(provider) {
  const bases = new Set(providerModels(provider).map(m => m.baseUrl));
  if (bases.size !== 1) throw new Error('Sandbox provider requires one upstream base URL');
  const upstream = new URL([...bases][0]);
  if (upstream.protocol !== 'https:' || upstream.username || upstream.password || upstream.search || upstream.hash) {
    throw new Error('Invalid sandbox provider HTTPS base URL');
  }
  const auth = readConfig('auth.json')[provider];
  if (auth?.type !== 'api_key' || !auth.key || !/^\S+$/.test(auth.key) || auth.key === 'sk-sandbox-placeholder') {
    throw new Error('Missing sandbox provider API key');
  }
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/chat/completions') {
      res.writeHead(404).end();
      return;
    }
    const target = new URL(upstream);
    target.pathname = upstream.pathname.replace(/\/$/, '') + '/chat/completions';
    const outgoing = https.request(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json', Authorization: `Bearer ${auth.key}` },
    }, incoming => {
      res.writeHead(incoming.statusCode, { 'Content-Type': incoming.headers['content-type'] || 'application/octet-stream' });
      res.flushHeaders();
      incoming.on('error', () => res.destroy());
      incoming.pipe(res);
    });
    outgoing.on('error', () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end('Provider connection failed');
    });
    req.on('error', () => outgoing.destroy());
    res.on('close', () => outgoing.destroy());
    req.pipe(outgoing);
  });
  server.on('error', error => {
    console.error('Credential proxy listen failed:', error.message);
    process.exit(1);
  });
  server.listen(Number(proxyUrl.port), proxyUrl.hostname, () => {
    console.log(`Credential proxy listening on ${proxyUrl.origin} for ${provider}`);
    process.send?.('ready');
  });
  process.on('disconnect', () => process.exit());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { listen(process.argv[2] || 'deepseek'); }
  catch (error) { console.error('Credential proxy startup failed:', error.message); process.exit(1); }
}
