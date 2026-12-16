export type Role = 'owner' | 'manager' | 'front_desk' | 'coach';
export const ROLES: Role[] = ['owner', 'manager', 'front_desk', 'coach'];
export type StaffRow = { id: string; userId: string; role: Role; status: 'active' | 'inactive' | string };
export type InviteResult = { id: string; phone: string; role: Role; expiresAt: string; notified: boolean };
export type AcceptResult = { id: string; tenantId: string; userId: string; role: Role; status: string };
