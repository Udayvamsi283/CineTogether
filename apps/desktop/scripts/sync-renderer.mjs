import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(__dirname, '..');
const clientDist = path.resolve(desktopRoot, '..', 'client', 'dist');
const targetDir = path.join(desktopRoot, 'renderer-dist');

if (!fs.existsSync(clientDist)) {
  throw new Error(
    `Client build missing at ${clientDist}. Run "npm run build --workspace=@cinetogether/client" first.`,
  );
}

fs.rmSync(targetDir, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
fs.cpSync(clientDist, targetDir, { recursive: true });
console.log('[ok] Synced client dist ->', targetDir);
