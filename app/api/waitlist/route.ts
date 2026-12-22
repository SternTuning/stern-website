import { loadEnvConfig } from '@next/env';
import { NextResponse } from 'next/server';
import { getResend, isResendConfigured } from '@/lib/resend';
import {
  MAX_BODY_BYTES,
  isAllowedOrigin,
  networkKey,
  parseEmail,
  readBodyCapped,
  takeWriteSlot,
} from '@/lib/waitlist-guard';

// Force-load .env.local so API route sees it (avoids Next/Windows loading-order issues)
loadEnvConfig(process.cwd());

const RESEND_FROM_EMAIL = process.env.RESEND_FROM_EMAIL || 'onboarding@resend.dev';

// Only use audience ID if it looks like a real Resend ID (not the placeholder)
const RAW_AUDIENCE_ID = process.env.RESEND_WAITLIST_AUDIENCE_ID;
const RESEND_WAITLIST_AUDIENCE_ID =
  RAW_AUDIENCE_ID &&
  !/optional|placeholder|your-|example/i.test(RAW_AUDIENCE_ID)
    ? RAW_AUDIENCE_ID
    : undefined;

function fail(status: number, error: string, headers?: HeadersInit) {
  return NextResponse.json({ error }, { status, headers });
}

/** Resend error messages can quote addresses, so only the code and status are logged. */
function describeResendError(error: { name: string; statusCode: number | null }) {
  return `${error.name} (${error.statusCode ?? 'no status'})`;
}

export async function POST(request: Request) {
  try {
    if (!isAllowedOrigin(request.headers.get('origin'))) {
      return fail(403, 'Request not allowed');
    }

    const raw = await readBodyCapped(request, MAX_BODY_BYTES);
    if (raw === null) return fail(413, 'Request too large');

    let body: { email?: unknown } | null;
    try {
      body = JSON.parse(raw);
    } catch {
      return fail(400, 'Invalid request');
    }

    const input = typeof body?.email === 'string' ? body.email : '';
    if (!input.trim()) return fail(400, 'Email is required');
    const email = parseEmail(input);
    if (!email) return fail(400, 'Invalid email address');

    if (!isResendConfigured()) {
      console.error('[waitlist] RESEND_API_KEY is not set; signup refused');
      return fail(503, 'Signups are temporarily unavailable. Please try again later.');
    }

    const retryAfter = takeWriteSlot(networkKey(request.headers));
    if (retryAfter > 0) {
      return fail(429, 'Too many requests. Please try again later.', {
        'Retry-After': String(retryAfter),
      });
    }

    const resend = getResend();
    // Add to Resend Audience only if key has Contacts permission (skip when key is "send only")
    const payload: { email: string; audienceId?: string } = { email };
    if (RESEND_WAITLIST_AUDIENCE_ID) payload.audienceId = RESEND_WAITLIST_AUDIENCE_ID;
    const contactResult = await resend.contacts.create(payload);
    if (contactResult.error) {
      const isSendOnlyKey = contactResult.error.statusCode === 401 && contactResult.error.name === 'restricted_api_key';
      if (isSendOnlyKey) {
        if (process.env.NODE_ENV === 'development') {
          console.info('[waitlist] API key is send-only; skipping Contacts. Sending confirmation email.');
        }
      } else {
        console.error('[waitlist] Resend contact failed:', describeResendError(contactResult.error));
        return fail(500, 'Could not add to waitlist');
      }
    }

    // Send confirmation email (works with send-only keys)
    const { error: sendError } = await resend.emails.send({
      from: RESEND_FROM_EMAIL,
      to: email,
      subject: "You're on the STERN waitlist",
      html: '<p>Thanks for signing up. We’ll be in touch when early access is ready.</p><p>— STERN</p>',
    });
    if (sendError) {
      const isUnverifiedDomain = sendError.statusCode === 403 && sendError.name === 'validation_error';
      if (!isUnverifiedDomain) {
        console.error('[waitlist] Resend send failed:', describeResendError(sendError));
        return fail(500, 'Could not send confirmation email');
      }
      // Resend only allows sending to your own email until you verify a domain. Still count as success.
      console.warn(
        '[waitlist] Confirmation email not sent: verify a domain at resend.com/domains and set RESEND_FROM_EMAIL to an address on that domain.'
      );
    }
    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (err) {
    // The message may contain visitor input; the name is enough to tell failures apart.
    console.error('[waitlist] Unexpected error:', err instanceof Error ? err.name : typeof err);
    return fail(500, 'Something went wrong');
  }
}
