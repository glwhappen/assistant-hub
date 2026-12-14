import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Send, Square, Pencil, Share2, Star, MoreHorizontal, Plus, Search, X, ChevronDown } from 'lucide-react';
import { ApiError, personalUsage, type PersonalUsage, type QuotaBlock, decideApproval, listPendingApprovals, type PendingApproval, fetchPreview, topicExportUrl, topicShares, publishShare, revokeShare, type ShareLink, ChatMessage, Topic, activateTopic, createTopic, deleteTopic, fetchHistory, fetchTopics, sendMessage, updateTopic } from '../api';
import { ApprovalBar } from '../components/ApprovalBar';
import { ChatSearch, useChatSearch } from '../components/ChatSearch';
import { useNavigate } from 'react-router-dom';
import { Profile } from '../components/Profile';
import { Avatar } from '../components/Avatar';
import { AssistantTurn, Mine, PlainAssistant, Turn, ToolPart } from '../components/Turn';
import { ErrorState } from '../components/ErrorState';


async function loadTopicsAndHistory(slug: string, shared: boolean) {
  if (!shared) {
    const [items, messages] = await Promise.all([fetchTopics(slug), fetchHistory(slug)]);
    return { items, selected: items.find(topic => topic.active), messages };
  }
  const items = await fetchTopics(slug);
  const selected = items.find(topic => topic.active);
  const messages = selected ? await fetchHistory(slug, selected.id) : [];
  return { items, selected, messages };
}

function sessionError(error: unknown) {
  return error instanceof ApiError && error.status === 401 ? 'sessionExpired' : 'chatLoadHint';
}

export function LiveChat({ slug, meta: metaProp, onBack, onToast, onEdit, shared = false }: {
  slug: string; meta?: any; onBack: () => void; onToast: (s: string) => void;
  shared?: boolean; onEdit?: (slug: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language === 'en' ? 'en' : 'zh';
  const meta = metaProp;
  const navigate = useNavigate();
  const profileDialog = useRef<HTMLDialogElement>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  useEffect(() => { if (profileOpen) profileDialog.current?.showModal(); }, [profileOpen]);
  const [msgs, setMsgs] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTopicId, setActiveTopicId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState(() => new Map<string | null, string>());
  const draft = drafts.get(activeTopicId) ?? '';
  const editVersion = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  function setDraft(value: string) {
    editVersion.current++;
    setDrafts(previous => {
      const next = new Map(previous);
      if (value) next.set(activeTopicId, value);
      else next.delete(activeTopicId);
      return next;
    });
  }
  function assignInitialDraft(id: string) {
    setDrafts(previous => {
      const pending = previous.get(null);
      if (!pending) return previous;
      const next = new Map(previous);
      next.set(id, pending);
      next.delete(null);
      return next;
    });
  }
  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const fit = () => {
      input.style.height = 'auto';
      input.style.height = input.scrollHeight + 'px';
    };
    fit();
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === input.clientWidth) return;
      width = input.clientWidth;
      fit();
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [draft]);
  const [turn, setTurn] = useState<Turn | null>(null);
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<PersonalUsage>();
  const [usageFailed, setUsageFailed] = useState(false);
  const [rejection, setRejection] = useState<QuotaBlock>();
  useEffect(() => {
    if (!shared) return;
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const value = await personalUsage(controller.signal);
        if (!controller.signal.aborted) {
          setUsage(value); setUsageFailed(false);
        }
      } catch { if (!controller.signal.aborted) setUsageFailed(true); }
      if (!controller.signal.aborted) setRejection(old => old && Date.parse(old.resetAt) > Date.now() ? old : undefined);
    };
    void refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [shared, busy, slug]);

  let block = rejection;
  const summaries = [];
  if (shared && usage) {
    for (const period of ['daily', 'monthly'] as const) {
      const limit = usage.quota[period];
      const used = period === 'daily' ? usage.today.cost : usage.month.cost;
      const warning = limit !== null && used >= limit * 0.8;
      summaries.push({ period, used, limit, warning });
      if (limit === null) continue;
      if (!block && used >= limit) block = { period, used, limit, resetAt: usage.resetAt[period] };
    }
  }
  const money = (n: number) => new Intl.NumberFormat(i18n.language, {
    style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: n > 0 && n < 0.01 ? 6 : 2,
  }).format(n);
  const [err, setErr] = useState('');
  const [failedText, setFailedText] = useState('');
  const [topics, setTopics] = useState<Topic[]>([]);
  const [topicOpen, setTopicOpen] = useState(false);
  const [topicMenuId, setTopicMenuId] = useState<string | null>(null);
  const [topicUnavailable, setTopicUnavailable] = useState(false);
  const [sharing, setSharing] = useState(false);
  const abortRef = useRef<null | (() => void)>(null);
  const chatRef = useRef<HTMLElement>(null);
  const topicTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!topicOpen) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setTopicMenuId(null);
      setTopicOpen(false);
      topicTrigger.current?.focus();
    }
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [topicOpen]);
  const [chatVisible, setChatVisible] = useState(false);
  useEffect(() => {
    const chat = chatRef.current;
    if (!chat || meta?.sandbox !== true) return;
    const observer = new ResizeObserver(() => setChatVisible(chat.getClientRects().length > 0));
    observer.observe(chat);
    return () => observer.disconnect();
  }, [meta?.sandbox]);
  const search = useChatSearch(chatRef, msgs, turn?.text ?? '', slug, activeTopicId);
  const searching = search.query !== null;
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let dead = false;
    setLoading(true); setMsgs([]); setErr(''); setFailedText(''); setTurn(null); setTopicOpen(false); setTopicMenuId(null);
    loadTopicsAndHistory(slug, shared).then(({ items, selected, messages }) => {
      if (dead) return;
      setTopics(items);
      setTopicUnavailable(false);
      setActiveTopicId(selected?.id ?? null);
      setMsgs(messages);
    }).catch(e => { if (!dead) { setTopicUnavailable(true); setErr(sessionError(e)); } })
      .finally(() => { if (!dead) setLoading(false); });
    return () => { dead = true; abortRef.current?.(); };
  }, [slug, shared]);

  useEffect(() => {
    const el = listRef.current?.parentElement;
    if (el && !searching) el.scrollTop = el.scrollHeight;
  }, [msgs, turn, searching]);

  const send = (retryText?: string) => {
    const text = (retryText || draft).trim();
    if (block || !text || busy || loading || topicUnavailable || abortRef.current) return;
    if (!retryText) setDraft('');
    const sentVersion = editVersion.current;
    setErr(''); setFailedText(''); setBusy(true);
    setTurn({ thinking: '', tools: [], text: '' });
    if (!retryText) setMsgs((m) => [...m, { role: 'user', text }]);

    let cur: Turn = { thinking: '', tools: [], text: '' };
    let finished = false;
    const commit = () => {
      finished = true;
      // 必须在这里快照：setMsgs 的回调是延迟执行的，那时 cur 已经被重置成空
      const snap: Turn = { thinking: cur.thinking, tools: cur.tools.map((x) => ({ ...x })), text: cur.text };
      if (snap.text || snap.thinking || snap.tools.length) {
        setMsgs((m) => [...m, { role: 'assistant', text: snap.text, turn: snap }]);
      }
      cur = { thinking: '', tools: [], text: '' };
      setTurn(null);
      abortRef.current = null;
      setBusy(false);
    };

    const abort = sendMessage(slug, text, {
      onEvent: (ev) => {
        if (finished) return;
        if (shared && ev.type === 'start') {
          if (activeTopicId === null) assignInitialDraft(ev.topicId);
          setActiveTopicId(ev.topicId);
        }
        else if (ev.type === 'delta') cur.text += ev.text;
        else if (ev.type === 'thinking_delta') cur.thinking += ev.text;
        else if (ev.type === 'tool_start') cur.tools.push({ id: ev.id, name: ev.name, args: '', argsPreview: '', result: '', status: 'running' });
        else if (ev.type === 'tool_args') {
          const tp = cur.tools[cur.tools.length - 1];
          if (tp) { tp.args += ev.delta; tp.argsPreview = tp.args.slice(0, 48); }
        } else if (ev.type === 'tool_result') {
          const tp = cur.tools.find((x) => x.id === ev.id) || cur.tools[cur.tools.length - 1];
          if (tp) { tp.result = String(ev.result || '').slice(0, 1200); tp.status = ev.isError ? 'error' : 'done'; tp.isError = ev.isError; }
        } else if (ev.type === 'done') {
          if (shared) fetchTopics(slug).then(setTopics).catch(e => setErr(sessionError(e)));
          commit();
        } else if (ev.type === 'quota_exceeded') {
          setRejection(ev);
          if (!retryText && editVersion.current === sentVersion) {
            setDraft(text);
            setMsgs(messages => messages.slice(0, -1));
          } else {
            setFailedText(text);
            setErr('quotaSendFailed');
          }
          commit();
          return;
        } else if (ev.type === 'error') {
          setErr(ev.status === 401 ? 'sessionExpired' : ev.networkError ? 'sendNetworkError' : 'sendRetryHint'); setFailedText(text); commit();
        }
        if (ev.type !== 'done' && ev.type !== 'error') {
          setTurn({ ...cur, tools: cur.tools.map((x) => ({ ...x })) });
        }
      },
    }, shared ? activeTopicId : null);
    abortRef.current = () => {
      abort();
      commit();
    };
  };

  const relativeTime = (ts: number) => {
    const minutes = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (minutes < 1) return t('topicJustNow');
    if (minutes < 60) return t('topicMinutesAgo', { count: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return t('topicHoursAgo', { count: hours });
    return new Date(ts).toLocaleDateString(i18n.language === 'en' ? 'en-US' : 'zh-CN', { month: 'short', day: 'numeric' });
  };
  const changeTopic = async (change: () => Promise<unknown>) => {
    if (busy || loading) return;
    setLoading(true);
    setTopicOpen(false);
    setTopicMenuId(null);
    try {
      await change();
      const { items, selected, messages } = await loadTopicsAndHistory(slug, shared);
      setTopics(items); setActiveTopicId(selected?.id ?? null); setMsgs(messages);
      setTurn(null); setErr(''); setFailedText(''); setTopicUnavailable(false);
    } catch (error) {
      setTopicUnavailable(true);
      setFailedText('');
      setErr(sessionError(error));
    } finally { setLoading(false); }
  };
  const chooseTopic = (id: string) => {
    if (id === activeTopicId && !topicUnavailable) { setTopicOpen(false); return; }
    void changeTopic(() => activateTopic(slug, id));
  };
  const newTopic = () => changeTopic(async () => {
    const created = await createTopic(slug);
    if (activeTopicId === null && topics.length === 0) assignInitialDraft(created.id);
  });
  const renameTopic = async (topic: Topic) => {
    const title = window.prompt(t('topicRenamePrompt'), topic.title);
    if (title == null || !title.trim()) return;
    await updateTopic(slug, topic.id, { title: title.trim() });
    setTopics(await fetchTopics(slug));
  };
  const toggleFavorite = async (topic: Topic) => {
    await updateTopic(slug, topic.id, { favorite: !topic.favorite });
    setTopics(await fetchTopics(slug));
  };
  const removeTopic = async (topic: Topic) => {
    if (!window.confirm(t('topicDeleteConfirm'))) return;
    await changeTopic(async () => {
      await deleteTopic(slug, topic.id);
      setDrafts(previous => {
        const next = new Map(previous);
        next.delete(topic.id);
        return next;
      });
    });
  };
  const showTopicError = (error: Error) => setErr(sessionError(error));
  const currentTopic = topics.find((topic) => topic.id === activeTopicId) || topics.find((topic) => topic.active);

  return (
    <main className="chat" ref={chatRef}>
      <header className="chat-head">
        <button className={shared ? "icon-btn" : "back-btn"} onClick={shared ? () => navigate('/', {state: {fromAssistant: slug}}) : onBack} aria-label={t('back')}><ArrowLeft size={19} /></button>
        {meta && <button className="profile-trigger" aria-label={t('profile')} title={t('profile')}
          onClick={() => setProfileOpen(true)}><Avatar assistant={meta} small /></button>}
        <div className="topic-head-wrap">
          <button ref={topicTrigger} className="topic-trigger" disabled={busy || loading} onClick={() => setTopicOpen((open) => !open)} aria-expanded={topicOpen}>
            <span className="head-title">{currentTopic?.title || t('topicDefault')}</span>
            <ChevronDown size={15} className={`topic-caret${topicOpen ? ' open' : ''}`} />
          </button>
          <div className="head-sub">{shared && meta ? meta.name[lng] : meta ? meta.role[lng] : t('liveMode')}</div>
        </div>
        <div className="chat-head-actions" style={{ marginInlineEnd: 'clamp(0px, (100vw - 767px) * 48, 48px)' }}>
          <button className="icon-btn" disabled={busy || loading} onClick={newTopic} aria-label={t('newTopic')} title={t('newTopic')}><Plus size={17} /></button>
          {!shared && <button className="icon-btn" onClick={() => onEdit?.(slug)} aria-label={t('edit')} title={t('edit')}><Pencil size={16} /></button>}
          {!shared && <button className="icon-btn" disabled={busy || loading || !currentTopic} onClick={() => setSharing(true)} aria-label={t('shareConversation')} title={t('shareConversation')}><Share2 size={16} /></button>}
        </div>
      </header>

      {!shared && meta?.sandbox === true && chatVisible && <SandboxApprovals key={slug} slug={slug} name={meta.name?.[lng] || slug} />}
      {profileOpen && meta && <dialog ref={profileDialog} className="profile-dialog" aria-label={t('profile')}
        onClose={() => setProfileOpen(false)}>
        <button className="icon-btn profile-close" aria-label={t('close')} onClick={() => profileDialog.current?.close()}><X size={17} /></button>
        <Profile assistant={meta} onToast={onToast} showUsage={!shared} onEdit={onEdit}
          onShare={shared ? undefined : id => navigate('/a/' + id)} />
      </dialog>}
      {sharing && currentTopic && <ShareDialog key={currentTopic.id} slug={slug} tid={currentTopic.id} onClose={() => setSharing(false)} />}
      {topicOpen && <div className="topic-panel-mask" onClick={() => setTopicOpen(false)}><section className="topic-panel" onClick={(e) => e.stopPropagation()}>
        <div className="topic-panel-head"><b>{t('topics')}</b><button className="icon-btn" onClick={() => setTopicOpen(false)} aria-label={t('close')}><X size={17} /></button></div>
        <button className="topic-new" onClick={() => {
          setTopicOpen(false); setTopicMenuId(null); search.open(topicTrigger.current);
        }}><Search size={16}/>{t('searchConversation')}</button>
        <div className="topic-list">{topics.map((topic) => <div className={`topic-row${topic.id === activeTopicId ? ' active' : ''}`} key={topic.id}>
          <button className="topic-select" onClick={() => chooseTopic(topic.id)}><Star size={15} fill={topic.favorite ? 'currentColor' : 'none'} /><span><b>{topic.title}</b><small>{relativeTime(topic.updatedAt)}</small></span></button>
          <button className="topic-menu" aria-expanded={topicMenuId === topic.id} onClick={() => setTopicMenuId(topicMenuId === topic.id ? null : topic.id)} aria-label={t('topicMenu')}><MoreHorizontal size={16} /></button>
          {topicMenuId === topic.id && <div className="topic-actions">
            <button onClick={() => { setTopicMenuId(null); renameTopic(topic).catch(showTopicError); }}>{t('topicRename')}</button>
            <button onClick={() => { setTopicMenuId(null); toggleFavorite(topic).catch(showTopicError); }}>{topic.favorite ? t('topicUnfavorite') : t('topicFavorite')}</button>
            <button onClick={() => { setTopicMenuId(null); window.location.assign(topicExportUrl(slug, topic.id)); }}>{t('topicExportMarkdown')}</button>
            <button onClick={() => { setTopicMenuId(null); removeTopic(topic).catch(showTopicError); }}>{t('topicDelete')}</button>
          </div>}
        </div>)}</div>
        <button className="topic-new" onClick={newTopic}><Plus size={16} />{t('newTopic')}</button>
      </section></div>}

      {searching && <ChatSearch search={search} />}
      <div className="messages" role="region" tabIndex={0} aria-label={t('messages')}>
        <div className="messages-inner" ref={listRef}>
          {loading && <div className="empty" role="status">{t('loading')}</div>}
          {!loading && msgs.length === 0 && !turn && !err && (
            <div className="chat-empty">
              {meta?.avatarSrc ? <img src={meta.avatarSrc} alt="" className="ce-avatar" /> : null}
              <h2>{slug === 'general' ? t('openingQuestion') : meta?.name?.[lng] || slug}</h2>
              {slug === 'general' ? <p className="ce-tag">{t('editableStarter')}</p> : meta?.tagline?.[lng] && <p className="ce-tag">{meta.tagline[lng]}</p>}
              <div className="ce-chips">
                {(slug === 'general'
                  ? [t('generalThink'), t('generalRephrase'), t('generalChat')]
                  : [t('ce1'), t('ce2'), t('ce3')]).map((q, index) => (
                  <button key={q} className="ce-chip" onClick={() => {
                    setDraft(q);
                    inputRef.current?.focus();
                  }}>{slug === 'general' ? t(['thinkLabel', 'rephraseLabel', 'chatLabel'][index]) : q}</button>
                ))}
              </div>
            </div>
          )}
          {msgs.map((m, i) => {
            const highlight = { pattern: search.pattern, current: i === search.active };
            if (m.role === 'user') return <Mine key={i} text={m.text} {...highlight} />;
            if (m.turn) return <AssistantTurn key={i} turn={m.turn} meta={meta} streaming={false} {...highlight} />;
            return <PlainAssistant key={i} text={m.text} meta={meta} {...highlight} />;
          })}
          {turn && <AssistantTurn turn={turn} meta={meta} streaming={busy} collapseProcess={shared}
            pattern={search.pattern} current={msgs.length === search.active} />}
          {err === 'quotaSendFailed' && block && <p className="chat-error" role="status">{t(err)}</p>}
          {err && !(err === 'quotaSendFailed' && block) && <ErrorState title={t(failedText ? 'sendFailedTitle' : 'sessionErrorTitle')} description={t(err)}
            action={t(err === 'sessionExpired' ? 'signIn' : failedText ? 'retry' : 'back')}
            onAction={err === 'sessionExpired' ? () => location.reload() : failedText ? () => send(failedText) : onBack} />}
        </div>
      </div>

      <div className="composer">
        <div className="composer-inner">
          {shared && <div role="status" className="personal-quota">
            {usageFailed ? t('loadFailed') : !usage ? t('loading') : summaries.map(({ period, used, limit, warning }) => (
              <span key={period} className={warning ? 'quota-warning' : undefined}>
                {t(warning ? 'personalQuotaWarning' : 'personalQuotaUsage', {
                  period: t(period === 'daily' ? 'quotaToday' : 'quotaMonth'),
                  amount: money(warning && limit !== null ? Math.max(0, limit - used) : used),
                  limit: limit === null ? t('quotaUnlimited') : money(limit),
                })}
              </span>
            ))}
          </div>}
          {block && <div className="import-warning" role="alert">{t(block.period === 'daily' ? 'dailyExhausted' : 'monthlyExhausted', {
            used: money(block.used), limit: money(block.limit), reset: new Date(block.resetAt).toLocaleString(i18n.language, {
              month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
            }),
          })}</div>}
          <div className="compose-box">
            <textarea
              ref={inputRef}
              disabled={loading}
              className="live-draft"
              rows={1}
              value={draft}
              placeholder={meta ? t('placeholder', { name: meta.name[lng] }) : t('placeholderGroup')}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) { e.preventDefault(); send(); } }}
            />
            <div className="compose-foot">
              <button className="send" onClick={() => busy ? abortRef.current?.() : send()} disabled={!busy && (!!block || loading || topicUnavailable || !draft.trim())}
                aria-label={t(busy ? 'stopReply' : 'send')} title={t(busy ? 'stopReply' : 'send')}>
                {busy ? <Square size={15} fill="currentColor" /> : <Send size={15} />}
              </button>
            </div>
          </div>
          <div className="hint">{busy ? t('replyingHint') : t('enterHint')}</div>
        </div>
      </div>
    </main>
  );
}

function SandboxApprovals({ slug, name }: { slug: string; name: string }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<PendingApproval[]>([]);
  const [pollFailed, setPollFailed] = useState(false);
  const [decisionFailed, setDecisionFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  const dismissed = useRef(new Map<string, number>());

  useEffect(() => {
    const controller = new AbortController();
    let polling = false;
    async function poll() {
      if (polling) return;
      polling = true;
      try {
        const rows = await listPendingApprovals(controller.signal);
        if (controller.signal.aborted) return;
        const time = Date.now();
        for (const [id, expiry] of dismissed.current) {
          if (expiry <= time) dismissed.current.delete(id);
        }
        setItems(rows.filter(row => row.assistantSlug === slug && row.expiresAt > time && !dismissed.current.has(row.id))
          .sort((a, b) => a.expiresAt - b.expiresAt));
        setNow(time);
        setPollFailed(false);
      } catch {
        if (!controller.signal.aborted) setPollFailed(true);
      } finally { polling = false; }
    }
    void poll();
    const interval = window.setInterval(poll, 1500);
    return () => { window.clearInterval(interval); controller.abort(); };
  }, [slug]);

  const item = items.find(row => row.expiresAt > now);
  const expiresAt = item?.expiresAt;
  useEffect(() => {
    if (!expiresAt) return;
    const delay = Math.max(0, expiresAt - Date.now());
    const timer = window.setTimeout(() => setNow(Date.now()), delay % 1000 || Math.min(delay, 1000));
    return () => window.clearTimeout(timer);
  }, [expiresAt, now]);

  async function decide(decision: 'allow' | 'deny') {
    if (!item || dismissed.current.has(item.id)) return;
    if (item.expiresAt <= Date.now()) { setNow(Date.now()); return; }
    dismissed.current.set(item.id, item.expiresAt);
    setItems(rows => rows.filter(row => row.id !== item.id));
    setDecisionFailed(false);
    try { await decideApproval(item.id, decision); }
    catch {
      dismissed.current.delete(item.id);
      setDecisionFailed(true);
    }
  }

  return <>
    {pollFailed && <div role="alert">{t('approval.pollFailed')}</div>}
    {decisionFailed && <div role="alert">{t('approval.failed')}</div>}
    {item && <ApprovalBar key={item.id} item={item} name={name} seconds={Math.ceil((item.expiresAt - now) / 1000)} onDecision={decide} />}
  </>;
}

function ShareDialog({ slug, tid, onClose }: { slug: string; tid: string; onClose: () => void }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof fetchPreview>>>();
  const [selected, setSelected] = useState<boolean[]>([]);
  const [links, setLinks] = useState<ShareLink[]>([]);
  const [loadingLinks, setLoadingLinks] = useState(true);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [revision, reload] = useState(0);

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    let active = true;
    setPreview(undefined);
    setNotice('');
    setLoadingLinks(true);
    topicShares(slug, tid).then(({ shares }) => { if (active) setLinks(shares); })
      .catch(() => { if (active) setNotice('loadFailed'); })
      .finally(() => { if (active) setLoadingLinks(false); });
    fetchPreview(slug, tid).then(data => {
      if (active) { setPreview(data); setSelected(data.messages.map(() => true)); }
    }).catch(() => { if (active) setNotice('loadFailed'); });
    return () => { active = false; };
  }, [slug, tid, revision]);

  async function publish() {
    if (!preview?.version || pending) return;
    setPending(true);
    try {
      const indexes = selected.flatMap((checked, i) => checked ? [i] : []);
      const link = await publishShare(tid, slug, indexes, preview.version);
      setLinks(all => [...all, link]);
      setNotice('snapshotPublished');
    } catch (e) {
      setNotice(e instanceof Error && e.message.startsWith('409 ') ? 'snapshotChanged' : 'snapshotFailed');
    } finally { setPending(false); }
  }

  async function revoke(token: string) {
    setPending(true);
    try {
      await revokeShare(tid, token);
      setLinks(all => all.filter(link => link.token !== token));
      setNotice('snapshotRevoked');
    } catch { setNotice('snapshotFailed'); }
    finally { setPending(false); }
  }

  return <dialog ref={dialog} className="modal" style={{ margin: 'auto', color: 'var(--text)', border: '1px solid var(--line)' }}
    aria-labelledby="snapshot-title" onCancel={e => { if (pending) e.preventDefault(); }} onClose={onClose}>
    <header className="modal-head"><b id="snapshot-title">{t('snapshotTitle')}</b>
      <button className="icon-btn" disabled={pending} onClick={onClose} aria-label={t('close')}><X size={17}/></button></header>
    <div className="modal-body" style={{ maxHeight: '65dvh', overflowY: 'auto', overflowWrap: 'anywhere' }}>
      <p>{t('snapshotExplain')}</p>
      {!preview && !notice && <p role="status">{t('loading')}</p>}
      {preview?.messages.length === 0 && <p>{t('snapshotEmpty')}</p>}
      {preview?.messages.map((m, i) => <label key={i} style={{ display: 'block', paddingBlock: 8, whiteSpace: 'pre-wrap' }}>
        <input type="checkbox" checked={!!selected[i]} disabled={pending}
          onChange={() => setSelected(all => all.map((value, index) => index === i ? !value : value))} />
        {' '}<b>{t(m.role === 'user' ? 'me' : 'snapshotAssistant')}</b>{' '}{m.text}
      </label>)}
      {links.map(link => {
        const url = new URL(link.url, location.origin).href;
        return <section key={link.token}><a href={url} target="_blank" rel="noreferrer">{url}</a>
          <div><button className="btn" onClick={async () => {
            try { await navigator.clipboard.writeText(url); setNotice('copied'); }
            catch { setNotice('snapshotCopyFailed'); }
          }}>{t('snapshotCopy')}</button>{' '}
          <button className="btn" disabled={pending} onClick={() => revoke(link.token)}>{t('snapshotRevoke')}</button></div>
        </section>;
      })}
    </div>
    {notice && <div className="modal-body" role="status">{t(notice)}
      {(notice === 'snapshotChanged' || notice === 'loadFailed') && <button className="btn" onClick={() => reload(n => n + 1)}>{t('refresh')}</button>}
    </div>}
    <footer className="modal-foot"><button className="btn primary" disabled={pending || loadingLinks || !preview?.version || !selected.some(Boolean)}
      onClick={publish}>{t('snapshotPublish')}</button></footer>
  </dialog>;
}
