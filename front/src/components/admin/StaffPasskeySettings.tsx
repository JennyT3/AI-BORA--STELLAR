import { useState } from 'react';
import { auth } from '../../services/firebase';
import {
  prepareStaffPasskey,
  registerStaffPasskey,
  staffPasskeyError,
  supportsStaffPasskeys,
  type RegistrationChallenge,
} from '../../services/staffPasskeys';

export function StaffPasskeySettings({ uid }: { uid: string }) {
  const [challenge, setChallenge] = useState<RegistrationChallenge | null>(null);
  const [working, setWorking] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const supported = supportsStaffPasskeys();

  const handleEnrollment = async () => {
    if (working) return;
    setWorking(true);
    setError('');
    setStatus(challenge ? 'Follow your device’s instructions to create a passkey.' : 'Preparing passkey setup…');

    const authorize = async () => {
      const user = auth.currentUser;
      if (user?.uid !== uid) throw new Error('Staff session ended.');
      return user.getIdToken();
    };

    try {
      if (challenge) {
        await registerStaffPasskey(challenge, authorize);
        setChallenge(null);
        setStatus('Passkey added. You can use it the next time you sign in.');
      } else {
        setChallenge(await prepareStaffPasskey(await authorize()));
        setStatus('Choose Create passkey to continue on this device.');
      }
    } catch (cause) {
      setChallenge(null);
      setStatus('');
      setError(staffPasskeyError(cause, 'register'));
    } finally {
      setWorking(false);
    }
  };

  return (
    <section aria-label="Staff passkeys" className="mb-6 rounded-2xl border border-slate-200 bg-white p-5">
      <h2 className="text-base font-bold text-slate-900">Staff passkeys</h2>
      {supported ? (
        <>
          <p className="mt-1 text-sm text-slate-700">Add a passkey to sign in using your device or a security key.</p>
          <button
            type="button"
            className="mt-3 rounded-lg border border-slate-400 px-4 py-2 text-sm font-bold text-slate-900 disabled:opacity-60"
            disabled={working}
            onClick={handleEnrollment}
          >
            {challenge ? 'Create passkey' : 'Set up a passkey'}
          </button>
          <p role="status" className={status ? 'mt-3 text-sm text-slate-700' : 'sr-only'}>{status}</p>
          {error && <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>}
        </>
      ) : (
        <p className="mt-1 text-sm text-slate-700">Passkey setup requires a supported browser and a secure connection.</p>
      )}
    </section>
  );
}
