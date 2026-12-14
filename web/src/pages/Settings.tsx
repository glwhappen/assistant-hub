import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check } from 'lucide-react';

export function Settings({ onBack, theme, setTheme }: { onBack: () => void; theme: string; setTheme: (t: string) => void }) {
  const { t, i18n } = useTranslation();
  const [me, setMe] = useState<any>(null);
  const [health, setHealth] = useState<any>(null);
  const [usage, setUsage] = useState<any>(null);

  useEffect(() => {
    fetch('/api/auth/me').then((r) => r.json()).then(setMe).catch(() => {});
    fetch('/api/health').then((r) => r.json()).then(setHealth).catch(() => setHealth({ ok: false }));
    fetch('/api/usage').then((r) => r.json()).then(setUsage).catch(() => {});
  }, []);

  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    location.reload();
  };

  const setThemePref = (v: 'light' | 'dark' | 'system') => {
    if (v === 'system') {
      localStorage.removeItem('theme');
      setTheme(matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    } else {
      setTheme(v);
    }
  };

  return (
    <div className="create">
      <header className="create-head">
        <button className="icon-btn" onClick={onBack} aria-label={t('back')}><ArrowLeft size={18} /></button>
        <div>
          <div className="head-title">{t('settings')}</div>
          <div className="head-sub">{t('appVersion', { version: '0.1.0' })}</div>
        </div>
      </header>

      <div className="set-body">
        <section className="set-sec">
          <h2>{t('appearance')}</h2>
          <p className="sub">{t('themeSub')}</p>
          <div className="set-row">
            <span>{t('theme')}</span>
            <div className="seg">
              <button className={theme === 'light' ? 'on' : ''} onClick={() => setThemePref('light')}>{t('light')}</button>
              <button className={theme === 'dark' ? 'on' : ''} onClick={() => setThemePref('dark')}>{t('dark')}</button>
              <button onClick={() => setThemePref('system')}>{t('followSystem')}</button>
            </div>
          </div>
        </section>

        <section className="set-sec">
          <h2>{t('language')}</h2>
          <div className="set-row">
            <span>{t('uiLanguage')}</span>
            <div className="seg">
              <button className={i18n.language !== 'en' ? 'on' : ''} onClick={() => i18n.changeLanguage('zh-CN')}>{t('languageZh')}</button>
              <button className={i18n.language === 'en' ? 'on' : ''} onClick={() => i18n.changeLanguage('en')}>{t('languageEn')}</button>
            </div>
          </div>
          <p className="sub" style={{ marginTop: 8 }}>{t('langSub')}</p>
        </section>

        <section className="set-sec">
          <h2>{t('connection')}</h2>
          <div className="set-row"><span>{t('runtime')}</span>
            <span className="mono-sm">
              {health ? (health.ok ? `${t('connected')} · ${t('milliseconds', { ms: health.latencyMs })}` : t('disconnected')) : '…'}
            </span>
          </div>
          <div className="set-row"><span>{t('loginStatus')}</span>
            <span className="mono-sm">
              {me ? (me.authed ? `${t('signedIn')}${me.authEnabled ? '' : t('authOff')}` : t('signedOut')) : '…'}
            </span>
          </div>
          {me?.authEnabled && me?.authed && (
            <div className="set-row"><span>{t('session')}</span>
              <button className="btn" onClick={logout}>{t('signOut')}</button>
            </div>
          )}
        </section>

        <section className="set-sec">
          <h2>{t('usage')}</h2>
          <p className="sub">{t('usageSub')}</p>
          {usage ? (
            <>
              <div className="set-row"><span>{t('usageToday')}</span>
                <span className="mono-sm">{t('usageAmount', { calls: usage.today.calls, cost: Number(usage.today.cost).toFixed(4) })}</span>
              </div>
              <div className="set-row"><span>{t('usageTotal')}</span>
                <span className="mono-sm">{t('usageAmount', { calls: usage.total.calls, cost: Number(usage.total.cost).toFixed(4) })}</span>
              </div>
              {Object.entries(usage.byAssistant || {}).map(([slug, v]: any) => (
                <div className="set-row" key={slug}>
                  <span style={{ color: 'var(--text-2)' }}>{slug} <span className="mono-sm">{v.model || ''}</span></span>
                  <span className="mono-sm">{t('usageAmount', { calls: v.calls, cost: Number(v.cost).toFixed(4) })}</span>
                </div>
              ))}
            </>
          ) : <div className="hint">…</div>}
          <Link className="usage-link" to="/usage">{t('usageDetails')}</Link>
        </section>

        <section className="set-sec">
          <h2>{t('about')}</h2>
          <p className="sub">{t('aboutText')}</p>
          <div className="set-row"><span>{t('license')}</span><span className="mono-sm">{t('openSource')}</span></div>
          <div className="set-row"><span>{t('assistantCountLabel')}</span>
            <span className="mono-sm">{health?.assistants ?? '…'}</span>
          </div>
        </section>
      </div>
    </div>
  );
}
