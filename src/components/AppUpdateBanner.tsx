import {RefreshCw} from 'lucide-react';

interface AppUpdateBannerProps {
  visible: boolean;
  updating: boolean;
  onRefresh: () => void;
}

export function AppUpdateBanner({visible, updating, onRefresh}: AppUpdateBannerProps) {
  if (!visible) return null;

  return (
    <button
      type="button"
      onClick={onRefresh}
      disabled={updating}
      className="no-print sticky top-0 z-50 flex w-full items-center justify-center gap-2 bg-[#1E293B] px-3 py-2.5 text-center text-xs font-medium text-white shadow-sm transition-colors hover:bg-[#334155] disabled:opacity-75 sm:text-sm cursor-pointer"
      role="status"
      aria-live="polite"
    >
      <RefreshCw
        className={`h-3.5 w-3.5 shrink-0 ${updating ? 'animate-spin' : ''}`}
        aria-hidden="true"
      />
      <span>{updating ? 'Updating…' : 'Update available, tap to refresh'}</span>
    </button>
  );
}
