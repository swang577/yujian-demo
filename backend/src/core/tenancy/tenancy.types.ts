export const MERCHANT_TYPES = ['club', 'venue', 'store', 'organizer'] as const;
export type MerchantType = (typeof MERCHANT_TYPES)[number];

export const MERCHANT_STATUSES = ['draft', 'submitted', 'verified', 'suspended'] as const;
export type MerchantStatus = (typeof MERCHANT_STATUSES)[number];

export const STAFF_ROLES = ['owner', 'manager', 'front_desk', 'coach'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const TENANT_CREATE_PER_HOUR = 5;
export const INVITE_PER_DAY = 20;
export const GEOCODE_PER_HOUR = 60;
export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
export const INVITE_TTL_MS = 7 * DAY_MS;

export interface TenantContext {
  tenantId: string;
  userId: string;
  membershipId: string;
  role: StaffRole;
  merchantStatus: MerchantStatus;
}

export interface ChecklistInput {
  legalName: string;
  usccPresent: boolean;
  businessLicenseAssetId: string | null;
  licensePurposeOk: boolean;
  legalRepresentativeName: string;
  contactPhone: string;
  bankAccountName: string;
  hasPrimaryLocation: boolean;
}

export function seesAllCoachSchedules(role: StaffRole): boolean {
  return role === 'owner' || role === 'manager' || role === 'front_desk';
}

export function canViewCoachSchedule(role: StaffRole, actorUserId: string, coachUserId: string): boolean {
  if (seesAllCoachSchedules(role)) return true;
  return role === 'coach' && actorUserId === coachUserId;
}

export function verificationGaps(input: ChecklistInput): string[] {
  const gaps: string[] = [];
  if (!input.legalName.trim()) gaps.push('legal_name');
  if (!input.usccPresent) gaps.push('uscc');
  if (!input.businessLicenseAssetId || !input.licensePurposeOk) gaps.push('business_license');
  if (!input.legalRepresentativeName.trim()) gaps.push('legal_representative_name');
  if (!input.contactPhone.trim()) gaps.push('contact_phone');
  if (!input.hasPrimaryLocation) gaps.push('primary_location');
  if (!input.bankAccountName.trim()) gaps.push('bank_account_name');
  return gaps;
}

export function submitIssue(input: ChecklistInput): 'PRIMARY_LOCATION_REQUIRED' | 'LEGAL_ENTITY_INCOMPLETE' | null {
  if (!input.hasPrimaryLocation) return 'PRIMARY_LOCATION_REQUIRED';
  const legal = verificationGaps(input).filter((gap) => gap !== 'bank_account_name' && gap !== 'primary_location');
  if (legal.length > 0) return 'LEGAL_ENTITY_INCOMPLETE';
  return null;
}

export function isMerchantOperational(status: MerchantStatus): boolean {
  return status === 'verified';
}
