import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, FileInput, KeyRound } from 'lucide-react';
import { cloneDefinition, previewImport, type ImportResult } from '../api';

export function ImportPreview({ onCreated }: { onCreated: (slug: string) => void }) {
  const { t, i18n } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [definition, setDefinition] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (dialog.current?.open) (result ? heading.current : editor.current)?.focus();
  }, [result]);

  const cancel = () => {
    if (busy) return;
    setError('');
    if (result) setResult(null);
    else dialog.current?.close();
  };

  const proceed = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (result?.ok) onCreated(await cloneDefinition(definition));
      else setResult(await previewImport(definition));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const tools = (label: string, values: string[], style: string) => (
    <div className="import-group">
      <dt>{label}</dt>
      <dd className="chips">{values.length ? values.map(tool =>
        <span key={tool} className={`chip ${style}`}>
          {style === 'danger' && <AlertTriangle size={14} aria-hidden="true" />}
          {style === 'auth' && <KeyRound size={14} aria-hidden="true" />}
          {tool}
        </span>) : t('importNone')}</dd>
    </div>
  );

  return <>
    <button className="btn import-open" onClick={() => { dialog.current?.showModal(); editor.current?.focus(); }}>
      <FileInput size={16} aria-hidden="true" />{t('importOpen')}
    </button>
    <dialog ref={dialog} className="import-dialog" aria-labelledby="import-heading"
      onCancel={event => { event.preventDefault(); cancel(); }}>
      <h2 id="import-heading" tabIndex={-1} ref={heading}>{t(result ? 'importPreview' : 'importOpen')}</h2>
      {result === null ? <div className="field">
        <label className="label" htmlFor="import-definition">{t('importDefinition')}</label>
        <textarea id="import-definition" ref={editor} className="ta mono" rows={8}
          value={definition} readOnly={busy} onChange={event => setDefinition(event.target.value)} />
      </div> : result.ok ? <>
        <dl className="import-meta">
          <dt>{t('name')}</dt><dd>{typeof result.name === 'string' ? result.name :
            result.name[i18n.language.startsWith('en') ? 'en' : 'zh'] || result.name.zh || result.name.en || result.slug}</dd>
          <dt>{t('slug')}</dt><dd><code>{result.slug}</code></dd>
          <dt>{t('model')}</dt><dd>{result.model}</dd>
        </dl>
        {result.slugConflict && <p className="import-warning"><AlertTriangle size={16} aria-hidden="true" />
          {t('importConflict', { slug: result.slug })}</p>}
        <dl className="import-tools">
          {tools(t('importGranted'), result.tools.granted, 'on')}
          {tools(t('importRejected'), result.tools.rejected, 'danger')}
          {tools(t('importNeedsAuth'), result.needsAuth, 'auth')}
        </dl>
      </> : <div role="alert"><strong>{t('importErrors')}</strong>
        <ul>{result.errors.map((message, index) => <li key={index}>{message}</li>)}</ul>
      </div>}
      {error && <p role="alert">{error}</p>}
      <div className="import-actions">
        <button className="btn" onClick={cancel} disabled={busy}>{t('cancel')}</button>
        {(!result || result.ok) && <button className="btn primary" onClick={proceed} disabled={busy || !definition.trim()}>
          {t(busy ? result ? 'creating' : 'loading' : result ? 'importConfirm' : 'importReview')}
        </button>}
      </div>
    </dialog>
  </>;
}
