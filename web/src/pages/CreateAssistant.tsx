import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft, Plus } from 'lucide-react';
import { ImportPreview } from '../components/ImportPreview';
import { ErrorState } from '../components/ErrorState';

const AVATARS = ['/avatars/fox.webp', '/avatars/owl.webp', '/avatars/bear.webp', '/avatars/rabbit.webp', '/avatars/cat.webp', '/avatars/frog.webp'];
const TOOLS = ['read', 'bash', 'write', 'mcp'];
const MODELS = ['deepseek-flash', 'glm-4.6', 'deepseek-v4'];

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
const randomId = () => 'a' + Math.random().toString(36).slice(2, 7);

export function CreateAssistant({ regular = false, onBack, onCreated }: { regular?: boolean; onBack: () => void; onCreated: (slug: string) => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [tagline, setTagline] = useState('');
  const [persona, setPersona] = useState('');
  const [avatar, setAvatar] = useState(AVATARS[0]);
  const [model, setModel] = useState(MODELS[0]);
  const [tools, setTools] = useState<string[]>(['read']);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const [fallbackId] = useState(randomId);
  const autoSlug = slugify(name);
  const effectiveSlug = slugify(slug) || autoSlug || fallbackId;

  const toggleTool = (tool: string) => {
    if (tool === 'bash' && !tools.includes(tool) && !window.confirm(t('bashConfirm'))) return;
    setTools((v) => (v.includes(tool) ? v.filter((y) => y !== tool) : [...v, tool]));
  };

  const submit = async () => {
    if (!name.trim()) { setErr(t('needName')); return; }
    setBusy(true); setErr('');
    try {
      const res = await fetch('/api/assistants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: effectiveSlug,
          name: { zh: name, en: name },
          tagline: { zh: tagline, en: tagline },
          role: { zh: '', en: '' },
          avatarSrc: avatar,
          model,
          tools,
          persona,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
      onCreated(d.assistant.slug);
    } catch (e: any) {
      setErr(String(e.message || e));
      setBusy(false);
    }
  };

  return (
    <div className="create">
      <header className="create-head">
        <button className="icon-btn" onClick={onBack} aria-label={t('back')}><ArrowLeft size={18} /></button>
        <div>
          <div className="head-title">{t('createAssistant')}</div>
          <div className="head-sub">{t('createSub')}</div>
        </div>
        <div className="create-actions">
          <button className="btn primary" onClick={submit} disabled={busy}>{busy ? t('creating') : t('create')}</button>
        </div>
      </header>

      <div className="create-body">
        <div className="create-form">
          {!regular && <ImportPreview onCreated={onCreated} />}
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
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('namePh')} />
          </div>

          <div className="field">
            <div className="label">{t('tagline')}</div>
            <input className="input" value={tagline} onChange={(e) => setTagline(e.target.value)} placeholder={t('taglinePh')} />
          </div>

          <div className="field">
            <div className="label">{t('persona')}<span className="opt">· {t('personaHint')}</span></div>
            <textarea className="ta" rows={9} value={persona} onChange={(e) => setPersona(e.target.value)} placeholder={t('personaPh')} />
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
                <button
                  key={x}
                  className={`chip${tools.includes(x) ? ' on' : ''}${x === 'bash' ? ' danger' : ''}`}
                  onClick={() => toggleTool(x)}
                >{x === 'bash' && <AlertTriangle size={13} aria-hidden="true" />}{tools.includes(x) ? '✓ ' : '＋ '}{x}</button>
              ))}
            </div>
            <div className="tool-warning"><AlertTriangle size={13} aria-hidden="true" />{t('bashWarning')}</div>
            {tools.includes('mcp') && <div className="hint" style={{ color: '#b45309' }}>{t('mcpScopeWarning')}</div>}
          </div>}

          <div className="field">
            <div className="label">{t('slug')}<span className="opt">· {t('slugHint')}</span></div>
            <input className="input mono" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder={autoSlug || fallbackId} />
            {slug.trim() ? <div className="hint">{t('slugIs')} <code>{effectiveSlug}</code></div> : null}
          </div>

          {err && <ErrorState title={t('saveErrorTitle')} description={err} action={t('dismiss')} onAction={() => setErr('')} />}
        </div>

        <aside className="create-preview">
          <div className="label" style={{ marginBottom: 10 }}>{t('preview')}</div>
          <div className="pv-card">
            <div className="pv-head">
              <img src={avatar} alt="" className="pv-av" />
              <div>
                <div className="pv-name">{name || t('name')}</div>
                <div className="pv-tag">{tagline || t('taglinePh')}</div>
              </div>
            </div>
            <div className="pv-msgs">
              <div className="pv-msg">
                <img src={avatar} alt="" className="pv-mini" />
                <div className="pv-bubble">{t('previewOpening')}</div>
              </div>
              <div className="pv-me"><div className="pv-bubble-me">{t('previewReply')}</div></div>
            </div>
          </div>
          <div className="hint" style={{ marginTop: 12 }}>{t('previewNote')}</div>
        </aside>
      </div>
    </div>
  );
}
