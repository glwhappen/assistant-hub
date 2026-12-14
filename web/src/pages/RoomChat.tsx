import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Send, Loader2, Download, Trash2, Pencil, UserPlus, X } from 'lucide-react';
import { ApiError, lookupRoomPerson, inviteRoomPerson, removeRoomPerson, type RoomPeople, fetchAssistants, roomExportUrl, updateRoom, type ApiAssistant } from '../api';
import { InviteLinkActions, useInviteWords } from './RoomInvite';
import { Avatar } from '../components/Avatar';
import { Blocks } from '../components/Turn';
import { ErrorState } from '../components/ErrorState';

type RoomMsg = { triggeredBy?: string; role: 'user' | 'assistant'; text: string; assistant?: string; createdAt?: number };
type Room = RoomPeople & { canManage: boolean; id: string; name: string; memberSlugs: string[]; members?: any[]; messages?: RoomMsg[] };
type Live = { assistant: string; text: string } | null;

export function RoomChat({ id, onBack }: { id: string; onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language === 'en' ? 'en' : 'zh';
  const [room, setRoom] = useState<Room | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [msgs, setMsgs] = useState<RoomMsg[]>([]);
  const [draft, setDraft] = useState('');
  const [live, setLive] = useState<Live>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const abortRef = useRef<null | (() => void)>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const metaOf = (slug?: string) =>
    room?.members?.find(m => m.slug === slug);
  const memberNames = (room?.memberSlugs || []).map((slug) => metaOf(slug)?.name?.[lng] || slug);

  useEffect(() => {
    let dead = false;
    setInviting(false); setRoom(null); setMsgs([]); setErr(''); setNote('');
    fetch(`/api/rooms/${id}`)
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); return d; })
      .then((d) => { if (dead) return; setRoom(d.room); setMsgs((d.messages || d.room?.messages || []).filter((m: RoomMsg) => m.text)); })
      .catch((e) => { if (!dead) setErr(String(e.message || e)); });
    return () => { dead = true; abortRef.current?.(); };
  }, [id]);

  useEffect(() => {
    const el = listRef.current?.parentElement;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs, live]);

  const send = async () => {
    const text = draft.trim();
    if (!room || !text || busy) return;
    setDraft(''); setErr(''); setNote(''); setBusy(true);
    setMsgs((m) => [...m, { role: 'user', triggeredBy: room.viewerId, text }]);

    const ctrl = new AbortController();
    abortRef.current = () => ctrl.abort();
    let cur: Live = null;
    try {
      const res = await fetch(`/api/rooms/${id}/message`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text }), signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split('\n\n');
        buf = parts.pop() || '';
        for (const chunk of parts) {
          const line = chunk.split('\n').find((l) => l.startsWith('data:'));
          if (!line) continue;
          let ev: any; try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
          if (ev.type === 'start') { cur = { assistant: ev.assistant, text: '' }; setLive(cur); }
          else if (ev.type === 'delta' && cur) { const next: Live = { assistant: cur.assistant, text: cur.text + ev.text }; cur = next; setLive(next); }
          else if (ev.type === 'done' && cur) {
            const speaker = cur.assistant;
            const say = cur.text;
            setMsgs((m) => [...m, { role: 'assistant', assistant: speaker, text: say }]);
            cur = null; setLive(null);
          } else if (ev.type === 'room_end') {
            setNote(t('roomEnd', { reason: t('roomReason_' + ev.reason, { defaultValue: String(ev.reason) }) }));
          } else if (ev.type === 'error') {
            setErr(ev.error);
          }
        }
      }
    } catch (e: any) {
      if (e.name !== 'AbortError') setErr(String(e.message || e));
    } finally {
      setBusy(false); setLive(null);
    }
  };

  return (
    <main className="chat room-chat">
      <header className="chat-head">
        <button className="back-btn" onClick={onBack} aria-label={t('back')}><ArrowLeft size={19} /></button>
        <div className="stack">
          {(room?.memberSlugs || []).slice(0, 3).map((s) => {
            const m = metaOf(s);
            return m ? <Avatar key={s} assistant={m} small /> : null;
          })}
        </div>
        <div className="room-heading">
          <div className="head-title">{room?.name || '…'}</div>
          {room && <div className="head-sub">{t('roomMembers', { n: room.memberSlugs.length })} · {t('roomPeopleCount', { n: room.participants.length + 1 })}</div>}
        </div>
        <div className="chat-head-actions">
          {room?.canManage && <button className="icon-btn" aria-label={t('editRoom')} title={t('editRoom')} onClick={() => setEditingId(room.id)}><Pencil size={16} /></button>}
          {room && <a className="icon-btn" href={roomExportUrl(room.id)} download
            title={t('exportMarkdown')} aria-label={t('exportMarkdown')}><Download size={16} /></a>}
          {room?.canManage && <button className="icon-btn" title={t('deleteRoom')} aria-label={t('deleteRoom')}
            onClick={async () => {
              if (!confirm(t('deleteRoomConfirm'))) return;
              const r = await fetch(`/api/rooms/${id}`, { method: 'DELETE' });
              if (r.ok) onBack();
              else setErr(t('loadFailed') + ' (HTTP ' + r.status + ')');
            }}><Trash2 size={16} /></button>}
        </div>
      </header>

      {room && <div className="room-roster">
        <details>
          <summary>{t('roomRoster')}</summary>
          <div className="room-roster-body">
            <strong>{t('roomAssistants')}</strong>
            <div className="chips">{memberNames.map((name, i) => <span className="chip" key={room.memberSlugs[i]}>{name}</span>)}</div>
            <strong>{t('roomPeople')}</strong>
            <div className="chips">{[room.owner, ...room.participants].map(person => <div className="room-person" key={person.id}>
              <span className="avatar small">{person.username.slice(0, 1).toUpperCase()}</span>
              <span>{person.username}</span>
              {person.id === room.owner.id ? <small>{t('roomOwner')}</small> : room.canManage && <button className="icon-btn"
                disabled={busy || removing} aria-label={t('roomRemovePerson', { name: person.username })}
                title={t('roomRemovePerson', { name: person.username })} onClick={async () => {
                  setRemoving(true); setErr('');
                  try {
                    const participants = await removeRoomPerson(id, person.id);
                    setRoom(r => r?.id === id ? { ...r, participants } : r);
                  } catch (error) { setErr(String(error)); } finally { setRemoving(false); }
                }}><X size={16} /></button>}
            </div>)}</div>
            {!room.participants.length && <p>{t('roomOnlyOwner')}</p>}
          </div>
        </details>
        {room.canManage && <button className="btn room-invite" disabled={busy || removing} onClick={() => setInviting(true)}>
          <UserPlus size={16} />{t('roomInvite')}</button>}
      </div>}
      <div className="messages" role="region" tabIndex={0} aria-label={t('messages')}>
        <div className="messages-inner" ref={listRef}>
          {!room && !err && <div className="empty" role="status">{t('loading')}</div>}
          {room && msgs.length === 0 && !live && !err && <div className="room-empty">
            <div className="room-empty-avatars">{(room?.memberSlugs || []).map((slug) => { const meta = metaOf(slug); return meta ? <Avatar key={slug} assistant={meta} small /> : null; })}</div>
            <h2>{t('roomEmptyTitle')}</h2>
            <p>{t('roomEmpty')}</p>
            <div className="ce-chips">{[
              t('roomPrompt1', { name: memberNames[0] || t('roomName') }),
              t('roomPrompt2', { names: memberNames.slice(0, 2).join(t('listSeparator')) || t('roomName') }),
              t('roomPrompt3', { count: room?.memberSlugs?.length || 0 }),
            ].map((question) => <button key={question} className="ce-chip" onClick={() => { setDraft(question); (document.querySelector('.compose-box textarea') as HTMLTextAreaElement | null)?.focus(); }}>{question}</button>)}</div>
          </div>}
          {msgs.map((m, i) => m.role === 'user'
            ? <div className={((m.triggeredBy ?? 'admin') === room?.viewerId) ? 'mine' : 'room-peer'} key={i}>
                {(m.triggeredBy ?? 'admin') !== room?.viewerId && <b>{[room?.owner, ...(room?.participants || [])]
                  .find(p => p?.id === (m.triggeredBy ?? 'admin'))?.username ?? t('roomFormerMember')}</b>}
                <div className="bubble">{m.text}</div></div>
            : (
              <div className="message" key={i}>
                {metaOf(m.assistant) && <Avatar assistant={metaOf(m.assistant)} small />}
                <div className="message-body">
                  <div className="message-head"><b>{metaOf(m.assistant)?.name?.[lng] || m.assistant}</b></div>
                  <div className="message-text"><Blocks text={m.text} /></div>
                </div>
              </div>
            ))}
          {live && (
            <div className="message">
              {metaOf(live.assistant) && <Avatar assistant={metaOf(live.assistant)} small />}
              <div className="message-body">
                <div className="message-head"><b>{metaOf(live.assistant)?.name?.[lng] || live.assistant}</b></div>
                <div className="message-text">{live.text ? <Blocks text={live.text} /> : <Loader2 size={13} className="spin" />}<span className="caret" /></div>
              </div>
            </div>
          )}
          {note && <div className="room-note">{note}</div>}
          {err && <ErrorState title={t('roomErrorTitle')} description={err} action={t('back')} onAction={onBack} />}
        </div>
      </div>

      <div className="composer">
        <div className="composer-inner">
          <div className="compose-box">
            <textarea
              rows={1}
              value={draft}
              disabled={busy || !room}
              placeholder={t('roomPlaceholder')}
              onChange={(e) => {
                setDraft(e.target.value);
                e.currentTarget.style.height = 'auto';
                e.currentTarget.style.height = Math.min(e.currentTarget.scrollHeight, 140) + 'px';
              }}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
            />
            <div className="compose-foot">
              <span className="hint-inline">{busy ? t('roomThinking') : ''}</span>
              <button className="send" onClick={send} disabled={busy || !room || !draft.trim()} aria-label={t('send')}>
                <Send size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>
      {room?.canManage && inviting && room.id === id && <InviteDialog room={room} onClose={() => setInviting(false)}
        onInvited={participants => { setRoom(r => r?.id === id ? { ...r, participants } : r); setInviting(false); }} />}
      {room?.canManage && room.id === id && editingId === id && <RoomEditor room={room} busy={busy} onClose={() => setEditingId(null)} />}
    </main>
  );
}

function InviteDialog({ room, onClose, onInvited }: {
  room: Room; onClose: () => void; onInvited: (people: RoomPeople['participants']) => void;
}) {
  const { t } = useTranslation();
  const w = useInviteWords();
  const ref = useRef<HTMLDialogElement>(null);
  const [username, setUsername] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { ref.current?.showModal(); }, []);
  const invite = async () => {
    setSaving(true); setError('');
    try {
      const person = await lookupRoomPerson(username.trim());
      if ([room.owner.id, room.viewerId, 'admin'].includes(person.id)) { setError(t('roomAlreadyAccess')); return; }
      if (room.participants.length >= 20 && !room.participants.some(p => p.id === person.id)) {
        setError(t('roomPeopleLimit')); return;
      }
      onInvited(await inviteRoomPerson(room.id, person.username));
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? t('roomUnknownPerson', { name: username })
        : e instanceof ApiError && e.status === 409 ? t('roomEditBusy') : t('loadFailed'));
    } finally { setSaving(false); }
  };
  return <dialog ref={ref} className="modal room-dialog" aria-labelledby="room-invite-title" onClose={onClose}
    onCancel={e => { if (saving) e.preventDefault(); }}>
    <form onSubmit={e => { e.preventDefault(); if (!saving && username.trim()) void invite(); }}>
      <div className="modal-head"><b id="room-invite-title">{t('roomInvite')}</b></div>
      <div className="modal-body"><InviteLinkActions roomId={room.id}/><label className="field"><span className="label">{w.byName}</span>
        <input className="input" value={username} disabled={saving}
          onChange={e => setUsername(e.target.value)} placeholder={t('roomExactName')} /></label>
        {error && <div className="form-error" role="alert">{error}</div>}
      </div>
      <div className="modal-foot"><button type="button" className="btn" disabled={saving} onClick={onClose}>{t('cancel')}</button>
        <button className="btn primary" disabled={saving || !username.trim()}>{t('roomInvite')}</button></div>
    </form>
  </dialog>;
}

function RoomEditor({ room, busy, onClose }: { room: Room; busy: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState(room.name);
  const [picked, setPicked] = useState(room.memberSlugs);
  const [catalog, setCatalog] = useState<ApiAssistant[] | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    let active = true;
    fetchAssistants().then(items => { if (active) setCatalog(items); })
      .catch(e => { if (active) setError(String(e.message || e)); });
    return () => { active = false; el?.close(); };
  }, []);

  const valid = !!catalog?.length && !!name.trim() && [...name.trim()].length <= 40
    && picked.length >= 1 && picked.length <= 6 && !busy && !saving;
  const save = async () => {
    if (!valid) return;
    setSaving(true);
    setError('');
    try {
      const patch: { name?: string; memberSlugs?: string[] } = {};
      if (name.trim() !== room.name) patch.name = name.trim();
      if (picked !== room.memberSlugs) patch.memberSlugs = picked;
      if (Object.keys(patch).length) {
        await updateRoom(room.id, patch);
        window.location.reload();
      } else onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  return <dialog ref={dialog} className="modal room-dialog" aria-labelledby="room-edit-title"
    style={{ margin: 'auto', padding: 0, border: 0, color: 'var(--text)', maxWidth: 'min(400px, calc(100% - 32px))', overflowY: 'auto' }}
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="modal-head"><b id="room-edit-title">{t('editRoom')}</b></div>
      <div className="modal-body">
        <label className="field"><span className="label">{t('roomName')}</span>
          <input className="input" autoFocus value={name} disabled={saving} onChange={event => setName(event.target.value)} />
        </label>
        <div className="field" role="group" aria-labelledby="room-edit-members">
          <div className="label" id="room-edit-members">{t('roomEditMembers')}</div>
          {catalog === null && !error && <div role="status">{t('loading')}</div>}
          {catalog?.length === 0 && <div role="status">{t('roomEditEmpty')}</div>}
          <div className="chips">{catalog?.map(a => {
            const checked = picked.includes(a.slug);
            return <label key={a.slug} className={`chip${checked ? ' on' : ''}`}>
              <input type="checkbox" checked={checked} disabled={saving || (!checked && picked.length >= 6)}
                onChange={() => setPicked(current => checked ? current.filter(s => s !== a.slug) : [...current, a.slug])} />
              {a.name[i18n.language === 'en' ? 'en' : 'zh']}
            </label>;
          })}</div>
        </div>
        {[...name.trim()].length > 40 && <div role="alert">{t('roomEditNameLimit')}</div>}
        {busy && <div role="status">{t('roomEditBusy')}</div>}
        {error && <div role="alert">{error}</div>}
      </div>
      <div className="modal-foot">
        <button type="button" className="btn" disabled={saving} onClick={onClose}>{t('cancel')}</button>
        <button className="btn primary" disabled={!valid}>{t('save')}</button>
      </div>
    </form>
  </dialog>;
}
