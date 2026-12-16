import { FORMS, type FormDef, type FormId } from './forms';
import { OPS_FORMS, type OpsFormId } from './ops-forms';

export type AnyFormId = FormId | OpsFormId;
export const ALL_FORMS: Record<AnyFormId, FormDef> = { ...FORMS, ...OPS_FORMS };
