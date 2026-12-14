import { useEffect } from 'react';
import { useMemo, useState } from 'react';
import { Search, Sun, Moon, Plus, Plug, Settings as Cog } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../components/Avatar';
const text = (v: { zh: string; en: string }, lng: string) => v[lng === 'en' ? 'en' : 'zh'];
function Row({ c, active, onPick }: { c: any; active: boolean; onPick: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const a = c.assistant;
  return (
    <button className={`conversation ${active ? 'active' : ''}`} onClick={() => onPick(c.id)}>
      {a ? (
        <Avatar assistant={a} />
      ) : (
        <span className="avatar img">
          <img src="/avatars/group.svg" alt={t('groupName')} />
        </span>
      )}
      <span className="row-body">
        <span className="row-top">
          <span className="row-name">{a ? text(a.name, i18n.language) : text(c.name, i18n.language)}</span>
          {c.time ? <span className="row-time">{c.time}</span> : null}
        </span>
        <span className="row-desc">{text(c.preview, i18n.language)}</span>
      </span>
    </button>
  );
}
export function Sidebar({
  active,
  onPick,
  theme,
  setTheme,
  onOpenCaps,
  onOpenCreate,
  onOpenSettings,
  onNewRoom,
  conversations,
}: {
  active: string;
  onPick: (id: string) => void;
  theme: string;
  setTheme: (x: string) => void;
  onOpenCaps?: () => void;
  onOpenCreate?: () => void;
  onOpenSettings?: () => void;
  onNewRoom?: () => void;
  conversations: any[];
}) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<{
    query: string;
    results: { slug: string; index: number; assistantName: string; text: string }[];
    failed: boolean;
  } | null>(null);
  const filtered = useMemo(
    () =>
      conversations.filter((c: any) =>
        text(c.kind === 'group' ? c.name : c.assistant?.name || { zh: '', en: '' }, i18n.language)
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      ),
    [query, i18n.language, conversations],
  );
  const term = query.trim();
  const hasSearch = term.length >= 2;
  useEffect(() => {
    if (!hasSearch) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(term)}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(String(response.status));
        const results = await response.json();
        if (!Array.isArray(results)) throw new TypeError();
        if (!controller.signal.aborted) setSearch({ query: term, results, failed: false });
      } catch {
        if (!controller.signal.aborted) setSearch({ query: term, results: [], failed: true });
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [hasSearch, term]);
  return (
    <aside className="sidebar">
      <div className="side-head">
        <span className="brand">{t('brand')}</span>
        <button
          className="icon-btn"
          onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          aria-label={t('theme')}
        >
          {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <button className="icon-btn" aria-label={t('settings')} onClick={onOpenSettings}>
          <Cog size={17} />
        </button>
        <button className="icon-btn" aria-label={t('capabilities')} onClick={onOpenCaps}>
          <Plug size={17} />
        </button>
        <button className="icon-btn" aria-label={t('newAssistant')} onClick={onOpenCreate}>
          <Plus size={18} />
        </button>
      </div>
      <label className="search">
        <Search size={15} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('search')} />
      </label>
      <div className="conv-list">
        {filtered.length === 0 && !hasSearch ? (
          <div className="empty">{t(term ? 'noResults' : 'noConversations')}</div>
        ) : (
          <>
            <div className="group-label">{t('myAssistants')}</div>
            {filtered
              .filter((c) => c.kind === 'assistant')
              .map((c) => (
                <Row key={c.id} c={c} active={active === c.id} onPick={onPick} />
              ))}
            {hasSearch && (
              <>
                <div className="group-label">{t('searchMessages')}</div>
                {search?.query !== term ? (
                  <div className="empty" role="status">
                    {t('loading')}
                  </div>
                ) : search.failed ? (
                  <div className="empty" role="alert">
                    {t('searchError')}
                  </div>
                ) : search.results.length === 0 ? (
                  <div className="empty">{t('noResults')}</div>
                ) : (
                  search.results.map((r) => (
                    <button
                      className="search-result"
                      key={`${r.slug}-${r.index}`}
                      onClick={() => onPick(r.slug)}
                    >
                      <b>{r.assistantName}</b>
                      <span>{r.text}</span>
                    </button>
                  ))
                )}
              </>
            )}
            <div className="group-label group-label-row">
              <span>{t('groups')}</span>
              <button className="mini-add" onClick={onNewRoom} aria-label={t('newRoom')}>
                ＋
              </button>
            </div>
            {filtered
              .filter((c) => c.kind === 'group')
              .map((c) => (
                <Row key={c.id} c={c} active={active === c.id} onPick={onPick} />
              ))}
          </>
        )}
      </div>
      <div className="me-foot">
        <span className="me-avatar">{t('meShort')}</span>
        <div>
          <div className="me-name">{t('me')}</div>
          <div className="me-status">{t('online')}</div>
        </div>
      </div>
    </aside>
  );
}
