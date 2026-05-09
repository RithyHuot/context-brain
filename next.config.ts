import type { NextConfig } from 'next';

const apiUrl = process.env.API_URL ?? 'http://localhost:41355';
if (!/^https?:\/\/.+/.test(apiUrl)) {
  throw new Error(`Invalid API_URL: "${apiUrl}" — must be an http:// or https:// URL`);
}

const isDev = process.env.NODE_ENV !== 'production';

const nextConfig: NextConfig = {
  typescript: { tsconfigPath: './tsconfig.app.json' },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${apiUrl}/api/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            // 'unsafe-inline' required for Prism.js syntax highlighting.
            // 'unsafe-eval' required by React in development mode only.
            value: [
              "default-src 'self'",
              `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
              "style-src 'self' 'unsafe-inline'",
              "connect-src 'self'",
              "img-src 'self' data:",
              "font-src 'self'",
              "frame-ancestors 'none'",
            ].join('; '),
          },
        ],
      },
    ];
  },
  reactStrictMode: true,
};

export default nextConfig;
