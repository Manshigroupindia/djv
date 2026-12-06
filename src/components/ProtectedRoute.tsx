import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { BrandLogo } from './BrandLogo';

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, authorized } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-zinc-50 px-6 dark:bg-zinc-950">
        <BrandLogo />
        <div className="mt-6 flex items-center gap-2.5 text-xs font-medium tracking-wide text-zinc-500 uppercase dark:text-zinc-400">
          <span className="h-2 w-2 animate-pulse rounded-full bg-zinc-900 dark:bg-zinc-100" />
          Verifying Director Session
        </div>
      </div>
    );
  }

  if (!user || !authorized) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
}
