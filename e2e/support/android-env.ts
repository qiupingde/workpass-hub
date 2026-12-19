// Environment for the Android live-QA backend: the debug APK is hard-wired to
// http://127.0.0.1:3108 (reached from the emulator through `adb reverse`).
// Separate SQLite file from the web e2e run.
import { e2eEnv } from './env';

export const ANDROID_ORIGIN = 'http://127.0.0.1:3108';
export const androidEnv: Record<string, string> = {
  ...e2eEnv,
  VITE_APP_URL: ANDROID_ORIGIN,
  AUTH_URL: ANDROID_ORIGIN,
  AUTH_TRUSTED_ORIGINS: ANDROID_ORIGIN,
  DATABASE_URL: 'file:work/e2e-android/android.db',
};
