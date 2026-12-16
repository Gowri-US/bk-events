import type { DocStatus, DocType } from '../../generated/prisma/enums.js';

/** Indian tax-id formats (docs/04 B1). */
export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const FSSAI_RE = /^[0-9]{14}$/;

const GST_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** GSTIN check digit (mod-36 weighted). Catches typos before a human reviewer sees them. */
export function isValidGstin(gstin: string): boolean {
  if (!GSTIN_RE.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = GST_CHARS.indexOf(gstin[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36] === gstin[14];
}

/** Characters 3–12 of a GSTIN are the holder's PAN. */
export function gstinMatchesPan(gstin: string, pan: string): boolean {
  return gstin.slice(2, 12) === pan;
}

export interface KycSnapshot {
  businessName?: string | null;
  cityId?: string | null;
  address?: unknown;
  hasLocation: boolean;
  gstin?: string | null;
  panLast4?: string | null;
  fssaiNo?: string | null;
  categoryCount: number;
  /** Union of categories.required_doc_types across the vendor's categories. */
  categoryRequiredDocs: DocType[];
  documents: Array<{ docType: DocType; status: DocStatus }>;
  hasPrimaryBank: boolean;
}

export function requiredDocTypes(s: Pick<KycSnapshot, 'gstin' | 'categoryRequiredDocs'>): DocType[] {
  const set = new Set<DocType>(['ID_PROOF', 'PAN', 'BANK_PROOF', ...s.categoryRequiredDocs]);
  if (s.gstin) set.add('GST_CERT');
  return [...set];
}

/** What's missing before a vendor can submit for verification. Empty array = ready. */
export function kycMissing(s: KycSnapshot): Array<{ field: string; issue: string }> {
  const missing: Array<{ field: string; issue: string }> = [];
  if (!s.businessName) missing.push({ field: 'business_name', issue: 'required' });
  if (!s.cityId || !s.address) missing.push({ field: 'address', issue: 'required' });
  // Map pin is optional: vendor self sign-up has no map; listings carry their own location.
  if (!s.panLast4) missing.push({ field: 'pan', issue: 'required' });
  if (s.categoryCount === 0) missing.push({ field: 'category_ids', issue: 'required' });
  if (s.categoryRequiredDocs.includes('FSSAI') && !s.fssaiNo) missing.push({ field: 'fssai_no', issue: 'required' });
  if (!s.hasPrimaryBank) missing.push({ field: 'bank_account', issue: 'required' });
  for (const type of requiredDocTypes(s)) {
    const usable = s.documents.some((d) => d.docType === type && d.status !== 'REJECTED');
    if (!usable) missing.push({ field: `documents.${type}`, issue: 'required' });
  }
  return missing;
}

/** For admin approval: every required type needs at least one APPROVED document. */
export function unapprovedRequiredDocs(s: Pick<KycSnapshot, 'gstin' | 'categoryRequiredDocs' | 'documents'>): DocType[] {
  return requiredDocTypes(s).filter((type) => !s.documents.some((d) => d.docType === type && d.status === 'APPROVED'));
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 140) || 'vendor'
  );
}
