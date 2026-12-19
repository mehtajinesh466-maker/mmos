/**
 * Official Master Moves package price list, VAT helpers, and payment method normalization.
 * Reference price list: 12 classes AED 135/class, 24 AED 125, 36 AED 115, 48 AED 105, 60 AED 95, 100 AED 80.
 */

export const OFFICIAL_RATE_TIERS: Array<{ minClasses: number; rate: number }> = [
  { minClasses: 100, rate: 80 },
  { minClasses: 60, rate: 95 },
  { minClasses: 48, rate: 105 },
  { minClasses: 36, rate: 115 },
  { minClasses: 24, rate: 125 },
  { minClasses: 1, rate: 135 },
];

export function getOfficialRateForPackageSize(classes: number): number {
  const n = Number(classes) || 12;
  for (const tier of OFFICIAL_RATE_TIERS) {
    if (n >= tier.minClasses) return tier.rate;
  }
  return 135;
}

export function computeVatBreakdown(exVatTotal: number) {
  const exVat = Math.round(Number(exVatTotal) || 0);
  const vat = Math.round(exVat * 0.05);
  const incVat = exVat + vat;
  return { exVat, vat, incVat };
}

export const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank transfer', label: 'Bank Transfer' },
  { value: 'online', label: 'Online' },
  { value: 'center(POS)', label: 'Center (POS)' },
  { value: 'tabby', label: 'Tabby' },
  { value: 'others', label: 'Others' },
] as const;

export function normalizePaymentMethod(raw?: string | null): string {
  const v = String(raw || '').trim().toLowerCase();
  if (!v || v === '—' || v === '-') return '—';
  if (v.includes('cash')) return 'Cash';
  if (v.includes('bank') || v.includes('transfer')) return 'Bank Transfer';
  if (v.includes('noon') || v.includes('online') || v.includes('stripe') || v.includes('card') || v.includes('link')) return 'Online';
  if (v.includes('pos') || v.includes('mashreq') || v.includes('center')) return 'Center (POS)';
  if (v.includes('tabby')) return 'Tabby';
  if (v.includes('check')) return 'To Check';
  if (v.includes('other')) return 'Others';
  return String(raw).trim();
}
