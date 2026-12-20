#!/usr/bin/env bash
# Clears local test data and restores the three seeded trips and restarts the fake Stripe/Resend server.
cd "$(dirname "$0")/.."
npx wrangler d1 execute globaltradetravel --local --command "DELETE FROM refunds; DELETE FROM notes; DELETE FROM document_chunks; DELETE FROM documents; DELETE FROM audit_log; DELETE FROM stripe_events; DELETE FROM payments; DELETE FROM travelers; DELETE FROM reservations; DELETE FROM packages; DELETE FROM staff; DELETE FROM login_tokens; DELETE FROM reminders_sent; DELETE FROM trips;" >/dev/null 2>&1
npx wrangler d1 execute globaltradetravel --local --file migrations/0002_seed_trips.sql >/dev/null 2>&1
pkill -f fake-services.mjs; (node test/fake-services.mjs > /tmp/fake.log 2>&1 &); sleep 1
