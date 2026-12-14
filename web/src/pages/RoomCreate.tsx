import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError, createRoom, currentRoomUserId, lookupRoomPerson, type RoomPerson } from '../api';
import { X, Loader2 } from 'lucide-react';
import { Assistant } from '../mocks/assistants';

export function RoomCreate({ assistants, onClose, onCreated }: {
  assistants: Assistant[]; onClose: () => void; onCreated: (id: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language === 'en' ? 'en' : 'zh';
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>(assistants.slice(0, 2).map((a) => a.id));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const [people, setPeople] = useState<RoomPerson[]>([]);
  const [username, setUsername] = useState('');
  const [looking, setLooking] = useState(false);
  const add = async () => {
    setLooking(true); setErr('');
    try {
      const [person, viewerId] = await Promise.all([lookupRoomPerson(username.trim()), currentRoomUserId()]);
      if (person.id === viewerId || person.id === 'admin') { setErr(t('roomAlreadyAccess')); return; }
      if (!people.some(p => p.id === person.id)) setPeople([...people, person]);
      setUsername('');
    } catch (error) {
      setErr(error instanceof ApiError && error.status === 404
        ? t('roomUnknownPerson', { name: username }) : t('loadFailed'));
    } finally { setLooking(false); }
  };

  const create = async () => {
    if (!name.trim()) { setErr(t('roomNameRequired')); nameInput.current?.focus(); return; }
    if (!picked.length) { setErr(t('roomMembersRequired')); return; }
    setBusy(true); setErr('');
    try {
      const d = await createRoom(name.trim(), picked, people.map(p => p.id));
      onCreated(d.room.id);
    } catch (e: any) { setErr(String(e.message || e)); setBusy(false); }
  };

  return (
    <dialog ref={dialog} className="modal room-dialog" aria-label={t('newRoom')} onClose={onClose}
      onClick={e => {
        if (e.target !== e.currentTarget) return;
        const bounds = e.currentTarget.getBoundingClientRect();
        if (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom) dialog.current?.close();
      }}
      onKeyDown={e => {
        if (e.key !== 'Tab') return;
        const controls = e.currentTarget.querySelectorAll<HTMLElement>('input:enabled, button:enabled');
        const first = controls[0], last = controls[controls.length - 1];
        if (e.shiftKey && e.target === first) { e.preventDefault(); last?.focus(); }
        if (!e.shiftKey && e.target === last) { e.preventDefault(); first?.focus(); }
      }}>
      <div className="modal-head">
        <b>{t('newRoom')}</b>
        <button className="icon-btn" onClick={() => dialog.current?.close()} aria-label={t('close')}><X size={16} /></button>
      </div>
      <div className="modal-body">
        <div className="field">
          <label className="label" htmlFor="room-name">{t('roomName')}</label>
          <input id="room-name" ref={nameInput} className="input" autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder={t('roomNamePh')} />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <div className="label">{t('roomMembersPick')}</div>
          <div className="chips">
            {assistants.map((a) => (
              <button
                key={a.id}
                disabled={busy || (!picked.includes(a.id) && picked.length >= 6)}
                className={`chip${picked.includes(a.id) ? ' on' : ''}`}
                onClick={() => setPicked((v) => (v.includes(a.id) ? v.filter((x) => x !== a.id) : [...v, a.id]))}
              >
                {picked.includes(a.id) ? '✓ ' : '＋ '}{a.name[lng]}
              </button>
            ))}
          </div>
          <div className="hint">{t('roomMembersHint')}</div>
        </div>
        <div className="field">
          <label className="label" htmlFor="room-username">{t('roomPickPeople')}</label>
          <form className="room-add" onSubmit={e => { e.preventDefault(); if (username.trim() && !looking && people.length < 20) void add(); }}>
            <input id="room-username" className="input" value={username} disabled={busy || looking || people.length >= 20}
              onChange={e => setUsername(e.target.value)} placeholder={t('roomExactName')} />
            <button className="btn" disabled={!username.trim() || looking || busy || people.length >= 20}>{t('roomAdd')}</button>
          </form>
          <div className="chips">{people.map(p => <button key={p.id} className="chip on" disabled={busy || looking}
            aria-label={t('roomRemovePerson', { name: p.username })} onClick={() => setPeople(people.filter(x => x.id !== p.id))}>
            {p.username}<X size={14} /></button>)}</div>
          {!people.length && <div className="hint">{t('roomOnlyMe')}</div>}
        </div>
        {err && <div className="form-error" role="alert">{err}</div>}
      </div>
      <div className="modal-foot">
        <button className="btn" onClick={() => dialog.current?.close()}>{t('cancel')}</button>
        <button className="btn primary" aria-label={t('create')} onClick={create} disabled={busy || looking || !!username.trim()}>
          {busy ? <Loader2 size={14} className="spin" /> : t('create')}
        </button>
      </div>
    </dialog>
  );
}
