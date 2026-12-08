import { Link, Outlet } from 'react-router-dom';
import { Lock, LogIn, Moon, Sun } from 'lucide-react';
import { BrandLogo } from '@/components/BrandLogo';
import { AppLayout } from '@/components/layout/AppLayout';
import { useAuth } from '@/contexts/AuthContext';
import { useSharedPrivate } from '@/contexts/SharedPrivateContext';
import { useTheme } from '@/contexts/ThemeContext';

export function SharedPrivateLayout() {
  const { user, loading, authorized } = useAuth();
  const { unlocked, lockSharedPrivate } = useSharedPrivate();
  const { resolvedTheme, toggleTheme } = useTheme();

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-zinc-50 px-6 dark:bg-zinc-950">
        <BrandLogo />
        <p className="mt-4 text-xs text-zinc-500 dark:text-zinc-400">Loading Shared Private...</p>
      </div>
    );
  }

  // Authenticated Director sees the unified DJV workspace sidebar
  if (user && authorized) {
    return <AppLayout />;
  }

  // Invited viewer sees an isolated PIN-only shell with zero Director-only navigation
  return (
    <div className="flex min-h-screen flex-col bg-zinc-50 pb-[env(safe-area-inset-bottom)] text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="sticky top-0 z-20 flex min-h-16 items-center justify-between border-b border-zinc-200 bg-white/85 px-4 pt-[env(safe-area-inset-top)] backdrop-blur-md sm:px-6 lg:px-8 dark:border-zinc-800 dark:bg-zinc-900/85">
        <div className="flex items-center gap-3">
          <BrandLogo />
          <span className="hidden rounded-full border border-zinc-200 bg-zinc-50 px-2.5 py-0.5 text-[11px] font-medium text-zinc-600 sm:inline-flex dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
            Shared Private
          </span>
        </div>

        <div className="flex items-center gap-2">
          {unlocked && (
            <button
              type="button"
              onClick={lockSharedPrivate}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              <Lock className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Lock Shared Private</span>
            </button>
          )}
          <Link
            to="/login"
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <LogIn className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Director Login</span>
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-xl border border-zinc-200 bg-white p-2 text-zinc-600 transition-colors hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
            aria-label="Toggle color theme"
          >
            {resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
