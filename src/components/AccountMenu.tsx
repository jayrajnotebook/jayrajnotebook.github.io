import type {User} from 'firebase/auth';
import {LogIn, LogOut, RefreshCw} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {CloudSyncState} from '../types/notebook';

interface AccountMenuProps {
  user: User | null;
  authReady: boolean;
  syncState: CloudSyncState;
  isOnline: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  onSyncNow: () => void;
}

export function AccountMenu({
  user,
  authReady,
  syncState,
  isOnline,
  onSignIn,
  onSignOut,
  onSyncNow,
}: AccountMenuProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  if (!authReady) {
    return null;
  }

  if (!user) {
    return (
      <button
        type="button"
        onClick={onSignIn}
        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-sm font-medium text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] whitespace-nowrap shrink-0 cursor-pointer md:px-3"
      >
        <LogIn className="h-4 w-4" aria-hidden="true" />
        <span className="hidden md:inline">Sign in</span>
      </button>
    );
  }

  const initial = (user.displayName || user.email || 'J').charAt(0).toUpperCase();
  const syncLabel =
    syncState === 'synced'
      ? 'Saved online ✓'
      : syncState === 'syncing'
        ? 'Syncing…'
        : 'Not synced yet';

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Account and sync options"
        aria-expanded={open}
        className="inline-flex h-[38px] w-[38px] items-center justify-center overflow-hidden rounded-full border border-slate-300 bg-slate-100 text-sm font-semibold text-slate-800 transition-colors hover:border-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] cursor-pointer"
      >
        {user.photoURL ? (
          <img
            src={user.photoURL}
            alt={user.displayName || 'Google account'}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        ) : (
          <span>{initial}</span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-2 w-64 rounded-xl border border-slate-200 bg-white p-3 shadow-xl z-50"
        >
          <div className="border-b border-slate-100 pb-3">
            <p className="truncate text-sm font-semibold text-slate-900">
              {user.displayName || 'Signed in'}
            </p>
            {user.email && (
              <p className="truncate text-xs text-slate-500">{user.email}</p>
            )}
            <p
              className={`mt-2 text-xs font-medium ${
                syncState === 'synced' ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {syncLabel}
            </p>
          </div>

          <div className="mt-2 flex flex-col gap-1">
            <button
              type="button"
              disabled={!isOnline || syncState === 'syncing'}
              onClick={() => {
                onSyncNow();
                setOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>Sync now</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onSignOut();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-slate-700 transition-colors hover:bg-slate-100 cursor-pointer"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>

          <p className="mt-2 border-t border-slate-100 pt-2 text-[11px] leading-snug text-slate-400">
            Signing out keeps your pages safely saved on this device.
          </p>
        </div>
      )}
    </div>
  );
}
