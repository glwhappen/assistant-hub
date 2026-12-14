import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useEffect, useState } from 'react';
import { ApiAssistant, ApiError, fetchAssistants } from '../api';
import { assistants as mockAssistants, Assistant } from '../mocks/assistants';
import { conversations as mockConversations } from '../mocks/conversations';

/**
 * 唯一的数据入口。
 *
 * 重要（踩过）：以前接口失败会**静默退回 mock 数据**，结果未登录/断网时用户看到的是一整套
 * 像真的一样的假对话（假助手、假历史、写死的模型名）。那比白屏更糟——用户会以为是真的。
 * 现在的规则：失败就失败，页面明确报错；mock 只在显式 `?demo=1` 时启用（用于截图/演示）。
 */
function relTime(t: TFunction, ts?: number | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  const diff = Date.now() - d.getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return t('topicJustNow');
  if (m < 60) return t('topicMinutesAgo', { count: m });
  const h = Math.floor(m / 60);
  if (h < 24) return t('topicHoursAgo', { count: h });
  const day = Math.floor(h / 24);
  if (day === 1) return t('yesterday');
  if (day < 7) return t('daysAgo', { count: day });
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export type ConvRow = {
  id: string;
  kind: 'assistant' | 'group';
  assistant?: Assistant;
  name?: { zh: string; en: string };
  preview: { zh: string; en: string };
  time: string;
  online?: boolean;
  unread?: number;
};

export function toAssistant(a: ApiAssistant, idx: number): Assistant & { sandbox?: boolean; owned?: boolean; publishedAt?: number | null } {
  const colors = ['a1', 'a2', 'a3', 'a4'];
  return {
    owned: a.owned,
    publishedAt: a.publishedAt,
    id: a.slug,
    avatar: (a.name?.zh || a.slug).slice(0, 1),
    avatarSrc: a.avatarSrc,
    className: colors[idx % colors.length],
    name: a.name,
    role: a.role || { zh: '', en: '' },
    tagline: a.tagline || { zh: '', en: '' },
    model: a.model || '',
    skills: [],
    sandbox: a.sandbox,
  };
}

const demoMode = () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('demo') === '1';

export function useData() {
  const { t } = useTranslation();
  const [tick, setTick] = useState(0);
  const reload = () => setTick((t) => t + 1);
  const [live, setLive] = useState<ApiAssistant[] | null>(null);
  const [rooms, setRooms] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userCatalog, setUserCatalog] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const demo = demoMode();

  useEffect(() => {
    let dead = false;
    setLoading(true); setError(null); setForbidden(false);
    async function load() {
      const response = await fetch('/api/auth/me');
      if (!response.ok) throw new ApiError(response.status, `HTTP ${response.status}`);
      const { role } = await response.json();
      const user = role === 'user';
      if (!dead) setUserCatalog(user);
      if (demo && !user) return [null, { rooms: [] }] as const;
      return Promise.all([
        fetchAssistants(),
        user ? { rooms: [] } : fetch('/api/rooms').then(r => {
          if (!r.ok) throw new ApiError(r.status, `HTTP ${r.status}`);
          return r.json();
        }),
      ]);
    }
    load().then(([a, r]) => {
        if (dead) return;
        setLive(a);
        setRooms(Array.isArray(r.rooms) ? r.rooms : []);
        setLoading(false);
      })
      .catch((e) => {
        if (dead) return;
        setLive(null);
        setRooms([]);
        setLoading(false);
        setForbidden(e instanceof ApiError && e.status === 403);
        setError(String((e as Error)?.message || e));
      });
    return () => { dead = true; };
  }, [tick, demo]);

  // 只有显式 demo 或接口真的没数据时才用 mock（后者用于纯演示环境）
  const useMock = demo && !userCatalog;
  const assistants: ReturnType<typeof toAssistant>[] = useMock ? mockAssistants : (live || []).map(toAssistant);

  const groups = rooms.length
    ? rooms.map((r: any) => ({
        id: r.id,
        kind: 'group' as const,
        name: { zh: r.name, en: r.name },
        preview: r.lastMessage?.text
          ? { zh: String(r.lastMessage.text).slice(0, 80), en: String(r.lastMessage.text).slice(0, 80) }
          : { zh: t('groupPreview', { lng: 'zh-CN', count: r.memberSlugs?.length || 0 }), en: t('groupPreview', { lng: 'en', count: r.memberSlugs?.length || 0 }) },
        time: relTime(t, r.updatedAt),
      }))
    : (useMock ? mockConversations.filter((c: any) => c.kind === 'group') : []);

  const conversations: ConvRow[] = useMock
    ? (mockConversations as unknown as ConvRow[])
    : ([
        ...(live || []).map((a, i) => ({
          id: a.slug,
          kind: 'assistant' as const,
          lastAt: a.lastAt,
          assistant: toAssistant(a, i),
          preview: a.previewUnavailable
            ? { zh: t('previewUnavailable', { lng: 'zh-CN' }), en: t('previewUnavailable', { lng: 'en' }) }
            : a.lastMessage
            ? { zh: a.lastMessage, en: a.lastMessage }
            : (a.tagline || { zh: t('noHistory', { lng: 'zh-CN' }), en: t('noHistory', { lng: 'en' }) }),
          time: relTime(t, a.lastAt),
          online: a.hasSession,
        })).sort((a, b) => {
          if (a.lastAt == null) return b.lastAt == null ? 0 : 1;
          if (b.lastAt == null) return -1;
          return b.lastAt - a.lastAt;
        }),
        ...groups,
      ] as ConvRow[]);

  return { assistants, conversations, live: Boolean(live) && !useMock, failed: Boolean(error), loading, error, forbidden, reload };
}
