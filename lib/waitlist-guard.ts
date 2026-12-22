import { isIP } from 'node:net';

export const MAX_BODY_BYTES = 4 * 1024;
export const MAX_EMAIL_LENGTH = 254;

export const RATE_WINDOW_MS = 10 * 60 * 1000;
export const MAX_PER_NETWORK = 5;
export const MAX_GLOBAL = 50;

const ALLOWED_ORIGINS = ['https://www.sterntuning.com', 'https://sterntuning.com'];
const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;

/** Browsers send Origin on every POST, so a missing one is refused too. */
export function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  return process.env.NODE_ENV !== 'production' && LOCAL_ORIGIN.test(origin);
}

/**
 * Reads the body as text, or returns null once it exceeds `maxBytes`.
 * Counts the bytes received: Content-Length is only a hint and can be absent.
 */
export async function readBodyCapped(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > maxBytes) return null;
  if (!request.body) return '';

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const LOCAL_PART = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const DOMAIN_LABEL = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

/** Returns the trimmed address, or null when it is not a plain `local@domain.tld`. */
export function parseEmail(value: string): string | null {
  // Before trimming, so a trailing CR/LF is refused instead of dropped.
  if (CONTROL_CHARS.test(value)) return null;
  const email = value.trim();
  if (email.length > MAX_EMAIL_LENGTH) return null;

  const at = email.lastIndexOf('@');
  const local = email.slice(0, at);
  if (at < 1 || local.length > 64 || !LOCAL_PART.test(local)) return null;

  const labels = email.slice(at + 1).split('.');
  if (labels.length < 2 || !labels.every((label) => DOMAIN_LABEL.test(label))) return null;
  // An all-digit last label is an IPv4 address, not a domain.
  return /^\d+$/.test(labels[labels.length - 1]) ? null : email;
}

/** Expands an IPv6 address that `isIP` accepted into its eight 16-bit groups. */
function ipv6Groups(address: string): number[] {
  const parse = (part: string) =>
    part === ''
      ? []
      : part.split(':').flatMap((group) => {
          if (!group.includes('.')) return [parseInt(group, 16)];
          const [a, b, c, d] = group.split('.').map(Number);
          return [(a << 8) | b, (c << 8) | d];
        });
  const [head, tail] = address.split('::');
  const left = parse(head);
  if (tail === undefined) return left;
  const right = parse(tail);
  return [...left, ...Array<number>(8 - left.length - right.length).fill(0), ...right];
}

/**
 * Rate-limit key for the visitor's network: the IPv4 address, or the IPv6 /64
 * (one subscriber usually controls a whole /64).
 *
 * Only `cf-connecting-ip` is read: Cloudflare overwrites it, while visitors can
 * prepend anything to X-Forwarded-For. Missing or malformed values share one key.
 */
export function networkKey(headers: Headers): string {
  const ip = headers.get('cf-connecting-ip')?.trim() ?? '';
  const version = isIP(ip);
  if (version === 4) return ip;
  if (version !== 6 || ip.includes('%')) return 'unknown';

  const groups = ipv6Groups(ip);
  const isIPv4Mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
  if (isIPv4Mapped) {
    return [groups[6] >> 8, groups[6] & 255, groups[7] >> 8, groups[7] & 255].join('.');
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(':')}::/64`;
}

// Accepted writes inside the window, oldest first. Refused ones are not stored,
// so this never holds more than MAX_GLOBAL entries. Per process: one server runs the site.
let accepted: { key: string; at: number }[] = [];

/** Records a write and returns 0, or returns the seconds to wait when over a limit. */
export function takeWriteSlot(key: string, now = Date.now()): number {
  accepted = accepted.filter((entry) => now - entry.at < RATE_WINDOW_MS);
  const own = accepted.filter((entry) => entry.key === key);

  const blocking =
    own.length >= MAX_PER_NETWORK ? own[0] : accepted.length >= MAX_GLOBAL ? accepted[0] : undefined;
  if (blocking) return Math.ceil((blocking.at + RATE_WINDOW_MS - now) / 1000);

  accepted.push({ key, at: now });
  return 0;
}
