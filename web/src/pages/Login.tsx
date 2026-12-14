import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { authenticate } from '../api';

export function Login({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const [registering, setRegistering] = useState(false);
  const [pw, setPw] = useState('');
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
    if (!pw || busy) return;
    setBusy(true); setErr('');
    try {
      await authenticate(registering ? 'register' : 'login', pw, username);
      onDone();
    } catch (e: any) {
      setErr(String(e.message || e));
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="login-card" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <div className="login-brand">{t('brand')}</div>
        <p className="login-sub">{t(registering ? 'registerSub' : 'loginSub')}</p>
        <input className="input" autoComplete="username" required={registering} aria-label={t(registering ? 'username' : 'usernameOptional')}
          placeholder={t(registering ? 'username' : 'usernameOptional')} value={username} onChange={event => setUsername(event.target.value)}
          style={{ marginBottom: 8 }} />
        <input
          className="input"
          type="password"
          autoComplete={registering ? "new-password" : "current-password"}
          aria-label={t('password')}
          autoFocus
          value={pw}
          placeholder={t('password')}
          onChange={(e) => setPw(e.target.value)}
        />
        {err && <div className="form-error" role="alert">{err}</div>}
        <button className="btn primary login-btn" aria-label={t(registering ? 'register' : 'signIn')} type="submit" disabled={busy || !pw}>
          {busy ? <Loader2 size={15} className="spin" /> : t(registering ? 'register' : 'signIn')}
        </button>
        <button type="button" className="btn login-switch" disabled={busy} onClick={() => {
          setRegistering(!registering);
          setErr('');
        }}>{t(registering ? 'switchToLogin' : 'switchToRegister')}</button>
      </form>
    </div>
  );
}
