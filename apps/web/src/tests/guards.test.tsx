import { describe, expect, it, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { AuthGuard, RoleGuard } from '@/components/auth/RoleGuard';
import { clearAuthSession, renderWithProviders, seedAuthSession } from './testUtils';

describe('AuthGuard & RoleGuard', () => {
  beforeEach(() => {
    clearAuthSession();
  });

  it('redirects unauthenticated users to /login', () => {
    renderWithProviders(
      <Routes>
        <Route
          path="/protected"
          element={
            <AuthGuard>
              <div>Secret Control Room</div>
            </AuthGuard>
          }
        />
        <Route path="/login" element={<div>Login Page Redirect</div>} />
      </Routes>,
      { route: '/protected' },
    );

    expect(screen.getByText('Login Page Redirect')).toBeInTheDocument();
  });

  it('blocks viewer role from operator-protected route', () => {
    seedAuthSession('viewer');
    renderWithProviders(
      <RoleGuard requiredRole="operator">
        <div>Approvals Queue Secret</div>
      </RoleGuard>,
    );

    expect(screen.getByText('Access restricted')).toBeInTheDocument();
    expect(screen.queryByText('Approvals Queue Secret')).not.toBeInTheDocument();
  });

  it('allows operator role on operator route but blocks on admin route', () => {
    seedAuthSession('operator');
    const { rerender } = renderWithProviders(
      <RoleGuard requiredRole="operator">
        <div>Operator Allowed</div>
      </RoleGuard>,
    );
    expect(screen.getByText('Operator Allowed')).toBeInTheDocument();

    rerender(
      <RoleGuard requiredRole="admin">
        <div>Admin Only Content</div>
      </RoleGuard>,
    );
    expect(screen.getByText('Access restricted')).toBeInTheDocument();
    expect(screen.queryByText('Admin Only Content')).not.toBeInTheDocument();
  });

  it('allows admin role on admin route', () => {
    seedAuthSession('admin');
    renderWithProviders(
      <RoleGuard requiredRole="admin">
        <div>Admin Allowed</div>
      </RoleGuard>,
    );
    expect(screen.getByText('Admin Allowed')).toBeInTheDocument();
  });
});
