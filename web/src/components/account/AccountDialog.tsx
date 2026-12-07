import { useEffect, useRef, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { AccountClient, PlayerProfile } from '../../realtime/accountClient';

interface AccountDialogProps {
  account: AccountClient;
  profile: PlayerProfile | null;
  forHistory: boolean;
  forRanked?: boolean;
  onClose: () => void;
  onSignedIn: () => void;
}

export function AccountDialog({ account, profile, forHistory, forRanked, onClose, onSignedIn }: AccountDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const registered = profile?.isGuest === false;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      await account.authenticate(mode, String(values.get('email')), String(values.get('password')));
      onSignedIn();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    setError('');
    try {
      await account.logout();
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to sign out.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="account-dialog" aria-labelledby="account-title" onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <div className="account-heading">
        <h2 id="account-title">{registered ? 'Your account' : mode === 'login' ? 'Sign in' : 'Create an account'}</h2>
        <button type="button" className="btn-icon" aria-label="Close account dialog" disabled={busy} onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      {error && <p className="error-banner" role="alert">{error}</p>}
      {registered ? (
        <>
          <p>{profile.email}</p>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void signOut()}>Sign out</button>
        </>
      ) : (
        <>
          {forHistory && <p>Sign in or create an account to view your saved matches and replays.</p>}
          {forRanked && <p>Sign in or create an account to play ranked matches.</p>}
          {mode === 'register' && profile?.isGuest && <p>Your guest matches will appear in History.</p>}
          <form key={mode} className="account-form" onSubmit={(event) => void submit(event)}>
            <label>Email<input type="email" name="email" autoComplete="email" maxLength={254} required /></label>
            <label>Password<input type="password" name="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={mode === 'register' ? 10 : undefined} maxLength={256} required /></label>
            {mode === 'register' && <small>Use at least 10 characters.</small>}
            <button type="submit" className="btn-primary" disabled={busy}>{mode === 'login' ? 'Sign in' : 'Create account'}</button>
          </form>
          <div className="account-actions">
            <button type="button" className="btn-secondary" disabled={busy} onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError('');
            }}>{mode === 'login' ? 'Create an account' : 'Back to sign in'}</button>
            <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Continue as guest</button>
          </div>
        </>
      )}
    </dialog>
  );
}
