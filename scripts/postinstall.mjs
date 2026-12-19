import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';

// Avoid shell-specific mkdir/test syntax so the same checkout works on Windows.
mkdirSync('data', { recursive: true });
if (!existsSync('src/config/db/schema.ts')) {
  execFileSync(process.execPath, ['scripts/db-setup.mjs'], {
    stdio: 'inherit',
  });
}
execFileSync(process.execPath, ['scripts/prepare-ocr.mjs'], {
  stdio: 'inherit',
});
