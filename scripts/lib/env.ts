import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

let envLoaded = false;

export function loadRootEnv(): void {
  if (envLoaded) return;
  envLoaded = true;
  const rootEnvPath = resolve(__dirname, '../../.env');
  if (existsSync(rootEnvPath)) {
    process.loadEnvFile(rootEnvPath);
  }
}

export function cleanEnv(raw?: string): string {
  return (raw ?? '').trim().replace(/^["']|["']$/g, '');
}

export function getApiBaseUrl(overrideUrl?: string): string {
  return (overrideUrl ?? process.env['API_URL'] ?? 'http://localhost:3000/api/v1').replace(
    /\/$/,
    '',
  );
}

export function readEnvInt(
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}
