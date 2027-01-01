import { useState } from 'react';
import { Lock } from 'lucide-react';

interface LockScreenProps {
  onLogin: (password: string) => Promise<void>;
}

export function LockScreen({ onLogin }: LockScreenProps) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await onLogin(password);
    } catch {
      setError('Incorrect password. Try again.');
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lock-screen">
      <div className="lock-card">
        <div className="lock-icon">
          <Lock size={26} />
        </div>
        <h1 className="brand-title">K-bo Budget</h1>
        <p className="lock-subtitle">Enter the password to open your budget.</p>
        <form className="manual-form" onSubmit={handleSubmit}>
          <input
            type="password"
            className="form-input"
            placeholder="Password"
            aria-label="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
            autoComplete="current-password"
          />
          {error && <div className="form-error">{error}</div>}
          <button type="submit" className="primary-btn" disabled={busy || !password}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </button>
        </form>
      </div>
    </div>
  );
}
