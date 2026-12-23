import type { ReactNode } from 'react';
import { Navigate, useLocation, Link } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import type { Role } from '@opspilot/shared';
import { useAuthStore } from '@/stores/authStore';
import { hasRequiredRole } from '@/lib/severity';
import { Button, Card, CardContent } from '@/components/ui';

export function AuthGuard({ children }: { children: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const isInitialized = useAuthStore((s) => s.isInitialized);
  const location = useLocation();

  if (!isInitialized) {
    return (
      <div className="min-h-screen bg-canvas text-fg flex items-center justify-center p-6">
        <div className="text-sm text-fg-muted animate-pulse" role="status">
          Restoring session…
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  return <>{children}</>;
}

export function RoleGuard({
  requiredRole,
  children,
}: {
  requiredRole: Role;
  children: ReactNode;
}) {
  const user = useAuthStore((s) => s.user);
  const isInitialized = useAuthStore((s) => s.isInitialized);
  const location = useLocation();

  if (!isInitialized) {
    return (
      <div className="min-h-screen bg-canvas text-fg flex items-center justify-center p-6">
        <div className="text-sm text-fg-muted animate-pulse" role="status">
          Verifying access…
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (!hasRequiredRole(user.role, requiredRole)) {
    return (
      <div className="max-w-lg mx-auto py-12">
        <Card className="border-danger-border">
          <CardContent className="text-center space-y-4 py-8">
            <div className="h-12 w-12 rounded-full bg-danger-bg border border-danger-border mx-auto flex items-center justify-center">
              <ShieldAlert className="h-6 w-6 text-danger" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-semibold text-fg">Access restricted</h1>
              <p className="text-sm text-fg-secondary mt-1.5">
                This route requires <span className="font-mono font-semibold text-fg">{requiredRole}</span>{' '}
                role or higher. Your current role is{' '}
                <span className="font-mono font-semibold text-accent">{user.role}</span>.
              </p>
            </div>
            <Link to="/dashboard">
              <Button variant="secondary" size="sm">
                Return to Overview
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}
