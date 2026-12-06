import { Bell, Home, Upload, User } from 'lucide-react';
import type { MainView, View } from '@/hooks/useNavigation';

interface SideRailProps {
  activeView: View;
  onChange: (view: MainView) => void;
  disabled?: boolean;
  unreadCount?: number;
}

const ITEMS: { view: MainView; icon: typeof Home; label: string }[] = [
  { view: 'home', icon: Home, label: 'Feed' },
  { view: 'upload', icon: Upload, label: 'Upload' },
  { view: 'inbox', icon: Bell, label: 'Inbox' },
  { view: 'profile', icon: User, label: 'Profile' },
];

export function SideRail({ activeView, onChange, disabled, unreadCount = 0 }: SideRailProps) {
  return (
    <nav
      className={`side-rail transition-opacity duration-300 ${
        disabled ? 'pointer-events-none opacity-40 select-none cursor-not-allowed' : ''
      }`}
      aria-label="Main navigation"
      aria-disabled={disabled}
    >
      {ITEMS.map(({ view, icon: Icon, label }) => {
        const active = view === activeView;
        return (
          <button
            key={view}
            disabled={disabled}
            onClick={() => {
              if (!disabled) onChange(view);
            }}
            className="flex w-full flex-col items-center gap-1 rounded-xl py-3 transition-colors hover:bg-white/5"
            aria-current={active ? 'page' : undefined}
          >
            {view === 'upload' ? (
              <span className={`flex h-9 w-12 items-center justify-center rounded-xl ${active ? 'bg-accent text-white' : 'bg-white text-black'}`}>
                <Icon className="h-5 w-5" strokeWidth={2.4} />
              </span>
            ) : (
              <span className="relative">
                <Icon
                  className={`h-6 w-6 transition-colors ${active ? 'text-accent' : 'text-white/50'}`}
                  strokeWidth={active ? 2.5 : 2}
                />
                {view === 'inbox' && unreadCount > 0 && (
                  <span
                    aria-label={`${unreadCount} unread notifications`}
                    className="absolute -right-1.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 text-[9px] font-bold text-white"
                  >
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </span>
            )}
            <span
              className={`text-[11px] transition-colors ${active ? 'text-white' : 'text-white/50'}`}
            >
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
