import type { Role } from '@opspilot/shared';

/** Roles permitted to triage, reinvestigate, propose/dry-run actions, reject actions, and edit drafts. */
export const RESPONDER_ROLES: Role[] = ['operator', 'responder', 'approver', 'admin'];

/** Roles permitted to approve low/medium risk remediation actions (`operator` retained as Wave 1 alias). */
export const APPROVER_ROLES: Role[] = ['operator', 'approver', 'admin'];

/** Roles with full administrative privileges (users, org settings, kill switch, API keys, audit verify, high-risk). */
export const ADMIN_ROLES: Role[] = ['admin'];

export function canApproveRisk(role: Role, risk: 'low' | 'medium' | 'high'): boolean {
  if (role === 'admin') return true;
  if (risk === 'high') return false;
  return role === 'approver' || role === 'operator';
}
