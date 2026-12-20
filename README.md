# globaltradetravel.com

The Global Trade Travel website and booking system, replacing the WordPress plugin.
Runs on **Cloudflare Workers** with a **D1** database, **Stripe Checkout** for payments and **Resend** for email.

## What's in Phase 1

- Homepage, trips list, trip detail pages, Terms / Cancellation / Privacy pages
- Booking: package, 1–9 travelers (names as on passport), contact details, pay 25% deposit or in full
- Pricing (one place, `src/pricing.ts`): per traveler = price − discount + services; × travelers; + 10% tax; deposit = 25% of the total. The price is locked on the reservation at booking time.
- Stripe Checkout + signed webhook. Every payment is re-read from Stripe and must match the amount, currency and environment before it counts. Repeat webhooks and page refreshes never double-count.
- Seats per package (unpaid checkouts hold a seat for 1 hour)
- Test and live payments are kept apart: the environment comes from the Stripe key, live totals never include test bookings, and a test event can't change a live booking (or the reverse)
- Refunds made in Stripe are recorded automatically
- Confirmation email to the traveler and a new-booking email to staff
- Staff area at `/admin/`: dashboard, reservations, trips and packages editor

Coming next: **Phase 2** traveler accounts + Traveler Portal (documents, visa/flight status, installments). **Phase 3** staff accounts, travel preparation, financial reports and CSV export.

## One-time setup

The D1 database `globaltradetravel` already exists in the Cloudflare account and has the tables and the three 2027 trips.

1. **Connect this repo to Cloudflare**: Cloudflare dashboard → Workers & Pages → Create → Import a repository → `rickyson89/globaltradetravel`.
   - Build command: *(leave empty)*
   - Deploy command: `npx wrangler deploy`
2. **Add secrets** (Worker → Settings → Variables and Secrets → Add, type *Secret*):

   | Name | Value |
   |---|---|
   | `STRIPE_SECRET_KEY` | Stripe secret key. Start with `sk_test_…`, switch to `sk_live_…` to go live |
   | `STRIPE_WEBHOOK_SECRET` | `whsec_…` from step 3 |
   | `ADMIN_PASSWORD` | A long staff password (at least 10 characters) |
   | `SESSION_SECRET` | Any long random text (e.g. 40+ characters) |
   | `RESEND_API_KEY` | Resend API key (emails are skipped until this is set) |

3. **Stripe webhook**: Stripe → Developers → Webhooks → Add endpoint
   `https://<your-worker-address>/stripe/webhook`, events:
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`.
   Copy its signing secret into `STRIPE_WEBHOOK_SECRET`. (Test mode and live mode each need their own endpoint and secret.)
4. **Resend**: verify the `globaltradetravel.com` domain so emails can come from `bookings@globaltradetravel.com`.
5. **Trips**: sign in at `/admin/`, open each trip, set its dates, and add at least one package with a price. Booking opens when a published trip has a package.

## Switching the domain (when ready)

WordPress keeps running until you do this.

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
npm test                               # 66 end-to-end checks
```

Database changes go in a new numbered file in `migrations/`, applied with `npm run db:migrate`.
