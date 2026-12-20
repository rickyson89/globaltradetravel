// One place for every price calculation. All amounts are integer cents.
// Rule (from the GTT spec): per traveler = price − discount + services;
// subtotal × travelers; tax on the subtotal; deposit = deposit% of the total.

export interface PackagePrice {
  price_cents: number;
  discount_cents: number;
  services_cents: number;
  deposit_pct: number;
}

export interface Quote {
  travelers: number;
  unit_price_cents: number;
  unit_discount_cents: number;
  unit_services_cents: number;
  subtotal_cents: number;
  tax_rate_bp: number;
  tax_cents: number;
  total_cents: number;
  deposit_pct: number;
  deposit_cents: number;
  balance_cents: number;
}

export function quote(pkg: PackagePrice, travelers: number, taxRateBp: number): Quote {
  if (!Number.isInteger(travelers) || travelers < 1 || travelers > 20) throw new Error('Invalid number of travelers');
  const discount = Math.min(pkg.discount_cents, pkg.price_cents);
  const unit = pkg.price_cents - discount + pkg.services_cents;
  const subtotal = unit * travelers;
  const tax = Math.round((subtotal * taxRateBp) / 10000);
  const total = subtotal + tax;
  const deposit = Math.round((total * pkg.deposit_pct) / 100);
  return {
    travelers,
    unit_price_cents: pkg.price_cents,
    unit_discount_cents: discount,
    unit_services_cents: pkg.services_cents,
    subtotal_cents: subtotal,
    tax_rate_bp: taxRateBp,
    tax_cents: tax,
    total_cents: total,
    deposit_pct: pkg.deposit_pct,
    deposit_cents: deposit,
    balance_cents: total - deposit,
  };
}

export function money(cents: number): string {
  const neg = cents < 0;
  const v = Math.abs(cents);
  const s = (v / 100).toLocaleString('en-US', { minimumFractionDigits: v % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return (neg ? '−$' : '$') + s;
}

/** Parses "1,250.50" / "$1250" into cents; returns null when not a valid amount. */
export function parseMoney(input: string | undefined | null): number | null {
  if (input == null) return null;
  const s = String(input).replace(/[$,\s]/g, '');
  if (s === '') return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(parseFloat(s) * 100);
}
