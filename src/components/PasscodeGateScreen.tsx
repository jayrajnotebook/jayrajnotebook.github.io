import type {User} from 'firebase/auth';
import {
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import {type FormEvent, useState} from 'react';
import {
  REMEMBER_OPTIONS,
  type PasscodeGateConfig,
  type RememberDurationChoice,
} from '../firebase/passcodeService';
import type {PasscodeActionResult, PasscodeGateStatus} from '../hooks/usePasscodeGate';

interface PasscodeGateScreenProps {
  status: PasscodeGateStatus;
  config: PasscodeGateConfig | null;
  user: User | null;
  authReady: boolean;
  rememberChoice: RememberDurationChoice;
  lockoutRemainingSec: number;
  busy: boolean;
  onRetryLoad: () => void;
  onUnlock: (passcode: string, choice: RememberDurationChoice) => Promise<PasscodeActionResult>;
  onSetup: (
    passcode: string,
    confirm: string,
    choice: RememberDurationChoice
  ) => Promise<PasscodeActionResult>;
  onResetAsOwner: (
    passcode: string,
    confirm: string,
    choice: RememberDurationChoice
  ) => Promise<PasscodeActionResult>;
  onSignInForOwner: () => Promise<User | null>;
  onSignOutWrongOwner: () => Promise<void>;
}

function formatCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function PasscodeGateScreen({
  status,
  config,
  user,
  authReady,
  rememberChoice,
  lockoutRemainingSec,
  busy,
  onRetryLoad,
  onUnlock,
  onSetup,
  onResetAsOwner,
  onSignInForOwner,
  onSignOutWrongOwner,
}: PasscodeGateScreenProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [choice, setChoice] = useState<RememberDurationChoice>(rememberChoice);
  const [showText, setShowText] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forgotMode, setForgotMode] = useState(false);
  const [ownerVerifiedForReset, setOwnerVerifiedForReset] = useState(false);

  const isLockedOut = lockoutRemainingSec > 0;

  const handleUnlockSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || isLockedOut) return;
    setError(null);
    const result = await onUnlock(passcode, choice);
    if (!result.ok) {
      setError(result.error ?? 'Wrong passcode.');
      setPasscode('');
    }
  };

  const handleSetupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const result = await onSetup(passcode, confirmPasscode, choice);
    if (!result.ok) {
      setError(result.error ?? 'Could not save passcode.');
    } else {
      setPasscode('');
      setConfirmPasscode('');
    }
  };

  const handleResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const result = await onResetAsOwner(passcode, confirmPasscode, choice);
    if (!result.ok) {
      setError(result.error ?? 'Could not reset passcode.');
    } else {
      setPasscode('');
      setConfirmPasscode('');
      setForgotMode(false);
      setOwnerVerifiedForReset(false);
    }
  };

  const handleOwnerRecoverySignIn = async () => {
    setError(null);
    const signedIn = await onSignInForOwner();
    if (!signedIn) return;
    if (config && signedIn.uid === config.ownerUid) {
      setOwnerVerifiedForReset(true);
      setPasscode('');
      setConfirmPasscode('');
    } else {
      setOwnerVerifiedForReset(false);
      setError(
        'This Google account is not the owner that set up the passcode. Sign in with the original account.'
      );
      await onSignOutWrongOwner();
    }
  };

  const ownerAlreadySignedInForForgot =
    forgotMode &&
    Boolean(config && user && user.uid === config.ownerUid) &&
    ownerVerifiedForReset;

  return (
    <div className="no-print flex min-h-full w-full items-center justify-center bg-[#e6eaef] px-4 py-8 text-slate-900">
      <div className="w-full max-w-sm rounded-2xl border border-slate-300/80 bg-white p-6 shadow-xl sm:p-7">
        {/* Loading */}
        {status === 'loading' && (
          <div className="flex flex-col items-center gap-3 py-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>
            <h1
              className="text-xl font-semibold tracking-tight text-slate-900"
              style={{fontFamily: 'var(--font-paper)'}}
            >
              Jayraj Notebook
            </h1>
            <p className="text-sm text-slate-500">Checking passcode lock…</p>
          </div>
        )}

        {/* Offline with no cached hash */}
        {status === 'offline-no-cache' && (
          <div className="flex flex-col items-center gap-4 py-3 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
              <WifiOff className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1
                className="text-xl font-semibold tracking-tight text-slate-900"
                style={{fontFamily: 'var(--font-paper)'}}
              >
                Jayraj Notebook
              </h1>
              <p className="mt-2 text-sm text-slate-600">
                Connect to the internet once to load the passcode lock on this device.
              </p>
            </div>
            <button
              type="button"
              onClick={onRetryLoad}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-[#1E293B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#334155] cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Try again</span>
            </button>
          </div>
        )}

        {/* First-time setup (no passcode exists yet) */}
        {status === 'needs-setup' && (
          <div>
            <div className="mb-5 flex flex-col items-center text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-800">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              </div>
              <h1
                className="text-xl font-semibold tracking-tight text-slate-900"
                style={{fontFamily: 'var(--font-paper)'}}
              >
                Set up site passcode
              </h1>
              <p className="mt-1.5 text-sm text-slate-600">
                {user
                  ? 'Create the shared passcode required before opening Jayraj Notebook.'
                  : 'Sign in with Google first. Your account becomes the owner who can change or reset this passcode.'}
              </p>
            </div>

            {!user ? (
              <div className="space-y-3">
                <button
                  type="button"
                  disabled={!authReady || busy}
                  onClick={() => void onSignInForOwner()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#1E293B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#334155] disabled:opacity-50 cursor-pointer"
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  <span>Sign in with Google</span>
                </button>
                {error && (
                  <p className="text-center text-xs text-red-700" role="alert">
                    {error}
                  </p>
                )}
              </div>
            ) : (
              <form onSubmit={(e) => void handleSetupSubmit(e)} className="space-y-4">
                <div>
                  <label
                    htmlFor="setup-passcode"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    New passcode
                  </label>
                  <div className="relative">
                    <input
                      id="setup-passcode"
                      type={showText ? 'text' : 'password'}
                      autoComplete="new-password"
                      autoFocus
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="At least 6 letters & numbers"
                      className="h-11 w-full rounded-lg border border-slate-300 bg-slate-50 pr-10 pl-3 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowText((v) => !v)}
                      aria-label={showText ? 'Hide passcode' : 'Show passcode'}
                      className="absolute top-0 right-0 flex h-11 w-10 items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {showText ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="setup-passcode-confirm"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    Confirm passcode
                  </label>
                  <input
                    id="setup-passcode-confirm"
                    type={showText ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPasscode}
                    onChange={(e) => setConfirmPasscode(e.target.value)}
                    placeholder="Re-enter passcode"
                    className="h-11 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="setup-remember"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    Remember on this device
                  </label>
                  <select
                    id="setup-remember"
                    value={choice}
                    onChange={(e) => setChoice(e.target.value as RememberDurationChoice)}
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800 focus:border-[#2563EB] focus:outline-none"
                  >
                    {REMEMBER_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                {error && (
                  <p className="text-xs text-red-700" role="alert">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#1E293B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#334155] disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Saving…' : 'Set passcode'}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Locked screen (normal entry + Forgot passcode owner recovery) */}
        {status === 'locked' && !forgotMode && (
          <div>
            <div className="mb-5 flex flex-col items-center text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-800">
                <Lock className="h-5 w-5" aria-hidden="true" />
              </div>
              <h1
                className="text-xl font-semibold tracking-tight text-slate-900"
                style={{fontFamily: 'var(--font-paper)'}}
              >
                Jayraj Notebook
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Enter the passcode to open the notebook.
              </p>
            </div>

            <form onSubmit={(e) => void handleUnlockSubmit(e)} className="space-y-4">
              <div>
                <label htmlFor="gate-passcode" className="sr-only">
                  Passcode
                </label>
                <div className="relative">
                  <input
                    id="gate-passcode"
                    type={showText ? 'text' : 'password'}
                    autoComplete="current-password"
                    autoFocus
                    disabled={isLockedOut || busy}
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    placeholder="Enter passcode"
                    className="h-11 w-full rounded-lg border border-slate-300 bg-slate-50 pr-10 pl-3 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowText((v) => !v)}
                    aria-label={showText ? 'Hide passcode' : 'Show passcode'}
                    className="absolute top-0 right-0 flex h-11 w-10 items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {showText ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="gate-remember"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Remember on this device
                </label>
                <select
                  id="gate-remember"
                  value={choice}
                  onChange={(e) => setChoice(e.target.value as RememberDurationChoice)}
                  className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-sm text-slate-800 focus:border-[#2563EB] focus:outline-none"
                >
                  {REMEMBER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {isLockedOut ? (
                <p
                  className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-center text-xs font-medium text-amber-800"
                  role="alert"
                >
                  Too many wrong attempts. Wait {formatCountdown(lockoutRemainingSec)}.
                </p>
              ) : (
                error && (
                  <p className="text-center text-xs text-red-700" role="alert">
                    {error}
                  </p>
                )
              )}

              <button
                type="submit"
                disabled={isLockedOut || busy}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#1E293B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#334155] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
              >
                {busy ? 'Checking…' : 'Unlock'}
              </button>
            </form>

            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => {
                  setForgotMode(true);
                  setError(null);
                  setPasscode('');
                  setConfirmPasscode('');
                  setOwnerVerifiedForReset(false);
                }}
                className="text-xs font-medium text-slate-500 underline underline-offset-2 transition-colors hover:text-slate-800 cursor-pointer"
              >
                Forgot passcode?
              </button>
            </div>
          </div>
        )}

        {/* Owner-only Forgot passcode recovery */}
        {status === 'locked' && forgotMode && (
          <div>
            <div className="mb-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setForgotMode(false);
                  setError(null);
                  setPasscode('');
                  setConfirmPasscode('');
                  setOwnerVerifiedForReset(false);
                }}
                aria-label="Back to passcode screen"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <h1 className="text-base font-semibold text-slate-900">Reset passcode</h1>
            </div>

            {!ownerAlreadySignedInForForgot ? (
              <div className="space-y-4">
                <div className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
                  <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
                  <p>
                    Only the owner Google account that first set the passcode can reset it.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleOwnerRecoverySignIn()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#1E293B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#334155] disabled:opacity-50 cursor-pointer"
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  <span>Continue with Google (owner only)</span>
                </button>

                {error && (
                  <p className="text-center text-xs text-red-700" role="alert">
                    {error}
                  </p>
                )}
              </div>
            ) : (
              <form onSubmit={(e) => void handleResetSubmit(e)} className="space-y-4">
                <p className="text-xs text-emerald-700">
                  Owner verified ({user?.email || 'Google account'}). Choose a new passcode.
                </p>

                <div>
                  <label
                    htmlFor="reset-passcode"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    New passcode
                  </label>
                  <div className="relative">
                    <input
                      id="reset-passcode"
                      type={showText ? 'text' : 'password'}
                      autoComplete="new-password"
                      autoFocus
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="At least 6 letters & numbers"
                      className="h-11 w-full rounded-lg border border-slate-300 bg-slate-50 pr-10 pl-3 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowText((v) => !v)}
                      aria-label={showText ? 'Hide passcode' : 'Show passcode'}
                      className="absolute top-0 right-0 flex h-11 w-10 items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                    >
                      {showText ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="reset-passcode-confirm"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    Confirm new passcode
                  </label>
                  <input
                    id="reset-passcode-confirm"
                    type={showText ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPasscode}
                    onChange={(e) => setConfirmPasscode(e.target.value)}
                    placeholder="Re-enter new passcode"
                    className="h-11 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 text-sm text-slate-900 focus:border-[#2563EB] focus:bg-white focus:outline-none"
                  />
                </div>

                {error && (
                  <p className="text-xs text-red-700" role="alert">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#1E293B] px-4 text-sm font-medium text-white transition-colors hover:bg-[#334155] disabled:opacity-50 cursor-pointer"
                >
                  {busy ? 'Saving…' : 'Save new passcode'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
