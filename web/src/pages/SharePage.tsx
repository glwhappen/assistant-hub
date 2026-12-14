import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Copy, Download, Check, Loader2 } from 'lucide-react';
import { ErrorState } from '../components/ErrorState';

type Share = {
  slug: string; name: { zh: string; en: string }; role?: { zh: string; en: string };
  tagline?: { zh: string; en: string }; avatarSrc?: string; model?: string;
  toolCount?: number; personaPreview?: string;
};

export function SharePage({ slug, onBack, onOpenChat }: { slug: string; onBack: () => void; onOpenChat: (slug: string) => void }) {
  const { t, i18n } = useTranslation();
  const lng = i18n.language === 'en' ? 'en' : 'zh';
  const [a, setA] = useState<Share | null>(null);
  const [loadError, setLoadError] = useState<'missing' | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [actionError, setActionError] = useState('');
  const [copied, setCopied] = useState<'link' | 'def' | null>(null);
  const [cloning, setCloning] = useState(false);

  useEffect(() => {
    let dead = false;
    setA(null); setLoadError(null); setActionError('');
    async function load() {
      try {
        const response = await fetch(`/api/share/${slug}`);
        if (!response.ok) {
          if (!dead) setLoadError(response.status === 404 || response.status === 410 ? 'missing' : 'failed');
          return;
        }
        const card = await response.json();
        if (!dead) setA(card);
      } catch { if (!dead) setLoadError('failed'); }
    }
    void load();
    return () => { dead = true; };
  }, [slug, attempt]);

  async function exportDefinition() {
    const response = await fetch(`/api/assistants/${slug}/export`);
    if (!response.ok) throw new Error(String(response.status));
    return response.text();
  }

  const copyText = async (kind: 'link' | 'def') => {
    setActionError('');
    try {
      const text = kind === 'link'
        ? location.href
        : await exportDefinition();
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      setActionError('shareCopyFailed');
    }
  };

  const clone = async () => {
    setCloning(true); setActionError('');
    try {
      const def = await exportDefinition();
      const r = await fetch('/api/assistants/clone', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ definition: def }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || r.status);
      onOpenChat(d.assistant.slug);
    } catch {
      setActionError('shareCloneFailed');
      setCloning(false);
    }
  };

  if (loadError) {
    return (
      <div className="share">
        <header className="share-head">
          <button className="icon-btn" onClick={onBack} aria-label={t('back')}><ArrowLeft size={18} /></button>
        </header>
        <div className="share-body">
          <div className="share-card"><ErrorState title={t(loadError === 'missing' ? 'shareErrorTitle' : 'loadFailed')}
            description={loadError === 'missing' ? t('shareNotFoundHint') : t('shareLoadHint')}
            action={t(loadError === 'missing' ? 'backHome' : 'retry')} onAction={loadError === 'missing' ? onBack : () => setAttempt(n => n + 1)} /></div>
        </div>
      </div>
    );
  }

  return (
    <div className="share">
      <header className="share-head">
        <button className="icon-btn" onClick={onBack} aria-label={t('back')}><ArrowLeft size={18} /></button>
        <span className="head-sub" style={{ marginLeft: 'auto' }}>{t('sharedAssistant')}</span>
      </header>

      {!a ? (
        <div className="share-body"><Loader2 className="spin" size={18} /></div>
      ) : (
        <div className="share-body">
          <div className="share-card">
            <div className="share-hero">
              {a.avatarSrc ? <img src={a.avatarSrc} alt="" className="share-avatar" /> : <div className="share-avatar-ph">{(a.name?.zh || a.slug).slice(0, 1)}</div>}
              <h1>{a.name?.[lng] || a.slug}</h1>
              {a.tagline?.[lng] && <p className="share-tag">{a.tagline[lng]}</p>}
              <div className="share-meta">
                {a.role?.[lng] && <span>{a.role[lng]}</span>}
                {a.model && <span className="share-chip">{a.model}</span>}
                {a.toolCount ? <span className="share-chip">{t('toolCount', { n: a.toolCount })}</span> : null}
              </div>
            </div>

            {a.personaPreview && (
              <>
                <div className="share-label">{t('personaPreview')}</div>
                <pre className="share-persona">{a.personaPreview}</pre>
              </>
            )}

            <div className="share-actions">
              <button className="btn primary" onClick={() => onOpenChat(a.slug)}>{t('chatNow')}</button>
              <button className="btn" onClick={clone} disabled={cloning}>
                {cloning ? <Loader2 size={14} className="spin" /> : <Download size={14} />} {t('cloneHere')}
              </button>
              <button className="btn" onClick={() => copyText('def')}>
                {copied === 'def' ? <Check size={14} /> : <Copy size={14} />} {t('copyDefinition')}
              </button>
              <button className="btn" onClick={() => copyText('link')}>
                {copied === 'link' ? <Check size={14} /> : <Copy size={14} />} {t('copyLink')}
              </button>
            </div>

            {actionError && <p className="form-error" role="alert">{t(actionError)}</p>}
            <p className="share-note">{t('shareNote')}</p>
          </div>
        </div>
      )}
    </div>
  );
}
