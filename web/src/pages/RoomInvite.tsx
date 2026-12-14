import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Users } from 'lucide-react';

const words = {
  zh: {
    title: '群聊邀请', copy: '复制邀请链接', rule: '链接限一人使用，24 小时有效。生成新链接会替换旧链接。',
    renew: '生成新链接', active: '已有有效链接。要替换它，请点击「生成新链接」。', revoke: '撤销当前链接', revokedDone: '当前链接已撤销。', copied: '已复制，可以转发给朋友。',
    manual: '请长按或选中下方链接复制。', history: '加入后，你可以看到群里已有的聊天记录。',
    join: '加入群聊', member: '你已在这个群聊中。', open: '进入群聊', invalid: '链接无效或已过期，请索取新邀请。',
    expired: '邀请已过期，请索取新链接。', used: '邀请已被使用，请索取新链接。', revoked: '邀请已撤销，请索取新链接。',
    busy: '群聊正在回复，请稍后重试。', full: '群聊人数已满。', byName: '按用户名邀请', failure: '请求失败，请重试。',
  },
  en: {
    title: 'Room invitation', copy: 'Copy invite link', rule: 'One person can join within 24 hours. A new link replaces the previous one.',
    renew: 'Generate new link', active: 'An active link already exists. Select “Generate new link” to replace it.', revoke: 'Revoke current link', revokedDone: 'Current link revoked.', copied: 'Link copied. Share it with a friend.',
    manual: 'Select or press and hold the link below to copy it.', history: 'After joining, you can read earlier messages in this room.',
    join: 'Join room', member: 'You already have access to this room.', open: 'Open room', invalid: 'Invalid or expired link. Ask for a new invitation.',
    expired: 'Invitation expired. Ask for a new link.', used: 'Invitation already used. Ask for a new link.', revoked: 'Invitation revoked. Ask for a new link.',
    busy: 'A reply is in progress. Try again shortly.', full: 'This room is full.', byName: 'Invite by username', failure: 'Request failed. Please try again.',
  },
};
export function useInviteWords() {
  return words[useTranslation().i18n.language.startsWith('en') ? 'en' : 'zh'];
}

export function RoomInvite({ fragment, onJoined, onBack }: {
  fragment: string; onJoined: (id: string) => void; onBack: () => void;
}) {
  const w = useInviteWords();
  const { t } = useTranslation();
  const [preview, setPreview] = useState<{ name: string; member: boolean } | null>(null);
  const [error, setError] = useState<keyof typeof words.en | null>(null);
  const [joining, setJoining] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [roomId, token] = fragment.slice(1).split('.');
  const body = JSON.stringify({ roomId, token });

  async function request(action: 'preview' | 'join', signal?: AbortSignal) {
    const r = await fetch('/api/rooms/invite/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal,
    });
    if (r.status === 401) { location.reload(); throw new Error(); }
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    return data;
  }
  function report(e: unknown) {
    const code = e instanceof Error ? e.message : '';
    setError(['invalid','used','revoked','expired','busy','full'].includes(code) ? code as keyof typeof words.en : 'failure');
  }
  useEffect(() => {
    const ctrl = new AbortController();
    setError(null);
    request('preview', ctrl.signal).then(data => { if (!ctrl.signal.aborted) setPreview(data); })
      .catch(e => { if (!ctrl.signal.aborted) report(e); });
    return () => ctrl.abort();
  }, [body, attempt]);
  async function join() {
    setJoining(true); setError(null);
    try { onJoined((await request('join')).roomId); }
    catch (e) { report(e); setPreview(null); }
    finally { setJoining(false); }
  }
  return <main className="app-loadfail room-invite-page"><section className="alf-card">
    <Users size={30} aria-hidden="true" />
    <h1>{w.title}</h1>
    {error ? <p role="alert">{w[error]}</p> : preview ? <>
      <h2>{preview.name}</h2><p>{preview.member ? w.member : w.history}</p>
      <button className="btn primary" onClick={join} disabled={joining}>{preview.member ? w.open : w.join}</button>
    </> : <p role="status">{t('loading')}</p>}
    {error && ['busy','full','failure'].includes(error) && <button className="btn" onClick={()=>setAttempt(a=>a+1)}>{t('retry')}</button>}
    <button className="btn" onClick={onBack} disabled={joining}>{t('backHome')}</button>
  </section></main>;
}

export function InviteLinkActions({ roomId }: { roomId: string }) {
  const w = useInviteWords();
  const [link, setLink] = useState('');
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<keyof typeof words.en | null>(null);
  async function change(method: 'POST' | 'DELETE', keepCurrent = false) {
    const r = await fetch('/api/rooms/' + roomId + '/invite-link', {
      method, ...(method === 'POST' && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ keepCurrent }) }),
    });
    if (r.status === 409) throw new Error((await r.json()).error === 'active_invite' ? 'active' : 'busy');
    if (!r.ok) throw new Error('failure');
    if (method === 'DELETE') return '';
    const { token } = await r.json();
    const url = location.origin + '/room-invite#' + roomId + '.' + token;
    setLink(url);
    return url;
  }
  async function copy(replace: boolean) {
    setPending(true); setNotice(null);
    const url = link && !replace ? Promise.resolve(link) : change('POST', !replace);
    try {
      // Start the clipboard write during the tap, including on iOS Safari.
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({
          'text/plain': url.then(value => new Blob([value], { type: 'text/plain' })),
        })]);
      } else await navigator.clipboard.writeText(await url);
      setNotice('copied');
    } catch {
      try { await url; setNotice('manual'); }
      catch (e) { setNotice(e instanceof Error && e.message === 'active' ? 'active' : e instanceof Error && e.message === 'busy' ? 'busy' : 'failure'); }
    } finally { setPending(false); }
  }
  async function revoke() {
    setPending(true);
    try { await change('DELETE'); setLink(''); setNotice('revokedDone'); }
    catch (e) { setNotice(e instanceof Error && e.message === 'busy' ? 'busy' : 'failure'); }
    finally { setPending(false); }
  }
  return <section className="room-link-actions">
    <p>{w.rule}</p><button type="button" className="btn primary" onClick={() => copy(false)} disabled={pending}>{w.copy}</button>
    <button type="button" className="btn" onClick={() => copy(true)} disabled={pending}>{w.renew}</button>
    <button type="button" className="btn" onClick={revoke} disabled={pending}>{w.revoke}</button>
    {notice && <p role="status">{w[notice]}</p>}
    {notice === 'manual' && <input className="input" readOnly value={link} aria-label={w.copy} onFocus={e=>e.target.select()}/>}
  </section>;
}
