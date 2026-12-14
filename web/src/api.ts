/**
 * 与 BFF 通信的唯一入口。
 * 设计原则: 失败就退回假数据（页面永远不白屏），并让调用方知道现在是 live 还是 demo。
 */
export type QuotaPeriod = 'daily' | 'monthly';
export type QuotaBlock = { scope?: 'user' | 'assistant'; period: QuotaPeriod; used: number; limit: number; resetAt: string };
export type PersonalUsage = {
  today: { cost: number; calls: number };
  month: { cost: number; calls: number };
  quota: Record<QuotaPeriod, number | null>;
  resetAt: Record<QuotaPeriod, string>;
};
export const personalUsage = (signal: AbortSignal) => j<PersonalUsage>('/api/usage/mine', { signal, cache: 'no-store' });

export type LocaleText = { zh: string; en: string };

export async function authenticate(mode: 'login' | 'register', password: string, username: string) {
  const response = await fetch(`/api/auth/${mode}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, username: username?.trim() || undefined }),
  });
  if (!response.ok) throw new Error((await response.json()).error || `HTTP ${response.status}`);
}

export type ApiAssistant = {
  slug: string;
  owner?: string;
  owned?: boolean;
  publishedAt?: number | null;
  name: LocaleText;
  role?: LocaleText;
  tagline?: LocaleText;
  avatarSrc?: string;
  model?: string;
  toolCount?: number;
  tools?: string[];
  hasSession?: boolean;
  sandbox?: boolean;
  lastMessage?: string;
  previewUnavailable?: boolean;
  lastAt?: number | null;
  messageCount?: number;
};

export type ChatMessage = { role: 'user' | 'assistant'; text: string; turn?: any };
export type Topic = { id: string; title: string; sessionId: string | null; createdAt: number; updatedAt: number; favorite: boolean; active?: boolean };

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

async function j<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new ApiError(res.status, `${res.status} ${await res.text().catch(() => '')}`);
  return res.json() as Promise<T>;
}

let activityBySlug = new Map<string, number | null | undefined>();

export function assistantLastAt(slug: string) {
  return activityBySlug.get(slug);
}

export async function fetchAssistants(): Promise<ApiAssistant[]> {
  const d = await j<{ assistants: ApiAssistant[] }>('/api/assistants');
  activityBySlug = new Map(d.assistants.map(a => [a.slug, a.lastAt]));
  return d.assistants;
}

export function setPublication(slug: string, published: boolean) {
  return j<{ ok: boolean; publishedAt?: number }>(`/api/assistants/${encodeURIComponent(slug)}/publish`, {
    method: published ? 'POST' : 'DELETE',
  });
}

export type AssistantUsage = Record<string, { calls: number; cost: number }>;
let usageRequest: Promise<AssistantUsage> | undefined;
let usageExpires = 0;

export function fetchAssistantUsage() {
  if (!usageRequest || Date.now() >= usageExpires) {
    usageExpires = Infinity;
    usageRequest = j<{ byAssistant: AssistantUsage }>('/api/usage').then(data => {
      if (!data.byAssistant || typeof data.byAssistant !== 'object' || Array.isArray(data.byAssistant)) throw new Error('Invalid usage response');
      usageExpires = Date.now() + 60_000;
      return data.byAssistant;
    }).catch(error => {
      usageRequest = undefined;
      throw error;
    });
  }
  return usageRequest;
}

export async function fetchHistory(slug: string, topicId?: string): Promise<ChatMessage[]> {
  const d = await j<{ messages: ChatMessage[] }>(`/api/assistants/${slug}/${topicId ? `topics/${encodeURIComponent(topicId)}/messages` : 'history'}`);
  return d.messages;
}

export async function fetchTopics(slug: string): Promise<Topic[]> {
  const d = await j<{ topics: Topic[] }>(`/api/assistants/${slug}/topics`);
  return d.topics;
}

export function topicExportUrl(slug: string, id: string): string {
  return `/api/assistants/${encodeURIComponent(slug)}/topics/${encodeURIComponent(id)}/export.md`;
}

export function roomExportUrl(id: string): string {
  return `/api/rooms/${encodeURIComponent(id)}/export.md`;
}

export async function createTopic(slug: string): Promise<Topic> {
  const d = await j<{ topic: Topic }>(`/api/assistants/${slug}/topics`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  return d.topic;
}

export async function updateTopic(slug: string, id: string, patch: Partial<Pick<Topic, 'title' | 'favorite'>>): Promise<Topic> {
  const d = await j<{ topic: Topic }>(`/api/assistants/${slug}/topics/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
  return d.topic;
}

export async function deleteTopic(slug: string, id: string): Promise<{ activeTopicId: string | null }> {
  return j(`/api/assistants/${slug}/topics/${id}`, { method: 'DELETE' });
}

export async function activateTopic(slug: string, id: string): Promise<void> {
  await j(`/api/assistants/${slug}/topics/${id}/activate`, { method: 'PUT' });
}

/**
 * 发一条消息并消费 SSE。
 * 返回一个 abort 函数，组件卸载时调用。
 */
export function sendMessage(
  slug: string,
  message: string,
  handlers: { onEvent: (ev: any) => void },
  topicId?: string | null,
): () => void {
  const ctrl = new AbortController();
  (async () => {
    try {
      const res = await fetch(`/api/assistants/${slug}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message, ...(topicId ? { topicId } : {}) }),
        signal: ctrl.signal,
      });
      if (res.status === 429) {
        const detail = await res.json();
        if (detail.code === 'quota_exceeded') {
          handlers.onEvent({ ...detail, type: 'quota_exceeded' });
          return;
        }
      }
      if (!res.ok || !res.body) throw new ApiError(res.status, `chat ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (ctrl.signal.aborted || done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const chunk of parts) {
          const line = chunk.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          try {
            const ev = JSON.parse(line.slice(5).trim());
            if (ev.type === 'error') handlers.onEvent({ type: 'error', error: ev.error });
            else handlers.onEvent(ev);
          } catch { /* 忽略坏帧 */ }
        }
      }
    } catch (e: any) {
      if (!ctrl.signal.aborted) handlers.onEvent({ type: 'error', status: e instanceof ApiError ? e.status : undefined, networkError: e instanceof TypeError });
    }
  })();
  return () => ctrl.abort();
}

export type SnapshotMessage = Pick<ChatMessage, 'role' | 'text'>;
export type Snapshot = { assistantName: LocaleText; messages: SnapshotMessage[] };
export type ShareLink = { token: string; url: string; messageCount: number };

export function fetchPreview(slug: string, tid: string) {
  return j<{ messages: SnapshotMessage[]; version?: string }>(
    `/api/assistants/${encodeURIComponent(slug)}/topics/${encodeURIComponent(tid)}/messages`);
}

export function topicShares(slug: string, tid: string) {
  return j<{ shares: ShareLink[] }>(`/api/topics/${encodeURIComponent(tid)}/shares?assistantSlug=${encodeURIComponent(slug)}`);
}

export function publishShare(tid: string, assistantSlug: string, messageIndexes: number[], version: string) {
  return j<ShareLink>(`/api/topics/${encodeURIComponent(tid)}/shares`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assistantSlug, messageIndexes, version }),
  });
}

export function revokeShare(tid: string, token: string) {
  return j<{ ok: boolean }>(`/api/topics/${encodeURIComponent(tid)}/shares/${encodeURIComponent(token)}`, { method: 'DELETE' });
}

export async function fetchSnapshot(token: string, signal: AbortSignal): Promise<Snapshot | null> {
  const r = await fetch(`/api/public/chats/${encodeURIComponent(token)}`, { credentials: 'omit', cache: 'no-store', signal });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

export type ImportResult =
  | { ok: false; errors: string[] }
  | { ok: true; name: string | Partial<LocaleText>; slug: string; slugConflict: boolean;
      model: string; tools: { granted: string[]; rejected: string[] }; needsAuth: string[] };

function definitionRequest(definition: string): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ definition }) };
}

export async function previewImport(definition: string): Promise<ImportResult> {
  const res = await fetch('/api/assistants/import/preview', definitionRequest(definition));
  const data = await res.json();
  if (res.ok || (res.status === 400 && data.ok === false && Array.isArray(data.errors))) return data;
  throw new Error(data.error || `HTTP ${res.status}`);
}

export async function cloneDefinition(definition: string): Promise<string> {
  const data = await j<{ assistant: { slug: string } }>('/api/assistants/clone', definitionRequest(definition));
  return data.assistant.slug;
}

export async function clonePublished(sourceSlug: string) {
  const data = await j<{ assistant: { slug: string } }>('/api/assistants/clone', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sourceSlug }),
  });
  return data.assistant.slug;
}

export type PendingApproval = {
  id: string;
  assistantSlug: string;
  command: string;
  cwd: string;
  expiresAt: number;
};

export function listPendingApprovals(signal?: AbortSignal) {
  return j<PendingApproval[]>('/api/approvals/pending', { cache: 'no-store', signal });
}

export function decideApproval(id: string, decision: 'allow' | 'deny') {
  return j<{ ok: true }>(`/api/approvals/${encodeURIComponent(id)}/decision`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }),
  });
}

export async function updateRoom(id: string, patch: { name?: string; memberSlugs?: string[] }) {
  await j(`/api/rooms/${encodeURIComponent(id)}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
  });
}

export type RoomPerson = { id: string; username: string };
export type RoomPeople = { owner: RoomPerson; participants: RoomPerson[]; viewerId: string };

export function lookupRoomPerson(username: string) {
  return j<RoomPerson>(`/api/users/lookup?username=${encodeURIComponent(username)}`);
}

export async function currentRoomUserId() {
  const identity = await j<{ userId: string }>('/api/auth/me');
  return identity.userId;
}

export function createRoom(name: string, memberSlugs: string[], participantIds: string[]) {
  return j<{ room: { id: string } }>('/api/rooms', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, memberSlugs, participantIds }),
  });
}

export async function inviteRoomPerson(id: string, username: string) {
  const result = await j<{ room: RoomPeople }>(`/api/rooms/${encodeURIComponent(id)}/participants`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usernames: [username] }),
  });
  return result.room.participants;
}

export async function removeRoomPerson(id: string, userId: string) {
  const result = await j<{ room: RoomPeople }>(
    `/api/rooms/${encodeURIComponent(id)}/participants/${encodeURIComponent(userId)}`, { method: 'DELETE' });
  return result.room.participants;
}
