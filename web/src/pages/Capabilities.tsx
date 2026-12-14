import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Plus } from 'lucide-react';
import { connectors, Connector } from '../mocks/connectors';
import { assistants } from '../mocks/assistants';

const t2 = (v: { zh: string; en: string }, lng: string) => v[lng === 'en' ? 'en' : 'zh'];

const STATUS_KEY = { online: 'statusOnline', error: 'statusError', idle: 'statusIdle' } as const;

type ProbeState = { loading?: boolean; ok?: boolean; ms?: number; tools?: { name: string; description: string }[]; error?: string };

function Card({
  c, active, onPick, onToggle, probe,
}: { c: Connector; active: boolean; onPick: () => void; onToggle: () => void; probe?: ProbeState }) {
  const { t, i18n } = useTranslation();
  return (
    <div className={`card${active ? ' on' : ''}`} onClick={onPick}>
      <div className="mark" style={{ background: c.accent }}>{t2(c.display, i18n.language).slice(0, 1)}</div>
      <div className="card-body">
        <div className="card-top">
          <button className="cname card-select" onClick={(e) => { e.stopPropagation(); onPick(); }} aria-pressed={active}>{c.name}</button>
          <span className={`transport t-${c.transport}`}>{t(c.transport === 'http' ? 'http' : 'stdio')}</span>
        </div>
        <div className="csummary">{t2(c.summary, i18n.language)}</div>
        <div className="card-foot">
          {(() => {
            const p = probe;
            if (!c.url) return <span className="cstate"><i className="dot idle" />{t('noEndpoint')}</span>;
            if (p?.loading) return <span className="cstate"><i className="dot idle" />{t('probing')}</span>;
            if (p?.ok) return <span className="cstate"><i className="dot" />{t('onlineMs', { ms: p.ms })}</span>;
            if (p && p.ok === false) return <span className="cstate"><i className="dot error" />{t('unreachable')}</span>;
            return <span className="cstate"><i className="dot idle" />{t('notProbed')}</span>;
          })()}
          <span className="ctools">{probe?.tools ? t('toolCount', { n: probe.tools.length }) : '—'}</span>
        </div>
      </div>
      <button
        className={`sw${c.enabled ? ' on' : ''}`}
        onClick={(e) => { e.stopPropagation(); onToggle(); }}
        aria-label={t('enable')}
      />
    </div>
  );
}

export function Capabilities({ onBack }: { onBack: () => void }) {
  const { t, i18n } = useTranslation();
  const [items, setItems] = useState(connectors);
  const [sel, setSel] = useState<string>('food');
  const [granted, setGranted] = useState<string[]>(['cook']);
  const [probe, setProbe] = useState<Record<string, { loading?: boolean; ok?: boolean; ms?: number; tools?: { name: string; description: string }[]; error?: string }>>({});
  const cur = items.find((c) => c.id === sel);

  const runProbe = async (c: Connector) => {
    if (!c.url) return;
    setProbe((p) => ({ ...p, [c.id]: { loading: true } }));
    try {
      const r = await fetch('/api/connectors/probe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: c.url }),
      });
      const d = await r.json();
      setProbe((p) => ({ ...p, [c.id]: { loading: false, ok: d.ok, ms: d.ms, tools: d.tools, error: d.error } }));
    } catch (e: any) {
      setProbe((p) => ({ ...p, [c.id]: { loading: false, ok: false, error: String(e.message || e) } }));
    }
  };

  useEffect(() => {
    const c = items.find((x) => x.id === sel);
    if (c?.url && probe[c.id] === undefined) runProbe(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel]);

  return (
    <div className="caps">
      <header className="caps-head">
        <button className="icon-btn" onClick={onBack} aria-label={t('back')}><ArrowLeft size={18} /></button>
        <div>
          <div className="head-title">{t('capabilities')}</div>
          <div className="head-sub">{t('capabilitiesSub')}</div>
        </div>
        <div className="caps-actions">
          <button className="chip">{t('addConnector')}<Plus size={14} /></button>
        </div>
      </header>

      <div className="caps-body">
        <div className="caps-grid">
          {items.map((c) => (
            <Card
              key={c.id}
              c={c}
              probe={probe[c.id]}
              active={c.id === sel}
              onPick={() => setSel(c.id)}
              onToggle={() => setItems((prev) => prev.map((x) => (x.id === c.id ? { ...x, enabled: !x.enabled } : x)))}
            />
          ))}
        </div>

        {cur && (
          <aside className="caps-drawer">
            <div className="caps-drawer-head">
              <div className="mark sm" style={{ background: cur.accent }}>{t2(cur.display, i18n.language).slice(0, 1)}</div>
              <div>
                <div className="cname">{cur.display ? t2(cur.display, i18n.language) : cur.name}</div>
                <div className="head-sub">{cur.name}</div>
              </div>
            </div>

            <div className="caps-scroll">
              <div className="field">
                <div className="label">{t('connectorUrl')}</div>
                <input className="input mono" defaultValue={cur.url || cur.command || ''} readOnly />
              </div>

              {cur.transport === 'http' && (
                <div className="field">
                  <div className="label">{t('headers')}<span className="opt">· {t('headersHint')}</span></div>
                  <textarea className="ta" defaultValue={cur.headers || ''} rows={3} />
                </div>
              )}

              <div className="field">
                <div className="label">{t('probeResult')}</div>
                <div className="probe">
                  <div className="probe-head">
                    <i className={`dot ${probe[cur.id]?.ok ? 'online' : 'error'}`} />
                    {probe[cur.id]?.loading
                      ? t('probing')
                      : probe[cur.id]?.ok
                        ? t('probeOk', { n: probe[cur.id]!.tools!.length })
                        : (probe[cur.id]?.error || t('notProbed'))}
                    <button className="chip" style={{ marginLeft: 'auto', height: 24 }} onClick={() => runProbe(cur)}>{t('probe')}</button>
                  </div>
                  {(probe[cur.id]?.tools || []).slice(0, 8).map((tool) => (
                    <div className="tool-row" key={tool.name}>
                      <code>{tool.name}</code>
                      <span>{tool.description}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="field">
                <div className="label">{t('whoCanUse')}</div>
                <div className="chips">
                  {assistants.map((a) => (
                    <button
                      key={a.id}
                      className={`chip${granted.includes(a.id) ? ' on' : ''}`}
                      onClick={() => setGranted((g) => (g.includes(a.id) ? g.filter((x) => x !== a.id) : [...g, a.id]))}
                    >
                      {t2(a.name, i18n.language)}
                    </button>
                  ))}
                </div>
                <div className="hint">{t('whoCanUseHint')}</div>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
