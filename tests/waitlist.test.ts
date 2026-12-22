import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { createContact, sendEmail } = vi.hoisted(() => ({
  createContact: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock('resend', () => ({
  Resend: class {
    contacts = { create: createContact };
    emails = { send: sendEmail };
  },
}));
// Keep a developer's .env files out of the tests.
vi.mock('@next/env', () => ({ loadEnvConfig: () => undefined }));

const SITE = 'https://www.sterntuning.com';
const VISITOR = 'visitor@example.com';

let POST: (request: Request) => Promise<Response>;
let logged: string;

type Options = { origin?: string | null; ip?: string; headers?: Record<string, string> };

function post(body: BodyInit, { origin = SITE, ip, headers }: Options = {}) {
  const init: RequestInit & { duplex: 'half' } = {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(origin === null ? {} : { origin }),
      ...(ip === undefined ? {} : { 'cf-connecting-ip': ip }),
      ...headers,
    },
    body,
    duplex: 'half',
  };
  return POST(new Request(`${SITE}/api/waitlist`, init));
}

const signUp = (email: unknown, options?: Options) => post(JSON.stringify({ email }), options);

beforeEach(async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('RESEND_API_KEY', 're_test');
  createContact.mockReset().mockResolvedValue({ data: { id: 'contact' }, error: null });
  sendEmail.mockReset().mockResolvedValue({ data: { id: 'email' }, error: null });

  logged = '';
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => {
      logged += args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg))).join(' ');
    });
  }

  // Fresh module per test: the route reads the environment and keeps its limits at module level.
  vi.resetModules();
  ({ POST } = await import('@/app/api/waitlist/route'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function expectNothingSent() {
  expect(createContact).not.toHaveBeenCalled();
  expect(sendEmail).not.toHaveBeenCalled();
}

describe('signup', () => {
  it('stores the contact and sends the confirmation', async () => {
    const res = await signUp(`  ${VISITOR} `);
    expect(res.status).toBe(201);
    expect(createContact).toHaveBeenCalledWith({ email: VISITOR });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: VISITOR }));
  });

  it('refuses with 503 when RESEND_API_KEY is missing', async () => {
    vi.stubEnv('RESEND_API_KEY', '');
    vi.resetModules();
    ({ POST } = await import('@/app/api/waitlist/route'));
    const res = await signUp(VISITOR);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: expect.any(String) });
    expectNothingSent();
  });
});

describe('request body', () => {
  it('refuses more than 4 KB by declared length', async () => {
    const res = await post(JSON.stringify({ email: VISITOR }), { headers: { 'content-length': '4097' } });
    expect(res.status).toBe(413);
    expectNothingSent();
  });

  it('refuses more than 4 KB when streamed without a length', async () => {
    const chunk = new TextEncoder().encode(' '.repeat(1024));
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 100) controller.close();
        else controller.enqueue(chunk);
      },
    });
    const res = await post(stream);
    expect(res.status).toBe(413);
    expect(pulled).toBeLessThan(10);
  });

  it('accepts exactly 4 KB', async () => {
    const res = await post(JSON.stringify({ email: VISITOR }).padEnd(4096, ' '));
    expect(res.status).toBe(201);
  });

  it.each(['not json', 'null', '[]', '{"email":1}', ''])('answers 400 to %j', async (body) => {
    expect((await post(body)).status).toBe(400);
    expectNothingSent();
  });
});

describe('email address', () => {
  const domainOf = (length: number) => `${'d'.repeat(50)}.`.repeat(4).slice(0, length - 3) + '.io';

  it('accepts 254 characters and refuses 255', async () => {
    const longest = `${'a'.repeat(64)}@${domainOf(189)}`;
    expect(longest).toHaveLength(254);
    expect((await signUp(longest)).status).toBe(201);

    const tooLong = `${'a'.repeat(64)}@${domainOf(190)}`;
    expect(tooLong).toHaveLength(255);
    expect((await signUp(tooLong)).status).toBe(400);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it.each([
    `${VISITOR}\r\n`,
    `${VISITOR}\r\nBcc: other@example.com`,
    'visi\u0000tor@example.com',
    'visitor@example.com\u0085',
    '<visitor@example.com>',
    'a@example.com,b',
    'visitor@example',
    'visitor@-example.com',
    'visitor@example..com',
    'visitor@127.0.0.1',
    '.visitor@example.com',
    '@example.com',
  ])('refuses %j', async (email) => {
    expect((await signUp(email)).status).toBe(400);
    expectNothingSent();
  });

  it.each(["o'brien+tag@mail.example.co.uk", 'user@xn--bcher-kva.example'])('accepts %s', async (email) => {
    expect((await signUp(email)).status).toBe(201);
  });
});

describe('origin', () => {
  it.each([
    null,
    'null',
    'https://evil.example',
    'http://www.sterntuning.com',
    'https://www.sterntuning.com.evil.example',
    'http://localhost:3000',
  ])('refuses %s in production', async (origin) => {
    expect((await signUp(VISITOR, { origin })).status).toBe(403);
    expectNothingSent();
  });

  it('accepts the apex domain', async () => {
    expect((await signUp(VISITOR, { origin: 'https://sterntuning.com' })).status).toBe(201);
  });

  it('accepts localhost in development only', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    expect((await signUp(VISITOR, { origin: 'http://localhost:3000' })).status).toBe(201);
    expect((await signUp(VISITOR, { origin: 'http://localhost.evil.example' })).status).toBe(403);
  });
});

describe('rate limit', () => {
  async function statuses(ips: (string | undefined)[]) {
    const result: number[] = [];
    for (const ip of ips) result.push((await signUp(VISITOR, { ip })).status);
    return result;
  }
  const FIVE_THEN_BLOCKED = [201, 201, 201, 201, 201, 429];

  it('allows 5 signups per address in 10 minutes', async () => {
    vi.useFakeTimers();
    expect(await statuses(Array(6).fill('203.0.113.7'))).toEqual(FIVE_THEN_BLOCKED);
    expect(sendEmail).toHaveBeenCalledTimes(5);
    expect(await statuses(['203.0.113.8'])).toEqual([201]);

    vi.advanceTimersByTime(60_000);
    const blocked = await signUp(VISITOR, { ip: '203.0.113.7' });
    expect(blocked.headers.get('retry-after')).toBe('540');

    vi.advanceTimersByTime(540_000);
    expect(await statuses(['203.0.113.7'])).toEqual([201]);
  });

  it('counts an IPv6 /64 as one visitor, however it is written', async () => {
    const sameNetwork = [
      '2001:db8:0:1::1',
      '2001:db8:0:1::2',
      '2001:0DB8:0000:0001:ffff:ffff:ffff:ffff',
      '2001:db8:0:1:a:b:c:d',
      '2001:db8::1:0:0:192.0.2.1',
      '2001:db8:0:1::3',
    ];
    expect(await statuses(sameNetwork)).toEqual(FIVE_THEN_BLOCKED);
    expect(await statuses(['2001:db8:0:2::1'])).toEqual([201]);
  });

  it('counts an IPv4-mapped IPv6 address as the IPv4 address', async () => {
    const mapped = ['::ffff:198.51.100.1', '::ffff:c633:6401', '198.51.100.1'];
    expect(await statuses([...mapped, ...mapped])).toEqual(FIVE_THEN_BLOCKED);
    expect(await statuses(['::ffff:198.51.100.2'])).toEqual([201]);
  });

  it('counts missing and malformed addresses together', async () => {
    const unknown = [undefined, 'nonsense', '1.2.3.4, 5.6.7.8', 'fe80::1%a', 'fe80::1%b', '999.1.1.1'];
    expect(await statuses(unknown)).toEqual(FIVE_THEN_BLOCKED);
  });

  it('ignores X-Forwarded-For', async () => {
    const result: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      const headers = { 'x-forwarded-for': `203.0.113.${i}` };
      result.push((await signUp(VISITOR, { ip: '198.51.100.9', headers })).status);
    }
    expect(result).toEqual(FIVE_THEN_BLOCKED);
  });

  it('stops all signups at the global limit', async () => {
    const result = await statuses(Array.from({ length: 51 }, (_, i) => `203.0.113.${i}`));
    expect(result.filter((status) => status === 201)).toHaveLength(50);
    expect(result[50]).toBe(429);
  });

  it('does not spend the limit on refused requests', async () => {
    for (let i = 0; i < 10; i += 1) await signUp('invalid', { ip: '203.0.113.9' });
    expect(await statuses(['203.0.113.9'])).toEqual([201]);
  });
});

describe('logging', () => {
  it.each([
    ['contact failure', { name: 'application_error', statusCode: 500 }, null, 500],
    ['send failure', null, { name: 'application_error', statusCode: 500 }, 500],
    ['unverified domain', null, { name: 'validation_error', statusCode: 403 }, 201],
  ])('never logs the visitor address: %s', async (_name, contactError, sendError, status) => {
    const withAddress = (error: object | null) => error && { ...error, message: `Rejected ${VISITOR}` };
    createContact.mockResolvedValue({ data: null, error: withAddress(contactError) });
    sendEmail.mockResolvedValue({ data: null, error: withAddress(sendError) });

    expect((await signUp(VISITOR)).status).toBe(status);
    expect(logged).not.toBe('');
    expect(logged).not.toContain(VISITOR);
  });

  it('never logs the visitor address: unexpected exception', async () => {
    createContact.mockRejectedValue(new Error(`boom ${VISITOR}`));
    expect((await signUp(VISITOR)).status).toBe(500);
    expect(logged).toContain('Error');
    expect(logged).not.toContain(VISITOR);
  });
});
