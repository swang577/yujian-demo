export type ConsentStatus = {
  requiredPending: Array<{ documentId: string; version: string }>;
  sensitivePending: string[];
};

/** Item shape is UNVERIFIED (brief G1): the spec says {documentId,version,title,materialChange,effectiveAt,webPath}. */
export type ConsentDocument = {
  documentId: string;
  version: string;
  title?: string;
  materialChange?: boolean;
  effectiveAt?: string;
  webPath?: string;
};

export type LegalDocument = ConsentDocument & { bodyZh?: string; bodyEn?: string; body?: string };

export const SENSITIVE_CATEGORIES = ['location', 'health_device', 'id_number'] as const;
export type SensitiveCategory = (typeof SENSITIVE_CATEGORIES)[number];

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function isConsentStatus(v: unknown): v is ConsentStatus {
  return (
    isObj(v) &&
    Array.isArray(v.requiredPending) &&
    v.requiredPending.every((d) => isObj(d) && typeof d.documentId === 'string' && typeof d.version === 'string') &&
    Array.isArray(v.sensitivePending) &&
    v.sensitivePending.every((s) => typeof s === 'string')
  );
}

export function isDocumentList(v: unknown): v is { documents: ConsentDocument[] } {
  return isObj(v) && Array.isArray(v.documents) && v.documents.every((d) => isObj(d) && typeof d.documentId === 'string' && typeof d.version === 'string');
}

export function isLegalDocument(v: unknown): v is LegalDocument {
  return isObj(v) && typeof v.documentId === 'string' && typeof v.version === 'string';
}

/** The published children_privacy version, or null when the document is missing (blocked state, gap G1). */
export function childrenPrivacyVersion(docs: ConsentDocument[]): string | null {
  return docs.find((d) => d.documentId === 'children_privacy')?.version ?? null;
}
