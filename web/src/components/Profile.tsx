import { Info, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { assistantLastAt, fetchAssistantUsage, type AssistantUsage } from '../api';
import type { Assistant } from '../mocks/assistants';
import { Avatar } from './Avatar';

function Usage({ slug }: { slug: string }) {
  const { t, i18n } = useTranslation();
  const [usage, setUsage] = useState<AssistantUsage | 'error' | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setUsage(null);
    fetchAssistantUsage().then(data => { if (current) setUsage(data); }, () => { if (current) setUsage('error'); });
    return () => { current = false; };
  }, [slug, attempt]);

  const lastAt = assistantLastAt(slug);
  const minutes = Math.max(0, Math.floor((Date.now() - (lastAt ?? 0)) / 60000));
  const relative = new Intl.RelativeTimeFormat(i18n.language);
  const lastActive = lastAt == null ? '—' : minutes < 1 ? t('topicJustNow')
    : minutes < 60 ? relative.format(-minutes, 'minute')
    : minutes < 1440 ? relative.format(-Math.floor(minutes / 60), 'hour')
    : relative.format(-Math.floor(minutes / 1440), 'day');
  const row = usage && usage !== 'error' && Object.prototype.hasOwnProperty.call(usage, slug) ? usage[slug] : undefined;
  return <section className="kv" aria-label={t('profileUsage')}>
    <small>{t('profileUsage')}</small>
    {usage === null ? <span>{t('loading')}</span> : usage === 'error'
      ? <div role="alert"><span>{t('loadFailed')}</span> <button onClick={() => setAttempt(value => value + 1)}>{t('retry')}</button></div>
      : row ? <><div><span>{t('usageCalls')}: {row.calls}</span></div><div><span>{t('usageCost')}: ${row.cost.toFixed(4)}</span></div></>
      : <div><span>{t('profileUnused')}</span></div>}
    <div><span>{t('lastActive')}: {lastActive}</span></div>
  </section>;
}

type ProfileProps = {
  assistant: Assistant & { sandbox?: boolean };
  showUsage?: boolean;
  onToast: (message: string) => void;
  onShare?: (slug: string) => void;
  onEdit?: (slug: string) => void;
};

export function Profile({ assistant, onShare, onEdit, showUsage = true }: ProfileProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'zh';
  const demo = new URLSearchParams(location.search).get('demo') === '1';
  return <aside className="profile-panel">
    <div className="panel-head">{t('profile')}</div>
    <div className="profile-body">
      <Avatar assistant={assistant}/><h2>{assistant.name[lang]}</h2><p>{assistant.tagline[lang]}</p>
      {assistant.sandbox && <div className="kv"><small>{t('isolation')}</small><span style={{ color: 'var(--accent-strong)' }}>{t('sandboxInfo')}</span></div>}
      <div className="kv"><small>{t('model')}</small><span>{assistant.model}</span></div>
      {!!assistant.skills?.length && <div className="kv"><small>{t('skill')}</small><div className="tags">{assistant.skills.map(skill => <span key={skill}>{skill}</span>)}</div></div>}
      {!demo && showUsage && <Usage slug={assistant.id}/>}
      {(onEdit || onShare) && <div className="profile-actions">
        {onEdit && <button onClick={() => onEdit?.(assistant.id)}><Info size={14}/>{t('edit')}</button>}
        {onShare && <button className="primary" onClick={() => onShare?.(assistant.id)}><Share2 size={14}/>{t('share')}</button>}
      </div>}
    </div>
  </aside>;
}
