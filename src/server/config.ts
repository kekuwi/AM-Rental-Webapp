import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_ADMIN_EMAILS = [
  'kekuwi0910@gmail.com',
  'ilyassualam455@gmail.com',
];

export interface StorageStatus {
  databaseConfigured: boolean;
  databaseProvider: string;
  blobConfigured: boolean;
  blobProvider: 'Vercel Blob' | 'inline';
}

export function getDatabaseConnectionString(): string {
  return (process.env.POSTGRES_URL ?? process.env.DATABASE_URL ?? '').trim();
}

export function isDatabaseConfigured(): boolean {
  return getDatabaseConnectionString().length > 0;
}

export function isBlobConfigured(): boolean {
  return (process.env.BLOB_READ_WRITE_TOKEN ?? '').trim().length > 0;
}

export function detectDatabaseProviderLabel(connectionString = getDatabaseConnectionString()): string {
  if (!connectionString) return 'Belum Terhubung';
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    if (host.includes('neon.tech')) return 'Neon Postgres';
    if (host.includes('supabase')) return 'Supabase Postgres';
    if (host.includes('prisma')) return 'Prisma Postgres';
    if (host.includes('vercel-storage')) return 'Vercel Postgres';
    return 'PostgreSQL';
  } catch {
    return 'PostgreSQL';
  }
}

export function getStorageStatus(): StorageStatus {
  const databaseConfigured = isDatabaseConfigured();
  const blobConfigured = isBlobConfigured();
  return {
    databaseConfigured,
    databaseProvider: databaseConfigured ? detectDatabaseProviderLabel() : 'Belum Terhubung',
    blobConfigured,
    blobProvider: blobConfigured ? 'Vercel Blob' : 'inline',
  };
}

export function getAdminEmails(): string[] {
  const raw = (process.env.ADMIN_EMAILS ?? '').trim();
  if (!raw) return DEFAULT_ADMIN_EMAILS;
  const parsed = raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.includes('@') && entry.length <= 160);
  return parsed.length > 0 ? parsed : DEFAULT_ADMIN_EMAILS;
}

let cachedFirebaseApiKey: string | null | undefined;

export function getFirebaseWebApiKey(): string | null {
  const envKey = (process.env.FIREBASE_WEB_API_KEY ?? '').trim();
  if (envKey) return envKey;
  if (cachedFirebaseApiKey !== undefined) return cachedFirebaseApiKey;

  const candidatePaths = [
    path.resolve(__dirname, '../../firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];

  for (const candidate of candidatePaths) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const raw = JSON.parse(fs.readFileSync(candidate, 'utf8')) as Record<string, unknown>;
      const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '';
      if (apiKey) {
        cachedFirebaseApiKey = apiKey;
        return apiKey;
      }
    } catch {
      // Try next candidate path
    }
  }

  cachedFirebaseApiKey = null;
  return null;
}

export function getWibTodayIso(now = new Date()): string {
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const y = wib.getUTCFullYear();
  const m = String(wib.getUTCMonth() + 1).padStart(2, '0');
  const d = String(wib.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
