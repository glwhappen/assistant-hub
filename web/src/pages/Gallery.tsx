import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError, clonePublished, type Topic } from '../api';
import { RoomChat } from './RoomChat';
import { RoomCreate } from './RoomCreate';
import { ConversationRow } from './MobileList';
import { ArrowLeft, ChevronRight, Send } from 'lucide-react';
import { Avatar } from '../components/Avatar';
import { AssistantTurn, Mine, PlainAssistant, Turn, ToolPart } from '../components/Turn';
import { assistants, type Assistant } from '../mocks/assistants';

const fox = assistants[1]; // 菜谱参谋

const tp = (o: Partial<ToolPart> & { id: string; name: string }): ToolPart => ({
  args: '', argsPreview: '', result: '', status: 'done', ...o,
});

type Case = {
  id: string;
  msgs: ({ role: 'user'; text: string } | { role: 'assistant'; text: string; turn?: Turn })[];
  turn: Turn | null;
  err?: string;
  busy?: boolean;
};

const CASES: Case[] = [
  {
    id: 'empty',
    msgs: [], turn: null,
  },
  {
    id: 'waiting',
    msgs: [{ role: 'user', text: '今晚想吃点带劲的，冰箱里有五花肉和青椒。' }],
    turn: { thinking: '', tools: [], text: '' }, busy: true,
  },
  {
    id: 'thinking',
    msgs: [{ role: 'user', text: '五花肉怎么煸才不腻？' }],
    turn: {
      thinking: '他问的是煸五花肉。关键点是冷锅小火逼油，不能先放油，也不能大火——大火外面焦了里面还腻。要不要提空气炸锅？他说"煸"，说明想用锅，先不给替代方案。',
      tools: [], text: '',
    }, busy: true,
  },
  {
    id: 'tool-running',
    msgs: [{ role: 'user', text: '看看我冰箱清单里还有什么' }],
    turn: {
      thinking: '先读一下购物清单文件。',
      tools: [tp({ id: 't1', name: 'bash', status: 'running', args: '{"command":"cat ./grocery.md"}', argsPreview: 'cat ./grocery.md' })],
      text: '',
    }, busy: true,
  },
  {
    id: 'tool-done',
    msgs: [{ role: 'user', text: '红烧肉要炖多久？' }],
    turn: {
      thinking: '用户要准确时间。之前说过一小时二十分钟，这次只问炖的那段。',
      tools: [tp({ id: 't1', name: 'bash', status: 'done', args: '{"command":"grep 炖 ./recipes/红烧肉.md"}', argsPreview: 'grep 炖 ./recipes/红烧肉.md', result: '小火炖 50 分钟\n大火收汁 8 分钟', ms: 34 })],
      text: '炖 50 分钟，小火，中途别开盖。\n\n收汁再 8 分钟，那步要看着，容易糊。',
    }, busy: true,
  },
  {
    id: 'multi-tools',
    msgs: [{ role: 'user', text: '帮我把这周的菜单排出来' }],
    turn: {
      thinking: '要排一周的菜单，得先知道冰箱有什么，再看之前记过的偏好，最后写文件。',
      tools: [
        tp({ id: 'a', name: 'read', args: '{"path":"./pantry.md"}', argsPreview: './pantry.md', result: '五花肉 500g、鸡蛋 6 个、青椒 3 个、豆腐 1 盒', ms: 12 }),
        tp({ id: 'b', name: 'bash', args: '{"command":"ls ./recipes"}', argsPreview: 'ls ./recipes', result: '红烧肉.md\n青椒炒蛋.md\n麻婆豆腐.md', ms: 8 }),
        tp({ id: 'c', name: 'bash', args: '{"command":"cat ./prefs.json"}', argsPreview: 'cat ./prefs.json', result: 'Error: ENOENT: no such file or directory', status: 'error', isError: true, ms: 5 }),
        tp({ id: 'd', name: 'write', args: '{"path":"./week-menu.md"}', argsPreview: './week-menu.md', result: 'written 412 bytes', ms: 15 }),
      ] as any,
      text: '排好了，写在 `./week-menu.md`。\n\n- 周一：红烧肉（正好清掉五花肉）\n- 周二：青椒炒蛋\n- 周三：麻婆豆腐（豆腐再放就坏了）\n\n偏好文件没找到，我按「不辣、少油」默认排的，不对你说一声我重排。',
    }, busy: true,
  },
  {
    id: 'tool-error',
    msgs: [{ role: 'user', text: '算一下 3 个人的量' }],
    turn: {
      thinking: '直接算就行，不需要工具。但用户提到过要写进清单，先试试更新文件。',
      tools: [tp({ id: 'x', name: 'write', args: '{"path":"./grocery.md"}', argsPreview: './grocery.md', result: 'Error: EACCES: permission denied', status: 'error', isError: true, ms: 6 })],
      text: '按三个人的量：五花肉 900g、青椒 5 个、冰糖 70g。\n\n想写进清单但文件没权限，你自己加一下吧。',
    }, busy: true,
  },
  {
    id: 'rich',
    msgs: [{
      role: 'assistant',
      text: '先说结论：**糖色是这道菜唯一的技术点**，其余都是时间。\n\n- 五花肉切 `3mm`，越薄越好\n- 冷锅下肉，小火煸 8 分钟\n- 糖色炒到枣红**立刻**下肉\n\n想批量做的话，把参数记下来：\n\n```\n肉 500g : 冰糖 40g : 盐 3g\n每多一人，肉 +300g，冰糖 +15g\n```\n\n盐一定最后放，早了出水。',
    }],
    turn: null,
  },
  {
    id: 'long',
    msgs: [
      { role: 'user', text: 'nginx 一直 502，重启也没用。' },
      { role: 'assistant', text: '先别看 nginx，**502 是上游挂了**。重启只会把连接掐一遍，上游还是那个上游。' },
      { role: 'user', text: '日志里全是 upstream timed out。' },
      { role: 'assistant', text: '两个可能：后端卡住，或并发被占满。先看进程。' },
      { role: 'user', text: 'php-fpm 有 50 个，但 CPU 只有 30%。' },
      { role: 'assistant', text: 'CPU 低、进程满 —— 典型在等 IO。八成是慢查询把 worker 堵了。\n\n- 看 slowlog\n- 看 MySQL processlist\n- 别急着调 max_children' },
      { role: 'user', text: '订单表那个查询没索引？' },
      { role: 'assistant', text: '`orders(status, created_at)` 上没有联合索引，只能全表扫。先加索引再调 fpm，顺序别反。' },
      { role: 'user', text: '加了，502 没了。fpm 要调大吗？' },
      { role: 'assistant', text: '先别调。看 `max children reached` 还涨不涨，不涨说明问题一直是那条 SQL。' },
      { role: 'user', text: '那我之前那次重启是不是白干了。' },
      { role: 'assistant', text: '也不算。下次遇到 502 记住顺序：上游日志 → 后端进程 → 慢查询，三步覆盖九成。' },
    ],
    turn: null,
  },
  {
    id: 'error',
    msgs: [{ role: 'user', text: '帮我看看这周吃什么' }],
    turn: null,
    err: '创建会话失败: pi-web 502: upstream timed out',
  },
];

export function Gallery({ onBack }: { onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language === 'en' ? 'en' : 'zh';
  const [sel, setSel] = useState('multi-tools');
  const [narrow, setNarrow] = useState(false);
  const cur = CASES.find((c) => c.id === sel)!;

  return (
    <div className="gallery">
      <aside className="g-head">
        <button className="icon-btn" onClick={onBack} aria-label={t('back')}><ArrowLeft size={18} /></button>
        <div>
          <div className="head-title">{t('galleryTitle')}</div>
          <div className="head-sub">{t('gallerySubtitle')}</div>
        </div>
      </aside>

      <div className="g-body">
        <nav className="g-list">
          {CASES.map((c) => (
            <button key={c.id} className={`g-item${c.id === sel ? ' on' : ''}`} onClick={() => setSel(c.id)}>
              <b>{t('case_' + c.id)}</b>
              <small>{t('desc_' + c.id)}</small>
            </button>
          ))}
          <div className="g-toggles">
            <button className={`chip${narrow ? ' on' : ''}`} onClick={() => setNarrow(!narrow)}>
              {t(narrow ? 'mobileWidth' : 'desktopWidth')}
            </button>
          </div>
        </nav>

        <div className="g-stage">
          <div className={`g-frame${narrow ? ' narrow' : ''}`}>
            <div className="chat">
              <header className="chat-head">
                <button className="back-btn" aria-label={t('back')}><ArrowLeft size={19} /></button>
                <Avatar assistant={fox} small />
                <div>
                  <div className="head-title">{fox.name[lng]}</div>
                  <div className="head-sub">{fox.role[lng]}</div>
                </div>
                <span className="transport t-http" style={{ marginLeft: 'auto' }}>{t('galleryState')}</span>
              </header>

              <div className="messages" role="region" tabIndex={0} aria-label={t('messages')}>
                <div className="messages-inner">
                  {cur.msgs.length === 0 && !cur.turn && !cur.err && <div className="empty">{t('noMessages')}</div>}
                  {cur.msgs.map((m, i) => m.role === 'user'
                    ? <Mine key={i} text={m.text} />
                    : m.turn
                      ? <AssistantTurn key={i} turn={m.turn} meta={fox} streaming={false} />
                      : <PlainAssistant key={i} text={m.text} meta={fox} />)}
                  {cur.turn && <AssistantTurn turn={cur.turn} meta={fox} streaming={!!cur.busy} />}
                  {cur.err && <div className="empty" style={{ color: '#fa5151' }}>{cur.err}</div>}
                </div>
              </div>

              <div className="composer">
                <div className="composer-inner">
                  <div className="compose-box">
                    <textarea rows={1} placeholder={t('placeholder', { name: fox.name[lng] })} disabled={cur.busy} />
                    <div className="compose-foot">
                      <button aria-label={t('mention')} className="chip">@</button>
                      <button className="send" disabled={cur.busy} aria-label={t('send')}><Send size={15} /></button>
                    </div>
                  </div>
                  <div className="hint" style={{ paddingBottom: 6 }}>{cur.busy ? t('inputBusy') : t('enterHint')}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function activityDate(timestamp?: number) {
  if (typeof timestamp !== 'number' || timestamp <= 0) return null;
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date : null;
}

function PublishedAssistants({ assistants, failed, onRetry, onOpen, onCreated }: {
  assistants: (Assistant & { owned?: boolean; publishedAt?: number | null })[]; onCreated: (slug: string) => void; failed: boolean; onRetry: () => void; onOpen: (slug: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language === 'en' ? 'en' : 'zh';
  const { pathname, state } = useLocation();
  const returnButton = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [rooms, setRooms] = useState<{id: string; name: string; lastMessage?: {text: string; createdAt?: number}}[] | null>(null);
  const [roomError, setRoomError] = useState('');
  const [retry, setRetry] = useState(0);
  const [cloning, setCloning] = useState(false);
  const [cloneError, setCloneError] = useState('');
  const clone = async (slug: string) => {
    setCloning(true);
    setCloneError('');
    try { onCreated(await clonePublished(slug)); }
    catch (error) { setCloneError(String(error)); }
    finally { setCloning(false); }
  };
  const roomId = pathname.match(/^\/room\/([^/]+)\/?$/)?.[1];
  useEffect(() => {
    if (roomId) return;
    const controller = new AbortController();
    setRooms(null);
    setRoomError('');
    fetch('/api/rooms', {signal: controller.signal}).then(async response => {
      if (!response.ok) throw new ApiError(response.status, response.statusText);
      const data = await response.json();
      if (!Array.isArray(data.rooms)) throw new Error(t('loadFailed'));
      if (!controller.signal.aborted) setRooms(data.rooms);
    }).catch(error => { if (!controller.signal.aborted) setRoomError(error instanceof ApiError && error.status === 401 ? 'sessionExpired' : 'roomsLoadFailed'); });
    return () => controller.abort();
  }, [roomId, retry, t]);
  const catalogIds = JSON.stringify(assistants.map(a => a.id));
  const [recent, setRecent] = useState<{slug: string; topic: Topic}[]>([]);
  const [recentStatus, setRecentStatus] = useState<'loading' | 'ready' | 'failed' | 'expired'>('loading');
  useEffect(() => {
    if (roomId || failed) return;
    const controller = new AbortController();
    setRecent([]);
    setRecentStatus('loading');
    const ids: string[] = JSON.parse(catalogIds);
    const found: {slug: string; topic: Topic}[] = [];
    let incomplete = false;
    async function load() {
      while (ids.length && !controller.signal.aborted) {
        const slug = ids.shift();
        if (!slug) break;
        try {
          const response = await fetch('/api/assistants/' + encodeURIComponent(slug) + '/topics', {signal: controller.signal});
          if (response.status === 401 && !controller.signal.aborted) {
            controller.abort();
            setRecentStatus('expired');
            return;
          }
          if (!response.ok) throw new ApiError(response.status, response.statusText);
          const {topics}: {topics: Topic[]} = await response.json();
          const topic = topics.find(item => item.active && item.sessionId);
          if (topic) found.push({slug, topic});
        } catch { incomplete = true; }
      }
    }
    Promise.all(Array.from({length: Math.min(ids.length, 4)}, load)).then(() => {
      if (controller.signal.aborted) return;
      setRecent(found.sort((a, b) => b.topic.updatedAt - a.topic.updatedAt));
      setRecentStatus(incomplete ? 'failed' : 'ready');
    });
    return () => controller.abort();
  }, [catalogIds, roomId, failed, retry]);
  useEffect(() => {
    if (recentStatus !== 'loading' && document.activeElement === document.body) {
      returnButton.current?.focus();
    }
  }, [recentStatus, state]);
  const date = new Intl.DateTimeFormat(i18n.language, {month: 'short', day: 'numeric'});
  const openRoom = (id: string) => { setCreating(false); navigate('/room/' + encodeURIComponent(id)); };
  if (roomId) return <div className="app is-chat published-room"><RoomChat key={roomId} id={roomId} onBack={() => navigate('/')} /></div>;
  if (recentStatus === 'expired') return <div role="alert"><p>{t('sessionExpired')}</p>
    <button className="btn" onClick={() => window.location.reload()}>{t('signIn')}</button></div>;
  if (failed) return <div role="alert"><p>{t('loadFailed')}</p><button className="btn" onClick={onRetry}>{t('refresh')}</button></div>;

  const available = assistants.filter(a => !recent.some(row => row.slug === a.id));
  available.sort((a, b) => Number(b.id === 'general') - Number(a.id === 'general'));
  return <section className="chat-catalog">
    {recentStatus === 'loading' && <p role="status">{t('loading')}</p>}
    {recentStatus === 'failed' && <p role="alert">{t('recentFailed')} <button className="btn" onClick={() => setRetry(n => n + 1)}>{t('refresh')}</button></p>}
    {recent.length > 0 && <section>
      <h2>{t('resumeChat')}</h2>
      {recent.map(({slug, topic}) => {
        const assistant = assistants.find(a => a.id === slug);
        const updated = activityDate(topic.updatedAt);
        if (!assistant) return null;
        return <button key={slug} data-returned={state?.fromAssistant === slug || undefined} ref={state?.fromAssistant === slug ? returnButton : undefined} className="published-card" onClick={() => onOpen(slug)}>
          <Avatar assistant={assistant} /><span className="catalog-copy"><b>{topic.title || assistant.name[lng]}</b>
            <small>{assistant.name[lng]}</small></span>
          {updated && <time dateTime={updated.toISOString()}>
            {date.format(updated)}
          </time>}
          <ChevronRight size={16} aria-hidden="true" />
        </button>;
      })}
    </section>}
    {(available.length > 0 || assistants.length === 0) && <section>
      <h2>{t('startChat')}</h2>
      {assistants.length === 0 && <p>{t('noAssignedAssistants')}</p>}
      {available.map(a => <button key={a.id} data-returned={state?.fromAssistant === a.id || undefined} ref={state?.fromAssistant === a.id ? returnButton : undefined} className="published-card" onClick={() => onOpen(a.id)}>
        <Avatar assistant={a} /><span className="catalog-copy"><b>{a.name[lng]}</b><small>{a.tagline[lng]}</small></span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>)}
    </section>}
    <h2>{t('groups')}</h2>
    <button className="btn" onClick={() => setCreating(true)}>{t('newRoom')}</button>
    {roomError ? <div role="alert">{t(roomError)} <button className="btn" onClick={() => setRetry(n => n + 1)}>{t('refresh')}</button></div>
      : rooms === null ? <p role="status">{t('loading')}</p>
      : rooms.length === 0 ? <p>{t('noRooms')}</p>
      : rooms.map(room => {
          const last = room.lastMessage;
          const updated = activityDate(last?.createdAt);
          return <ConversationRow key={room.id} active={false} onPick={openRoom} c={{
            id: room.id, name: {zh: room.name, en: room.name},
            preview: {zh: last?.text || '', en: last?.text || ''},
            time: updated ? date.format(updated) : undefined,
          }} />;
        })}

    <details className="catalog-management"><summary>{t('manageAssistants')}</summary>
      <button className="btn" onClick={() => navigate('/create')}>{t('createAssistant')}</button>
      {cloneError && <p role="alert">{cloneError}</p>}
      {assistants.filter(a => a.owned || a.publishedAt != null).map(a => <div key={a.id}>
        <b>{a.name[lng]}</b>
        {a.owned && <button className="btn" onClick={() => navigate('/edit/' + a.id)}>{t('editAssistant')}</button>}
        {a.publishedAt != null && <button className="btn" disabled={cloning} onClick={() => clone(a.id)}>{t('cloneToMine')}</button>}
      </div>)}
    </details>
    {creating && <RoomCreate assistants={assistants.filter(a => a.publishedAt != null)} onClose={() => setCreating(false)} onCreated={openRoom} />}
  </section>;
}

Gallery.Published = PublishedAssistants;
