import path from 'node:path';

export const NO_STORE_CACHE_CONTROL = 'no-store, no-cache, must-revalidate, proxy-revalidate';
export const IMMUTABLE_ASSETS_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const SHORT_STATIC_CACHE_CONTROL = 'public, max-age=300, must-revalidate';

export function getStaticCacheControlHeader(filePath: string): string {
  const base = path.basename(filePath).toLowerCase();
  if (base === 'sw.js' || base === 'index.html' || base === 'manifest.json') {
    return NO_STORE_CACHE_CONTROL;
  }
  const normalized = filePath.replace(/\\/g, '/');
  if (normalized.includes('/assets/')) {
    return IMMUTABLE_ASSETS_CACHE_CONTROL;
  }
  return SHORT_STATIC_CACHE_CONTROL;
}
