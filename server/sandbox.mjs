/**
 * 沙箱会话运行器：每个助手一个 bwrap + pi --mode rpc 子进程。
 *
 * 为什么需要它（而不是继续用 pi-web）：
 * pi-web 的 agent 是**进程内对象**（SessionManager.create），没法给单个会话套沙箱。
 * 想做到"这个助手只能动它自己的文件夹"，必须让它在**独立进程**里跑，这样 bwrap 才包得住。
 *
 * 隔离实测（2026-12-04）：
 *   沙箱内 ls / → bin dev etc lib lib64 proc run tmp usr work（没有 /root /me /home）
 *   写沙箱外 → 被拒；读 auth.json（沙箱外）→ 被拒；启动 ~3.1s
 *
 * 协议要点（见 pi docs/rpc.md）：
 *   - JSONL over stdin/stdout，**只能用 \n 分帧**，不能用 readline（它会按 U+2028/2029 切）
 *   - 事件流式推送，type 与 SDK 事件一致（message_update / tool_execution_* / agent_end）
 */
import { sandboxCredential } from './approvals.mjs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { providerModels, proxyUrl } from './credential-proxy.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export function sandboxTopicSession(slug, topicId, ownerId = 'admin') {
  const sessionId = createHash('sha256').update(JSON.stringify(ownerId === 'admin' ? [slug, topicId] : [slug, ownerId, topicId])).digest('hex');
  // Pre-proxy tool transcripts may contain real credentials. Never remount those logs.
  const dir = fileURLToPath(new URL(`./data/sandboxes/${sessionId}/proxied/sessions/`, import.meta.url));
  return { slug, sessionId, sessionDir: dir };
}

export function sandboxMessages({ sessionId, sessionDir }) {
  let files;
  try { files = fs.readdirSync(sessionDir); }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const matching = files.filter((name) => name.endsWith(`_${sessionId}.jsonl`));
  if (!matching.length) return [];
  if (matching.length !== 1) throw new Error('Ambiguous sandbox session');
  const fd = fs.openSync(path.join(sessionDir, matching[0]), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error('Invalid sandbox session file');
    const entries = fs.readFileSync(fd, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    if (entries[0]?.type !== 'session' || entries[0].id !== sessionId) throw new Error('Invalid sandbox session header');
    return entries.filter(entry => entry.type === 'message').map(entry => entry.message);
  } finally {
    fs.closeSync(fd);
  }
}


const PI_BIN = process.env.PI_BIN || '/usr/local/nodejs/bin/pi';
const NODE_BIN = process.env.NODE_BIN || '/usr/local/nodejs/bin/node';
const BWRAP = process.env.BWRAP_BIN || '/usr/bin/bwrap';

export function ensureSandboxAgentDir(sandboxDir, provider) {
  const dir = path.join(path.dirname(sandboxDir), `.${path.basename(sandboxDir)}-agent`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.lstatSync(dir).isDirectory()) throw new Error('Invalid sandbox agent directory');
  const write = (name, data) => {
    const tmp = path.join(dir, randomUUID());
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, path.join(dir, name));
  };
  write('auth.json', { [provider]: { type: 'api_key', key: 'sk-sandbox-placeholder' } });
  if (fs.existsSync(path.join(sandboxDir, '.pi/auth.json'))) throw new Error('Remove legacy workspace auth.json before starting sandbox');
  const models = providerModels(provider).map(({ id, name, api, reasoning, input, contextWindow, maxTokens, cost }) =>
    ({ id, name, api, reasoning, input, contextWindow, maxTokens, cost, provider, baseUrl: proxyUrl.origin }));
  write('models-store.json', { [provider]: { models } });
  // pi also has a built-in catalog. Override the provider endpoint independently of its cache.
  write('models.json', { providers: { [provider]: { baseUrl: proxyUrl.origin } } });
  return dir;
}

export function bwrapArgs(sandboxDir, agentDir, shared = false) {
  return [
    '--ro-bind', '/usr', '/usr',
    '--ro-bind', '/bin', '/bin',
    '--ro-bind', '/sbin', '/sbin',
    '--ro-bind', '/lib', '/lib',
    '--ro-bind', '/lib64', '/lib64',
    '--unshare-pid', '--unshare-ipc', '--new-session', '--die-with-parent',
    ...['/etc/resolv.conf', '/etc/hosts', '/etc/nsswitch.conf', '/etc/ssl/certs'].flatMap(file =>
      ['--ro-bind', fs.realpathSync(file), file]),
    ...(shared ? ['--tmpfs', '/work', '--ro-bind-data', '3', '/work/AGENTS.md', '--remount-ro', '/work']
      : ['--bind', sandboxDir, '/work']),
    '--tmpfs', '/root/.pi/agent',
    ...['auth.json', 'models.json', 'models-store.json'].flatMap(name =>
      ['--ro-bind', path.join(agentDir, name), `/root/.pi/agent/${name}`]),
    ...(shared ? [] : ['--ro-bind', fileURLToPath(new URL('../assistants/.lab-agent/extensions/approval.ts', import.meta.url)),
    '/root/.pi/agent/extensions/approval.ts']),
    '--dev', '/dev',
    '--proc', '/proc',
    '--tmpfs', '/tmp',
    '--chdir', '/work',
    // 可选：--unshare-net 会断网，模型就调不通；要断网得额外做出口代理
    ...(process.env.SANDBOX_NO_NET === '1' ? ['--unshare-net'] : []),
  ];
}

export class SandboxSession {
  /**
   * @param {{ slug: string, sandboxDir: string, provider?: string, model?: string, toolNames?: string[] }} opts
   */
  constructor(opts) {
    this.slug = opts.slug;
    this.shared = opts.shared === true;
    this.sessionId = opts.sessionId;
    this.sessionDir = opts.sessionDir;
    this.sandboxDir = opts.sandboxDir;
    this.provider = opts.provider;
    this.model = opts.model;
    this.toolNames = opts.toolNames;
    this.proc = null;
    this.buf = '';
    this.listeners = new Set();
    this.ready = null;
    this.seq = 0;
    this.lastUsed = Date.now();
  }

  /** 启动子进程；resolve 时代表进程已 spawn（不代表模型已就绪） */
  start() {
    if (this.proc) return this.proc;
    fs.mkdirSync(this.sessionDir, { recursive: true, mode: 0o700 });
    const agentDir = ensureSandboxAgentDir(this.shared ? path.join(path.dirname(this.sessionDir), 'workspace') : this.sandboxDir, this.provider);
    const args = [
      ...bwrapArgs(this.sandboxDir, agentDir, this.shared),
      '--bind', this.sessionDir, '/tmp/topic-session',
      NODE_BIN, PI_BIN, '--no-extensions', ...(this.shared ? [] : ['-e', '/root/.pi/agent/extensions/approval.ts']), '--mode', 'rpc', '--session-dir', '/tmp/topic-session', '--session-id', this.sessionId,
      ...(this.provider ? ['--provider', this.provider] : []),
      ...(this.model ? ['--model', this.model] : []),
      ...(this.shared ? ['--tools', 'read'] : Array.isArray(this.toolNames) ? ['--tools', this.toolNames.join(',')] : []),
    ];
    const childEnv = { PATH: process.env.PATH, HOME: '/root', LANG: 'C.UTF-8', NO_COLOR: '1', PI_OFFLINE: '1' };
    if (!this.shared) {
      const credential = sandboxCredential(this.slug || path.basename(this.sandboxDir));
      this.approvalSession = JSON.parse(credential).session;
      childEnv.HUB_APPROVAL_TOKEN = credential;
    }
    let persona;
    try {
      if (this.shared) {
        const dir = fs.openSync(this.sandboxDir, fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
        try {
          persona = fs.openSync(`/proc/self/fd/${dir}/AGENTS.md`, fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
          if (!fs.fstatSync(persona).isFile()) throw new Error('Invalid published persona');
        } finally { fs.closeSync(dir); }
      }
      this.proc = spawn(BWRAP, args, {
        stdio: this.shared ? ['pipe', 'pipe', 'pipe', persona] : ['pipe', 'pipe', 'pipe'],
        env: childEnv,
      });
    } finally { if (persona !== undefined) fs.closeSync(persona); }

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => this._onData(chunk));

    const readyLine = JSON.stringify({ type: 'approval_hook_ready', session: this.approvalSession });
    createInterface({ input: this.proc.stderr }).on('line', line => {
      if (line === readyLine) this._emit({ type: 'approval_hook_ready', session: this.approvalSession });
      else if (line.trim()) this._emit({ type: 'sandbox_stderr', text: line.slice(0, 500) });
    });

    this.proc.on('error', (error) => this._emit({ type: 'sandbox_exit', error: error.message }));
    this.proc.stdin.on('error', (error) => this._emit({ type: 'sandbox_exit', error: error.message }));
    this.proc.on('exit', (code, signal) => {
      this._emit({ type: 'sandbox_exit', code, signal });
      this.proc = null;
      this.ready = null;
    });

    this.ready = this.shared ? Promise.resolve() : new Promise((resolve, reject) => {
      const child = this.proc;
      const timeout = setTimeout(() => {
        reject(new Error('Approval hook did not register'));
        child.kill();
      }, 15_000);
      const off = this.onEvent(event => {
        if (event.type === 'approval_hook_ready' && event.session === this.approvalSession) {
          clearTimeout(timeout);
          off();
          resolve();
        } else if (event.type === 'sandbox_exit') {
          clearTimeout(timeout);
          off();
          reject(new Error('Sandbox exited before approval hook registered'));
        }
      });
    });
    return this.proc;
  }

  /** JSONL 分帧：只按 \n 切，保留字符串里的其他 Unicode 分隔符 */
  _onData(chunk) {
    this.buf += chunk;
    let idx;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      let line = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 1);
      if (line.endsWith('\r')) line = line.slice(0, -1);
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type !== 'approval_hook_ready') this._emit(msg);
    }
  }

  _emit(ev) {
    this.lastUsed = Date.now();
    for (const fn of this.listeners) {
      try { fn(ev); } catch { /* 单个监听器异常不影响其他 */ }
    }
  }

  onEvent(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _send(cmd) {
    if (!this.proc?.stdin?.writable) throw new Error('沙箱进程未运行');
    this.lastUsed = Date.now();
    this.proc.stdin.write(`${JSON.stringify(cmd)}\n`);
  }

  prompt(message) {
    this.start();
    const id = `p${(this.seq += 1)}`;
    this.ready.then(() => this._send({ id, type: 'prompt', message }))
      .catch(error => this._emit({ type: 'sandbox_exit', error: error.message }));
    return id;
  }

  abort() {
    try { this._send({ type: 'abort' }); } catch { /* 进程可能已经没了 */ }
  }

  stop() {
    if (!this.proc) return;
    try { this.proc.stdin.end(); } catch { /* ignore */ }
    try { this.proc.kill('SIGTERM'); } catch { /* ignore */ }
    this.proc = null;
  }
}

/** 简单的池：按话题会话复用，空闲超时回收 */
export function createSandboxPool({ ttlMs = 10 * 60_000 } = {}) {
  const sessions = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [slug, s] of sessions) {
      if (!s.listeners.size && now - s.lastUsed > ttlMs) { s.stop(); sessions.delete(slug); }
    }
  }, 60_000);
  timer.unref?.();

  return {
    get(slug) { return sessions.get(slug) || null; },
    acquire(opts) {
      const existing = sessions.get(opts.sessionId);
      if (existing) { existing.lastUsed = Date.now(); return existing; }
      const s = new SandboxSession(opts);
      sessions.set(opts.sessionId, s);
      return s;
    },
    release(slug) { const s = sessions.get(slug); if (s) { s.stop(); sessions.delete(slug); } },
    stopAll() { for (const s of sessions.values()) s.stop(); sessions.clear(); },
  };
}
