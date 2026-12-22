// Report-only: browsers log violations to the console and block nothing.
// Pages are static, so Next's inline bootstrap scripts cannot carry a nonce ('unsafe-inline').
const contentSecurityPolicy = [
  "default-src 'self'",
  // WebAssembly: drei's glTF loader compiles its mesh decoder
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  // Inline style attributes from React and framer-motion
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data: blob:",
  // blob: textures embedded in the car model; the others: drei's "night" environment map and its redirect
  "connect-src 'self' blob: https://raw.githack.com https://raw.githubusercontent.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
];

// Development needs eval and a websocket for hot reload, so the policy is production only.
if (process.env.NODE_ENV === 'production') {
  securityHeaders.push({ key: 'Content-Security-Policy-Report-Only', value: contentSecurityPolicy });
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  transpilePackages: ['three'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

module.exports = nextConfig;
