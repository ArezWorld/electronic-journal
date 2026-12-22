import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

export function loadConfig(overrides = {}) {
  loadEnvFile(path.join(ROOT_DIR, '.env'));

  const port = Number(overrides.port ?? process.env.PORT ?? 3000);
  const host = String(overrides.host ?? process.env.HOST ?? '127.0.0.1');
  const dbPathRaw = overrides.dbPath ?? process.env.DB_PATH ?? path.join(ROOT_DIR, 'data', 'journal.sqlite');
  const dbPath = dbPathRaw === ':memory:' ? ':memory:' : path.resolve(ROOT_DIR, dbPathRaw);
  const adminLogin = String(overrides.adminLogin ?? process.env.ADMIN_LOGIN ?? 'admin').trim() || 'admin';
  const adminPassword = String(overrides.adminPassword ?? process.env.ADMIN_PASSWORD ?? 'admin2026');
  const sessionTtlHours = Math.max(1, Number(overrides.sessionTtlHours ?? process.env.SESSION_TTL_HOURS ?? 24) || 24);
  const cookieSecure = overrides.cookieSecure ?? (String(process.env.COOKIE_SECURE ?? 'false').toLowerCase() === 'true');

  return {
    rootDir: ROOT_DIR,
    port: Number.isFinite(port) && port > 0 ? port : 3000,
    host,
    dbPath,
    adminLogin,
    adminPassword,
    sessionTtlHours,
    cookieSecure,
  };
}
