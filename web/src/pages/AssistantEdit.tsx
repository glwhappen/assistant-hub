import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft, Loader2, Trash2 } from 'lucide-react';
import { fetchAssistants, setPublication } from '../api';
import { ErrorState } from '../components/ErrorState';

const AVATARS = ['/avatars/fox.webp', '/avatars/owl.webp', '/avatars/bear.webp', '/avatars/rabbit.webp', '/avatars/cat.webp', '/avatars/frog.webp'];
const TOOLS = ['read', 'bash', 'write', 'mcp'];
const MODELS = ['deepseek-flash', 'glm-4.6', 'deepseek-v4'];

export function AssistantEdit({ regular = false, slug, onBack, onSaved, onDeleted }: { regular?: boolean;
  slug: string; onBack: () => void; onSaved: (slug: string) => void; onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [persona, setPersona] = useState('');
  const [avatar, setAvatar] = useState(AVATARS[0]);
  const [model, setModel] = useState(MODELS[0]);
  const [tools, setTools] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const [published, setPublished] = useState<boolean | null>(null);

  const togglePublication = async () => {
    if (published === null || busy) return;
    setBusy(true); setErr('');
    try {
      await setPublication(slug, !published);
      setPublished(!published);
    } catch { setErr(t('publicationFailed')); }
    finally { setBusy(false); }
  };

  const toggleTool = (tool: string) => {
    if (tool === 'bash' && !tools.includes(tool) && !window.confirm(t('bashConfirm'))) return;
    setTools((v) => (v.includes(tool) ? v.filter((y) => y !== tool) : [...v, tool]));
  };

  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const list = await fetchAssistants();
        const a = list.find((x) => x.slug === slug);
        if (!a || (regular && !a.owned)) throw new Error(t('notFound'));
        const response = await fetch(`/api/assistants/${slug}/export`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const def = await response.text();
        const second = def.indexOf('---', def.indexOf('---') + 3);
        const body = def.slice(second + 3).trim();
        if (dead) return;
        setPublished(a.publishedAt != null);
        setName(a.name?.zh || slug);
        setTagline(a.tagline?.zh || '');
        setPersona(body);
        setAvatar(a.avatarSrc || AVATARS[0]);
        setModel(a.model || MODELS[0]);
        setTools(a.tools || ['read']);
        setLoaded(true);
      } catch (e: any) {
        if (!dead) { setErr(String(e.message || e)); }
      }
    })();
    return () => { dead = true; };
  }, [slug, regular]);

  const save = async () => {
    setBusy(true); setErr('');
    try {
      const r = await fetch(`/api/assistants/${slug}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: { zh: name, en: name }, tagline: { zh: tagline, en: tagline }, avatarSrc: avatar, model, tools, persona }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || r.status);
      onSaved(slug);
    } catch (e: any) { setErr(String(e.message || e)); setBusy(false); }
  };

  const remove = async () => {
    if (!confirm(t('deleteConfirm'))) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/assistants/${slug}`, { method: 'DELETE' });
      if (!r.ok) throw new Error((await r.json()).error || r.status);
      onDeleted();
    } catch (e: any) { setErr(String(e.message || e)); setBusy(false); }
  };

  return (
    <div className="create">
      <header className="create-head">
        <button className="icon-btn" onClick={onBack} aria-label={t('back')}><ArrowLeft size={18} /></button>
        <div>
          <div className="head-title">{t('editAssistant')}</div>
          <div className="head-sub">{slug}</div>
        </div>
        <div className="create-actions">
          <button className="btn" aria-label={t('deleteAssistant')} onClick={remove} disabled={busy || !loaded} style={{ color: '#fa5151' }}><Trash2 size={14} /></button>
          <button className="btn primary" aria-label={t('save')} onClick={save} disabled={busy || !loaded}>
            {busy ? <Loader2 size={14} className="spin" /> : t('save')}
          </button>
        </div>
      </header>

      {!loaded && err ? <ErrorState title={t('loadFailed')} description={err} action={t('back')} onAction={onBack} /> : !loaded ? (
        <div className="create-body" style={{ alignItems: 'center', justifyContent: 'center' }}><Loader2 className="spin" size={18} /></div>
      ) : (
        <div className="create-body">
          <div className="create-form">
            {published !== null && <div className="field">
              <div className="label" aria-live="polite">{t(published ? 'publishedLabel' : 'unpublishedLabel')}</div>
              <button className="btn" disabled={busy} onClick={togglePublication}>{t(published ? 'unpublishAssistant' : 'publishAssistant')}</button>
            </div>}
            <div className="field">
              <div className="label">{t('avatar')}</div>
              <div className="avatars">
                {AVATARS.map((a, index) => (
                  <button key={a} aria-label={t('chooseAvatar', { number: index + 1 })} aria-pressed={avatar === a} className={`av${avatar === a ? ' on' : ''}`} onClick={() => setAvatar(a)}>
                    <img src={a} alt="" />
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <div className="label">{t('name')}</div>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="field">
              <div className="label">{t('tagline')}</div>
              <input className="input" value={tagline} onChange={(e) => setTagline(e.target.value)} />
            </div>
            <div className="field">
              <div className="label">{t('persona')}<span className="opt">· {t('personaHint')}</span></div>
              <textarea className="ta" rows={12} value={persona} onChange={(e) => setPersona(e.target.value)} />
              <div className="hint">{t('personaChangedHint')}</div>
            </div>
            <div className="field">
              <div className="label">{t('model')}</div>
              <select className="input" value={model} onChange={(e) => setModel(e.target.value)}>
                {MODELS.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>
            {!regular && <div className="field">
              <div className="label">{t('tools')}<span className="opt">· {t('toolsHint')}</span></div>
              <div className="chips">
                {TOOLS.map((x) => (
                  <button key={x} className={`chip${tools.includes(x) ? ' on' : ''}${x === 'bash' ? ' danger' : ''}`}
                    onClick={() => toggleTool(x)}>
                    {x === 'bash' && <AlertTriangle size={13} aria-hidden="true" />}{tools.includes(x) ? '✓ ' : '＋ '}{x}
                  </button>
                ))}
              </div>
              <div className="tool-warning"><AlertTriangle size={13} aria-hidden="true" />{t('bashWarning')}</div>
              {tools.includes('mcp') && <div className="hint" style={{ color: '#b45309' }}>{t('mcpScopeWarning')}</div>}
            </div>}
            {err && <ErrorState title={t('saveErrorTitle')} description={err} action={t('dismiss')} onAction={() => setErr('')} />}
          </div>

          <aside className="create-preview">
            <div className="label" style={{ marginBottom: 10 }}>{t('preview')}</div>
            <div className="pv-card">
              <div className="pv-head">
                <img src={avatar} alt="" className="pv-av" />
                <div>
                  <div className="pv-name">{name}</div>
                  <div className="pv-tag">{tagline}</div>
                </div>
              </div>
              <div className="pv-msgs">
                <div className="pv-msg"><img src={avatar} alt="" className="pv-mini" /><div className="pv-bubble">{t('previewOpening')}</div></div>
                <div className="pv-me"><div className="pv-bubble-me">{t('previewReply')}</div></div>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
