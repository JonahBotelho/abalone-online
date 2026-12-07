import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AccountClient } from '../../realtime/accountClient';

export function UsernameDialog({ account, onClose, onChosen }: {
  account: AccountClient;
  onClose: () => void;
  onChosen: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const username = new FormData(event.currentTarget).get('username');
    setBusy(true);
    setError('');
    try {
      await account.put('/api/rankings/me', { username });
      onChosen();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to save your username.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="account-dialog" aria-labelledby="username-title" onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }}>
      <h2 id="username-title">Choose a public username</h2>
      <p>This name appears in Rankings and ranked matches.</p>
      {error && <p className="error-banner" role="alert">{error}</p>}
      <form className="account-form" onSubmit={(event) => void submit(event)}>
        <label>Username<input name="username" autoComplete="nickname" minLength={3} maxLength={24}
          pattern="[A-Za-z0-9_]{3,24}" aria-describedby="username-format" required /></label>
        <small id="username-format">Use 3–24 letters, numbers, or underscores.</small>
        <button type="submit" className="btn-primary" disabled={busy}>Save and join ranked</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onClose}>Cancel</button>
      </form>
    </dialog>
  );
}
