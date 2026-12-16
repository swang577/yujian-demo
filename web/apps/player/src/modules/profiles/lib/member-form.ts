import { ageOn, isIsoDate } from '@/lib/time';
import type { HouseholdSummary } from './types';

export type MemberFormInput = { name: string; sex: string; dateOfBirth: string; relationship: string };
export type MemberFormErrors = Partial<Record<'name' | 'sex' | 'dateOfBirth' | 'relationship', 'required' | 'tooLong' | 'invalidDate' | 'future' | 'selfUnder14' | 'selfTaken'>>;

export function validateMember(input: MemberFormInput, today: string, household?: HouseholdSummary): MemberFormErrors {
  const e: MemberFormErrors = {};
  const name = input.name.trim();
  if (!name) e.name = 'required';
  else if (name.length > 80) e.name = 'tooLong';
  if (!['male', 'female', 'unspecified'].includes(input.sex)) e.sex = 'required';
  if (!input.dateOfBirth) e.dateOfBirth = 'required';
  else if (!isIsoDate(input.dateOfBirth)) e.dateOfBirth = 'invalidDate';
  else if (input.dateOfBirth > today) e.dateOfBirth = 'future';
  if (input.relationship !== 'self' && input.relationship !== 'child') e.relationship = 'required';
  else if (input.relationship === 'self') {
    if (household?.members.some((m) => m.who === 'self')) e.relationship = 'selfTaken';
    else if (!e.dateOfBirth && input.dateOfBirth && ageOn(input.dateOfBirth, today) < 14) e.relationship = 'selfUnder14';
  }
  return e;
}

export function householdHasSelf(household?: HouseholdSummary): boolean {
  return Boolean(household?.members.some((m) => m.who === 'self'));
}

export const MEMBER_LIMIT = 8;
