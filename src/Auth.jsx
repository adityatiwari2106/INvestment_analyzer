import { useState } from 'react';
import { Activity, ArrowRight, Eye, EyeOff, LockKeyhole, Mail, Moon, Sun, UserRound } from 'lucide-react';
import './auth.css';

const googleAuthErrors = {
  google_not_configured: 'Google sign-in needs setup. Add the Google OAuth client ID and secret to .env, then restart the API.',
  google_cancelled: 'Google sign-in was cancelled.',
  google_state: 'We could not verify this Google sign-in. Please try again.',
  google_failed: 'Google sign-in could not be completed. Please try again.',
  google_account_conflict: 'This email is linked to a different Google account. Sign in with that account or use your password.'
};

function GoogleMark() {
  return <svg className="google-mark" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5Z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.9c-.58 2.96-2.26 5.48-4.76 7.18l7.73 6C44.38 38.01 46.98 31.93 46.98 24.55Z"/><path fill="#FBBC05" d="M10.53 28.59A14.4 14.4 0 0 1 9.75 24c0-1.59.27-3.13.76-4.59l-7.98-6.19A23.9 23.9 0 0 0 0 24c0 3.87.93 7.53 2.56 10.78l7.97-6.19Z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.9-5.8l-7.73-6c-2.14 1.45-4.88 2.3-8.17 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48Z"/></svg>;
}

export default function AuthPage({ onAuthenticated, theme, onToggleTheme }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const providerError = params.get('authError');
    if (providerError) window.history.replaceState({}, '', window.location.pathname);
    return googleAuthErrors[providerError] || '';
  });
  const isRegister = mode === 'register';

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/auth/${isRegister ? 'register' : 'login'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not connect to your account.');
      onAuthenticated(result.user);
    } catch (submitError) {
      setError(submitError.message || 'Could not connect to your account.');
    } finally {
      setBusy(false);
    }
  }

  function switchMode(nextMode) {
    setMode(nextMode);
    setError('');
  }

  return <main className="auth-screen">
    <section className="auth-visual">
      <div className="auth-brand"><span className="auth-brand-icon"><Activity size={19}/></span>folio<span>.</span></div>
      <div className="auth-visual-copy">
        <div className="auth-kicker"><i/> YOUR FINANCIAL PICTURE, TOGETHER</div>
        <h1>Every investment.<br/>One clear view.</h1>
        <p>Bring your stocks, funds, cash and more into one personal portfolio.</p>
        <div className="auth-value-card"><span>PORTFOLIO SNAPSHOT</span><strong>₹<i>••</i>,•••</strong><div><b/>Market data connected</div></div>
      </div>
      <div className="auth-visual-footer">Private portfolios for every account</div>
    </section>

    <section className="auth-panel">
      <button className="theme-toggle auth-theme-toggle" type="button" aria-label={`Switch to ${theme==='dark'?'light':'dark'} mode`} title={`Switch to ${theme==='dark'?'light':'dark'} mode`} onClick={onToggleTheme}>{theme==='dark'?<Sun size={16}/>:<Moon size={16}/>}</button>
      <div className="auth-form-wrap">
        <div className="auth-mobile-brand"><span className="auth-brand-icon"><Activity size={19}/></span>folio<span>.</span></div>
        <div className="auth-heading"><div className="auth-heading-mark"><LockKeyhole size={18}/></div><span>{isRegister ? 'GET STARTED' : 'WELCOME BACK'}</span></div>
        <h2>{isRegister ? 'Create your account' : 'Sign in to Folio'}</h2>
        <p className="auth-subtitle">{isRegister ? 'Start building your personal investment portfolio.' : 'Your portfolio is ready when you are.'}</p>

        <div className="auth-switch" role="tablist" aria-label="Account access">
          <button type="button" role="tab" aria-selected={!isRegister} className={!isRegister ? 'selected' : ''} onClick={() => switchMode('login')}>Sign in</button>
          <button type="button" role="tab" aria-selected={isRegister} className={isRegister ? 'selected' : ''} onClick={() => switchMode('register')}>Create account</button>
        </div>

        <form className="auth-form" onSubmit={submit}>
          {isRegister && <label className="auth-field"><span>Your name</span><div><UserRound size={16}/><input autoComplete="name" required minLength={2} maxLength={80} placeholder="Name for your portfolio" value={form.name} onChange={event => setForm({ ...form, name: event.target.value })}/></div></label>}
          <label className="auth-field"><span>Email address</span><div><Mail size={16}/><input type="email" autoComplete="email" required maxLength={254} placeholder="you@example.com" value={form.email} onChange={event => setForm({ ...form, email: event.target.value })}/></div></label>
          <label className="auth-field"><span>Password</span><div><LockKeyhole size={16}/><input type={showPassword ? 'text' : 'password'} autoComplete={isRegister ? 'new-password' : 'current-password'} required minLength={isRegister ? 10 : undefined} maxLength={128} placeholder={isRegister ? 'At least 10 characters' : 'Enter your password'} value={form.password} onChange={event => setForm({ ...form, password: event.target.value })}/><button className="password-toggle" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16}/> : <Eye size={16}/>}</button></div></label>
          {error && <div className="auth-error" role="alert">{error}</div>}
          <button className="auth-submit" type="submit" disabled={busy}>{busy ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'} {!busy && <ArrowRight size={16}/>}</button>
        </form>
        <div className="auth-divider"><span>OR</span></div>
        <a className="auth-google-button" href="/api/auth/google"><GoogleMark/>Continue with Google</a>
        <div className="auth-security"><LockKeyhole size={13}/> Your portfolio is private to your account.</div>
      </div>
      <footer className="auth-footer"><span>© 2026 Folio</span><span>Invest with a clearer view.</span></footer>
    </section>
  </main>;
}
