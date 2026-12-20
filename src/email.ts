// Branded transactional email via Resend's HTTP API. Silently skipped when RESEND_API_KEY is not set.
import { escape } from './views/html';

export interface MailEnv { RESEND_API_KEY?: string; MAIL_FROM?: string; STAFF_EMAIL?: string; SITE_URL: string; RESEND_API_BASE?: string }

export async function sendMail(env: MailEnv, to: string, subject: string, html: string, replyTo?: string): Promise<boolean> {
  if (!env.RESEND_API_KEY) return false;
  const res = await fetch((env.RESEND_API_BASE || 'https://api.resend.com') + '/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM || 'Global Trade Travel <bookings@globaltradetravel.com>',
      to: [to], subject, html,
      reply_to: replyTo || env.STAFF_EMAIL || 'business@globaltradetravel.com',
    }),
  });
  return res.ok;
}

/** Wraps a message in the Global Trade Travel email frame. `body` must already be safe HTML. */
export function emailFrame(env: MailEnv, title: string, body: string, button?: { label: string; url: string }): string {
  const btn = button
    ? `<p style="margin:28px 0"><a href="${escape(button.url)}" style="background:#d6ad60;color:#0b1d35;text-decoration:none;font-weight:700;padding:14px 26px;border-radius:999px;display:inline-block">${escape(button.label)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f7f4ee;font-family:Arial,Helvetica,sans-serif;color:#1c2533">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f7f4ee;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#0b1d35;padding:22px 28px;color:#ffffff;font-family:Georgia,serif;font-size:22px">Global Trade Travel</td></tr>
<tr><td style="padding:30px 28px 10px"><h1 style="margin:0 0 16px;font-family:Georgia,serif;font-weight:400;font-size:26px;color:#0b1d35">${escape(title)}</h1>${body}${btn}</td></tr>
<tr><td style="padding:18px 28px 26px;font-size:13px;color:#5a6475;border-top:1px solid #ece6da">Questions? Email <a href="mailto:business@globaltradetravel.com" style="color:#8a6420">business@globaltradetravel.com</a> or WhatsApp <a href="https://wa.me/19414679063" style="color:#8a6420">+1 941-467-9063</a>.<br>${escape(env.SITE_URL)}</td></tr>
</table></td></tr></table></body></html>`;
}
