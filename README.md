# globaltradetravel.com

The Global Trade Travel website and booking system, replacing the WordPress plugin.
Runs on **Cloudflare Workers** with a **D1** database, **Stripe Checkout** for payments and **Resend** for email.

## What it does

**Public site** — homepage, trips list, trip pages, Terms / Cancellation / Privacy.

**Booking** — package, 1–9 travelers (names as on passport), contact details, pay the 25% deposit or in full on Stripe Checkout. Pricing lives in one place (`src/pricing.ts`): per traveler = price − discount + services; × travelers; + 10% tax; deposit = 25% of the total. The price is locked on the reservation. Seat limits per package.

**Traveler Portal** (`/portal/`) — travelers sign in with their email + reservation code (or an emailed one-time link), and are signed in automatically right after paying. They see next steps, pay installments (min $50, up to 18), get receipts, upload documents **only after staff request them**, follow visa and flight status, and add an emergency contact (locked once the flight is booked). Cancellations are by email.

**Financing** (`src/finance.ts`) — interest-free for 90 days from the deposit; after that a one-time 5% charge on the principal still unpaid, stored once; balance due 30 days before departure; cancelled bookings are never charged. Refunds never put money back on the balance.

**GTT Manager** (`/admin/`) — staff sign in with email + password.
- Owner: `business@globaltradetravel.com` + the `ADMIN_PASSWORD` secret. Add team members under **Staff** (roles: *staff* = reservations and travel preparation; *admin* = also prices, money, reports, staff). New members choose their own password at first sign-in; deactivating someone signs them out immediately.
- Dashboard with what needs attention: documents to review, balances due within 30 days, confirmed bookings with no documents requested, upcoming trips.
- One page per reservation: request documents (one email per batch), view / approve / ask again with a note, visa and flight status (optionally emailing the traveler), manual payments (Zelle, cash…) and refunds, team notes, cancel, email a portal sign-in link, full history.
- Travel preparation: every confirmed traveler with document, visa, flight and emergency-contact progress; filter by trip or what's missing; request standard documents for a whole trip in one click.
- Financial reports by date range and trip with CSV export. Live and test money are never mixed.

**Payments safety** — every Stripe payment is re-read from Stripe and must match amount, currency and environment. Repeat webhooks and page refreshes never double-count. Installments never create reservations. Test events can't touch live bookings (or the reverse). Card refunds in Stripe are recorded automatically.

**Daily job** (15:00 UTC) — expires unpaid checkouts, applies the 5% finance charge when due, and sends one-time reminders (interest-free period ending, balance due soon / past due, weekly "documents still needed").

**Documents** are stored in the D1 database in chunks (max 10 MB per file; PDF/JPG/PNG/WEBP/HEIC, checked by content, not file name).

## One-time setup

The D1 database `globaltradetravel` already exists in the Cloudflare account and has the tables and the three 2027 trips.

1. **Cloudflare** — done: the Worker `globaltradetravel` is connected to this repo and deploys from `main`
   (if pushes don't deploy on their own, give the Cloudflare GitHub app access to this repo in GitHub → Settings → Applications).
2. **Add secrets** (Worker → Settings → Variables and Secrets → Add, type *Secret*):

   | Name | Value |
   |---|---|
   | `STRIPE_SECRET_KEY` | Stripe secret key. Start with `sk_test_…`, switch to `sk_live_…` to go live |
   | `STRIPE_WEBHOOK_SECRET` | `whsec_…` from step 3 |
   | `ADMIN_PASSWORD` | ✔ set — owner password for GTT Manager |
   | `SESSION_SECRET` | ✔ set |
   | `RESEND_API_KEY` | ✔ set — emails send once the Resend DNS records are added for globaltradetravel.com |

3. **Stripe webhook**: Stripe → Developers → Webhooks → Add endpoint
   `https://<your-worker-address>/stripe/webhook`, events:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`.
   Copy its signing secret into `STRIPE_WEBHOOK_SECRET`. (Test mode and live mode each need their own endpoint and secret.)
4. **Resend**: verify the `globaltradetravel.com` domain so emails can come from `bookings@globaltradetravel.com`.
5. **Trips**: sign in at `/admin/`, open each trip, set its dates, and add at least one package with a price. Booking opens when a published trip has a package.

## Switching the domain (when ready)

WordPress keeps running until you do this.

1. In `wrangler.jsonc` set `SITE_URL` to `https://globaltradetravel.com` (used by the daily reminder emails).
1. Run `scripts/fetch-images.sh` and commit `public/images/` so photos no longer come from WordPress. Then remove `LEGACY_IMAGE_BASE` from `wrangler.jsonc`.
2. Add `globaltradetravel.com` to Cloudflare and move its nameservers from HostGator.
3. Worker → Settings → Domains & Routes → add `globaltradetravel.com` and `www.globaltradetravel.com`.
4. Update the Stripe webhook URL to `https://globaltradetravel.com/stripe/webhook`.
5. Replace the placeholder Terms and Privacy text in `src/policies.ts` with your final policies.

## Developing locally

```
npm install
cp .dev.vars.example .dev.vars        # fill in values
npx wrangler d1 migrations apply globaltradetravel --local
node test/fake-services.mjs &          # fake Stripe + Resend on :8788
npx wrangler dev                       # http://127.0.0.1:8787
# with SERVICE_FEE_BP="0" in .dev.vars (these tests' amounts have no service fee):
./test/reset.sh && node test/e2e.mjs && node test/e2e2.mjs && node test/e2e3.mjs && ./test/reset.sh && node test/e2e4.mjs && ./test/reset.sh && node test/e2e5.mjs
# then set SERVICE_FEE_BP="300", restart wrangler dev, and:
./test/reset.sh && node test/e2e6.mjs        # 283 end-to-end checks in total
                                       # (e2e3 needs `wrangler dev --test-scheduled`)
```

Database changes go in a new numbered file in `migrations/`, applied with `npm run db:migrate` before deploying.
