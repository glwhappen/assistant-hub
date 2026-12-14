import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fetchSnapshot, type Snapshot } from '../api';
import { Blocks } from '../components/Turn';

export function SharedChat({ token }: { token: string }) {
  const { t, i18n } = useTranslation();
  const [snapshot, setSnapshot] = useState<Snapshot | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetchSnapshot(token, controller.signal).then(setSnapshot).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, [token]);
  const name = snapshot?.assistantName[i18n.language === 'en' ? 'en' : 'zh'] || snapshot?.assistantName.zh;
  return <div className="app is-chat"><main className="chat">
    <header className="chat-head"><h1 className="head-title">{t('snapshotTitle')}</h1></header>
    <section className="messages" aria-label={t('messages')}><div className="messages-inner">
      {failed ? <p role="alert">{t('loadFailed')} <button className="btn" onClick={() => location.reload()}>{t('retry')}</button></p>
        : snapshot === undefined ? <p role="status">{t('loading')}</p>
        : snapshot === null ? <h2>{t('snapshotExpired')}</h2>
        : <><p className="day-sep">{name}</p>{!snapshot.messages.length && <p>{t('snapshotEmpty')}</p>}
          {snapshot.messages.map((m, i) => m.role === 'user'
            ? <div className="mine" key={i}><div className="bubble">{m.text}</div></div>
            : <div className="message" key={i}><div className="message-body">
                <div className="message-head"><b>{name}</b></div><div className="message-text"><Blocks text={m.text} /></div>
              </div></div>)}</>}
    </div></section>
  </main></div>;
}
