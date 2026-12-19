// Isolated environment for the e2e run: its own SQLite file and port, so it
// never touches data/local.db or a running `pnpm dev` on 3108.
export const E2E_PORT = Number(process.env.E2E_PORT || 3199);
export const E2E_ORIGIN = `http://localhost:${E2E_PORT}`;
export const E2E_DIR = 'work/e2e';
export const E2E_DB = `${E2E_DIR}/e2e.db`;
export const E2E_STATE = `${E2E_DIR}/state.json`;

export const e2eEnv: Record<string, string> = {
  VITE_APP_URL: E2E_ORIGIN,
  VITE_APP_NAME: 'WorkPass Hub',
  VITE_DEFAULT_LOCALE: 'zh',
  DATABASE_PROVIDER: 'sqlite',
  DATABASE_URL: `file:${E2E_DB}`,
  AUTH_SECRET: 'e2e-only-secret-not-for-any-real-deployment-000',
  AUTH_URL: E2E_ORIGIN,
  NOTIFY_SEND_MODE: 'disabled',
  NOTIFY_PUBLIC_BASE_URL: 'https://app.example.invalid',
  HR_AGENT_ENABLED: 'false',
  FACE_SERVICE_URL: '',
  FACE_REQUIRE_LIVENESS: 'true',
  FACE_ALLOW_LEGACY_CLOCK_IN: 'false',
};

// Platform (SaaS) super admin created by rbac:init in global setup. Test-only
// credentials for the isolated e2e database.
export const PLATFORM_ADMIN = {
  email: 'e2e-platform-admin@example.test',
  password: 'E2e-Platform-Admin-Only-2026',
};
