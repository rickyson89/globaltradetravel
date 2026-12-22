// One place for every price calculation. All amounts are integer cents.
// Rule (from the GTT spec): per traveler = price − discount + services;
// subtotal = that × travelers + additional services (visa, flights); tax on the subtotal;
// service fee = 3% of (subtotal + tax); deposit = deposit% of the total.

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
  visa_unit_cents: number;
  flight_unit_cents: number;
  visa_count: number;
  flight_count: number;
  addons_cents: number;
  service_fee_bp: number;
  service_fee_cents: number;
}

/** Additional services chosen at booking: how many travelers took each, at what price per traveler. */
export interface Addons { visa_unit_cents: number; visa_count: number; flight_unit_cents: number; flight_count: number }
export const NO_ADDONS: Addons = { visa_unit_cents: 0, visa_count: 0, flight_unit_cents: 0, flight_count: 0 };

/** Departure airports travelers can rank for the Flights service (code → label). */
export const AIRPORTS: Record<string, string> = {
  MIA: 'Miami / Fort Lauderdale (MIA, FLL)',
  MCO: 'Orlando (MCO)',
  SEA: 'Seattle (SEA)',
  IAH: 'Houston (IAH, HOU)',
  DFW: 'Dallas (DFW, DAL)',
  ATL: 'Atlanta (ATL)',
  NYC: 'New York City (JFK, LGA, EWR)',
  SFO: 'San Francisco (SFO)',
  LAX: 'Los Angeles (LAX)',
};

/** Valid only when it is exactly 3 different known airports. */
export function validAirports(codes: string[]): boolean {
  return codes.length === 3 && new Set(codes).size === 3 && codes.every((c) => c in AIRPORTS);
}

export function quote(pkg: PackagePrice, travelers: number, taxRateBp: number, addons: Addons = NO_ADDONS, serviceFeeBp = 0): Quote {
  if (!Number.isInteger(travelers) || travelers < 1 || travelers > 20) throw new Error('Invalid number of travelers');
  const discount = Math.min(pkg.discount_cents, pkg.price_cents);
  const unit = pkg.price_cents - discount + pkg.services_cents;
  if (addons.visa_count > travelers || addons.flight_count > travelers || addons.visa_count < 0 || addons.flight_count < 0) throw new Error('Invalid add-ons');
  const addonsTotal = addons.visa_unit_cents * addons.visa_count + addons.flight_unit_cents * addons.flight_count;
  const subtotal = unit * travelers + addonsTotal;
  const tax = Math.round((subtotal * taxRateBp) / 10000);
  const fee = Math.round(((subtotal + tax) * serviceFeeBp) / 10000); // Booking & Payment Service Fee on trip + tax
  const total = subtotal + tax + fee;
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
    visa_unit_cents: addons.visa_unit_cents,
    flight_unit_cents: addons.flight_unit_cents,
    visa_count: addons.visa_count,
    flight_count: addons.flight_count,
    addons_cents: addonsTotal,
    service_fee_bp: serviceFeeBp,
    service_fee_cents: fee,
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
