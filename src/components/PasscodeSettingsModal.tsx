import type {User} from 'firebase/auth';
import {AlertCircle, Lock, Shield, X} from 'lucide-react';
import {type FormEvent, useEffect, useState} from 'react';
import {
  REMEMBER_OPTIONS,
  type PasscodeGateConfig,
  type RememberDurationChoice,
} from '../firebase/passcodeService';
import type {PasscodeActionResult} from '../hooks/usePasscodeGate';

interface PasscodeSettingsModalProps {
  isOpen: boolean;
  user: User | null;
  config: PasscodeGateConfig | null;
  rememberChoice: RememberDurationChoice;
  lockoutRemainingSec: number;
  busy: boolean;
  onClose: () => void;
  onRememberChange: (choice: RememberDurationChoice) => void;
  onLockNow: () => void;
  onChangePasscode: (
    currentPasscode: string,
    newPasscode: string,
    confirmPasscode: string
  ) => Promise<PasscodeActionResult>;
}

export function PasscodeSettingsModal({
  isOpen,
  user,
  config,
  rememberChoice,
  lockoutRemainingSec,
  busy,
  onClose,
  onRememberChange,
  onLockNow,
  onChangePasscode,
}: PasscodeSettingsModalProps) {
  const [currentPasscode, setCurrentPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setSuccess(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isOwner = Boolean(user && config && user.uid === config.ownerUid);
  const isLockedOut = lockoutRemainingSec > 0;

  const handleSubmitChange = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || isLockedOut) return;
    setError(null);
    setSuccess(null);
    const result = await onChangePasscode(currentPasscode, newPasscode, confirmPasscode);
    if (!result.ok) {
      setError(result.error ?? 'Could not change passcode.');
      return;
    }
    setCurrentPasscode('');
    setNewPasscode('');
    setConfirmPasscode('');
    setSuccess('Passcode updated. Other devices will ask for the new passcode.');
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="passcode-settings-title"
    >
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-slate-700" aria-hidden="true" />
            <h2
              id="passcode-settings-title"
              className="text-base font-semibold text-slate-900"
            >
              Passcode lock settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close passcode settings"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Device lock preference */}
        <div className="mt-4 space-y-3 border-b border-slate-100 pb-4">
          <div>
            <label
              htmlFor="settings-remember"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Remember passcode on this device
            </label>
            <select
              id="settings-remember"
              value={rememberChoice}
              onChange={(e) => onRememberChange(e.target.value as RememberDurationChoice)}
              className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800 focus:border-[#2563EB] focus:outline-none"
            >
              {REMEMBER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => {
              onClose();
              onLockNow();
            }}
            className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 cursor-pointer"
          >
            <Lock className="h-4 w-4" aria-hidden="true" />
            <span>Lock now</span>
          </button>
        </div>

        {/* Owner-only change passcode */}
        <div className="mt-4 border-b border-slate-100 pb-4">
          <h3 className="text-sm font-semibold text-slate-900">Change passcode</h3>
          {isOwner ? (
            <form onSubmit={(e) => void handleSubmitChange(e)} className="mt-3 space-y-3">
              <div>
                <label
                  htmlFor="change-current"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Current passcode
                </label>
                <input
                  id="change-current"
                  type="password"
                  autoComplete="current-password"
                  disabled={busy || isLockedOut}
                  value={currentPasscode}
                  onChange={(e) => setCurrentPasscode(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:opacity-60"
                />
              </div>
              <div>
                <label
                  htmlFor="change-new"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  New passcode
                </label>
                <input
                  id="change-new"
                  type="password"
                  autoComplete="new-password"
                  disabled={busy || isLockedOut}
                  value={newPasscode}
                  onChange={(e) => setNewPasscode(e.target.value)}
                  placeholder="At least 6 letters & numbers"
                  className="h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:opacity-60"
                />
              </div>
              <div>
                <label
                  htmlFor="change-confirm"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Confirm new passcode
                </label>
                <input
                  id="change-confirm"
                  type="password"
                  autoComplete="new-password"
                  disabled={busy || isLockedOut}
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:opacity-60"
                />
              </div>

              {isLockedOut && (
                <p className="text-xs font-medium text-amber-800" role="alert">
                  Too many wrong attempts. Wait {lockoutRemainingSec}s before trying again.
                </p>
              )}
              {error && (
                <p className="text-xs text-red-700" role="alert">
                  {error}
                </p>
              )}
              {success && (
                <p className="text-xs font-medium text-emerald-700" role="status">
                  {success}
                </p>
              )}

              <button
                type="submit"
                disabled={busy || isLockedOut}
                className="inline-flex min-h-[40px] w-full items-center justify-center rounded-lg bg-[#1E293B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#334155] disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Updating…' : 'Update passcode'}
              </button>
            </form>
          ) : (
            <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
              Only the owner Google account that first set up the passcode can change or reset
              it.
            </p>
          )}
        </div>

        {/* Honest security disclaimer */}
        <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs leading-relaxed text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <p>
            This passcode gate only stops casual access on the screen and is{' '}
            <strong>not strong security</strong>. Because this app runs in the browser, it
            cannot block someone determined with technical tools. Your Google sign-in and
            private database rules are what protect your synced pages and sessions.
          </p>
        </div>
      </div>
    </div>
  );
}
