import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import mdx from '@mdx-js/rollup';
import tailwindcss from '@tailwindcss/vite';
import viteReact from '@vitejs/plugin-react';
import { nitro } from 'nitro/vite';
import { defineConfig } from 'vite';

import { localeUrlPatterns } from './src/core/i18n/url-patterns';
import { loadEnvFiles } from './src/lib/env';

// Populate process.env from .env.local / .env.{NODE_ENV} / .env for the
// dev server and build process (Vite only exposes VITE_* via import.meta.env;
// server code reads secrets from process.env). In production, env comes
// from the actual host/container environment.
loadEnvFiles();

// Cloudflare Workers build (pnpm cf:build / cf:deploy): stub out unused DB
// drivers — mysql2 crashes workerd at module evaluation (node:net,
// node:process requires); postgres.js runs fine under nodejs_compat but is
// dead weight when the backend is D1. Which driver the bundle keeps follows
// wrangler.jsonc `vars.DATABASE_PROVIDER` (the runtime truth on workerd) —
// d1 stubs both, postgresql keeps postgres.js for the Hyperdrive binding.
const isCloudflareBuild = (process.env.NITRO_PRESET || '').includes(
  'cloudflare'
);
const driverStub = fileURLToPath(
  new URL('./src/core/db/driver-stub.ts', import.meta.url)
);

// Prefer wrangler.jsonc over the build-time env, which can be polluted by
// .env.local (e.g. DATABASE_PROVIDER=sqlite for local dev).
function workersDbProvider(): string {
  try {
    const raw = readFileSync(
      new URL('./wrangler.jsonc', import.meta.url),
      'utf8'
    );
    const m = raw.match(/"DATABASE_PROVIDER"\s*:\s*"([^"]+)"/);
    if (m) return m[1];
  } catch {
    // no wrangler.jsonc yet (fresh clone) — fall through
  }
  return process.env.DATABASE_PROVIDER || 'd1';
}

const workersDb = isCloudflareBuild ? workersDbProvider() : '';
const keepPostgres = workersDb === 'postgresql' || workersDb === 'postgres';

// Candidate payment review is only runnable in an explicitly isolated test dev
// server. Never include it in deployable builds, even when env is misconfigured.
export function includePaymentReviewCandidate(command: string): boolean {
  return (
    command === 'serve' &&
    process.env.NODE_ENV === 'test' &&
    process.env.HR_PAYMENT_REVIEW_CANDIDATE === '1'
  );
}
const paymentReviewStub = fileURLToPath(
  new URL(
    './src/blocks/hr/payroll-settlement/payment-review-production.tsx',
    import.meta.url
  )
);

export default defineConfig(({ command }) => ({
  server: {
    port: 3108,
    // Native builds and local model/tool downloads are not web source files.
    watch: {
      ignored: [
        '**/work/**',
        '**/mobile/android/**/build/**',
        '**/mobile/android/.gradle/**',
        '**/services/face-verifier/models/**',
        '**/__pycache__/**',
      ],
    },
    // Cloud sandboxes (ShipAny Code / e2b) proxy the dev server through a
    // per-sandbox subdomain; without this Vite's host check blocks the
    // preview with "Blocked request. This host is not allowed."
    allowedHosts: ['.e2b.app'],
  },
  resolve: {
    tsconfigPaths: true,
    alias: [
      ...(!includePaymentReviewCandidate(command)
        ? [
            {
              find: /^(?:\.\/payroll-settlement\/payment-review-candidate|\.\/payment-review-candidate)$/,
              replacement: paymentReviewStub,
            },
          ]
        : []),
      ...(isCloudflareBuild
        ? [
            { find: 'mysql2', replacement: driverStub },
            ...(keepPostgres
              ? []
              : [{ find: 'postgres', replacement: driverStub }]),
          ]
        : []),
    ],
  },
  plugins: [
    // MDX must run before the react plugin so JSX in compiled MDX gets transformed.
    // .claude/ holds agent skills served verbatim (`?raw`) — never compile them.
    {
      enforce: 'pre',
      ...mdx({
        providerImportSource: '@mdx-js/react',
        exclude: /\/\.claude\//,
      }),
    },
    tailwindcss(),
    paraglideVitePlugin({
      project: './project.inlang',
      outdir: './src/paraglide',
      outputStructure: 'message-modules',
      cookieName: 'PARAGLIDE_LOCALE',
      strategy: ['url', 'cookie', 'baseLocale'],
      // English stays unprefixed; API URLs remain identical in every language.
      urlPatterns: localeUrlPatterns,
    }),
    tanstackStart({
      srcDirectory: 'src',
    }),
    viteReact(),
    nitro(),
  ],
}));
