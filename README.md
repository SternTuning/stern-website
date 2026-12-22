# STERN

Premium Mercedes-AMG tuning platform. Next.js 15, TypeScript, Tailwind, React Three Fiber.

## Waitlist & backend

Signups from **Early Access** POST to `/api/waitlist`. To persist them and use as a **waitlist + newsletter**:

1. **Resend** (recommended): one list for early access and for sending updates.
   - Sign up at [resend.com](https://resend.com), create an API key and (optionally) an Audience.
   - In the dashboard, create an Audience (e.g. “Waitlist”) and copy its ID.
   - Add to `.env.local`:
     - `RESEND_API_KEY=re_xxxxx`
     - `RESEND_WAITLIST_AUDIENCE_ID=your-audience-id` (optional; if set, contacts are added to this audience)
   - Contacts are stored in Resend; you can email them via Resend when you launch.

2. **Organizing signups:** Treat the waitlist as your first mailing list. When you’re ready, send one email for “early access is live” and later use the same list for product/news (with unsubscribe).

Without `RESEND_API_KEY` the route answers 503 and the form shows an error, so set it wherever signups should work.

The route accepts requests from the site's own origins only (plus localhost in development), up to 5 signups per visitor network and 50 in total per 10 minutes. The limits live in `lib/waitlist-guard.ts`. The visitor address comes from Cloudflare's `CF-Connecting-IP` header; without it all visitors share one limit.

To test signups locally, put the key in `.env.local`, run `npm run dev` and submit the form at `/early-access`. **If you get 503**, the API key isn’t loaded: save `.env.local` and restart the dev server.

## Company email (hello@yourdomain.com)

**Best approach once you have a domain:**

- **Domain email** (e.g. `hello@stern-tuning.com`) looks professional and matches the site.
- **Option A – Google Workspace:** Paid; you get Gmail with your domain (e.g. `hello@yourdomain.com`). Good if you want full Gmail and Drive.
- **Option B – Cloudflare Email Routing (free):** Add your domain to Cloudflare, enable Email Routing, create `hello@yourdomain.com` (and others) and forward to your personal Gmail. You can reply from Gmail “as” that address (set up send-as in Gmail with the SMTP details Cloudflare gives you). No cost.
- **Option C – Zoho Mail:** Free tier for one domain and a few addresses.

Use the **same domain and company email** everywhere: website, Instagram, X, Facebook, and in Resend as the “from” address when you send waitlist emails.

## Social (Instagram, X, Facebook)

- Create accounts with the same handle/name (e.g. STERN or stern.tuning).
- In bios, link to this site and (optionally) the same company email.
- No extra tech; just point “Website” to your deployed URL.

## Logo & favicon

**Where the logo files are:**

| What | Path | Use |
|------|------|-----|
| Favicon (tab icon) | `app/icon.svg` | Used by Next.js automatically. |
| Main mark (SVG) | `public/stern-icon.svg` | Nav, inline; inherits color. |
| White mark (SVG) | `public/stern-icon-white.svg` | Dark backgrounds, social, email. |
| **PNG (all sizes)** | `public/stern-icon-32.png`, `stern-icon-180.png`, `stern-icon-512.png` | Favicon, app icons, general. |
| **PNG white** | `public/stern-icon-white-32.png`, `-180.png`, `-512.png` | Dark UIs, social, email. |

To regenerate PNGs from the SVGs, run: **`npm run export-logo`**. More detail in **`public/LOGO-README.md`**.

## Run

```bash
npm install
npm run dev
```

Checks: `npm run typecheck`, `npm run lint` and `npm test`.

Open [http://localhost:3000](http://localhost:3000).

## Deployment

Every push to `main` is built and deployed automatically to the self-hosted server; server-only environment variables are configured there.

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm test` and `npm run build` for pull requests and pushes to `main`.
