import { describe, expect, it, beforeEach } from 'vitest';
import { act, screen } from '@testing-library/react';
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

  it('allows responder and operator on responder routes but blocks them on approver/admin routes', () => {
    seedAuthSession('responder');
    const { rerender } = renderWithProviders(
      <RoleGuard requiredRole="responder">
        <div>Responder Allowed</div>
      </RoleGuard>,
    );
    expect(screen.getByText('Responder Allowed')).toBeInTheDocument();

    rerender(
      <RoleGuard requiredRole="approver">
        <div>Approver Only</div>
      </RoleGuard>,
    );
    expect(screen.getByText('Access restricted')).toBeInTheDocument();

    act(() => {
      seedAuthSession('operator');
    });
    rerender(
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

  it('allows approver on approver routes but blocks approver on admin routes', () => {
    seedAuthSession('approver');
    const { rerender } = renderWithProviders(
      <RoleGuard requiredRole="approver">
        <div>Approver Allowed</div>
      </RoleGuard>,
    );
    expect(screen.getByText('Approver Allowed')).toBeInTheDocument();

    rerender(
      <RoleGuard requiredRole="admin">
        <div>Admin Only</div>
      </RoleGuard>,
    );
    expect(screen.getByText('Access restricted')).toBeInTheDocument();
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
