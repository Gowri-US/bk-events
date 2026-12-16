/** GST helpers for tax invoices (docs/13 §18.8). Rates/rules need CA sign-off [A]. */

/** GST state codes for states we expect to serve first; extend as the platform expands (docs/08 AD-12). */
export const STATE_CODES: Record<string, string> = {
  kerala: '32',
  'tamil nadu': '33',
  karnataka: '29',
  'andhra pradesh': '37',
  telangana: '36',
  goa: '30',
  maharashtra: '27',
  delhi: '07',
  puducherry: '34',
  'lakshadweep': '31',
};

export function stateCode(stateName: string | null | undefined, fallback: string): string {
  return STATE_CODES[(stateName ?? '').trim().toLowerCase()] ?? fallback;
}

/** GSTIN's first two digits are the supplier's state. */
export function stateOfGstin(gstin: string | null | undefined): string | null {
  return gstin && /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : null;
}

/** Indian financial year (April–March) as used in invoice series, e.g. 2026-11-12 → "26-27". */
export function financialYear(d: Date): string {
  const ist = new Date(d.getTime() + 5.5 * 3_600_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/** Intra-state → CGST + SGST (half each, odd paisa to SGST); inter-state → IGST. */
export function splitGst(taxMinor: bigint, supplierState: string, placeOfSupply: string) {
  if (supplierState !== placeOfSupply) return { cgst: 0n, sgst: 0n, igst: taxMinor };
  const cgst = taxMinor / 2n;
  return { cgst, sgst: taxMinor - cgst, igst: 0n };
}

/** GST invoice numbers: ≤ 16 chars, unique per supplier per FY (Rule 46). */
export function formatNumber(prefix: string, fy: string, seq: bigint): string {
  const n = `${prefix}/${fy}/${String(seq).padStart(16 - prefix.length - fy.length - 2, '0')}`;
  if (n.length > 16) throw new Error(`Invoice number too long: ${n}`);
  return n;
}
