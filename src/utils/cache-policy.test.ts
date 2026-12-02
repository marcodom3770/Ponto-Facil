import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getStaticCacheControlHeader,
  IMMUTABLE_ASSETS_CACHE_CONTROL,
  NO_STORE_CACHE_CONTROL,
  SHORT_STATIC_CACHE_CONTROL,
} from './cache-policy.ts';

test('getStaticCacheControlHeader disables caching for sw.js, index.html, and manifest.json', () => {
  assert.equal(getStaticCacheControlHeader('/app/dist/sw.js'), NO_STORE_CACHE_CONTROL);
  assert.equal(getStaticCacheControlHeader('/app/dist/index.html'), NO_STORE_CACHE_CONTROL);
  assert.equal(getStaticCacheControlHeader('/app/dist/manifest.json'), NO_STORE_CACHE_CONTROL);
});

test('getStaticCacheControlHeader marks Vite hashed assets immutable and other static assets short-lived', () => {
  assert.equal(
    getStaticCacheControlHeader('/app/dist/assets/index-D9f2a1.js'),
    IMMUTABLE_ASSETS_CACHE_CONTROL
  );
  assert.equal(getStaticCacheControlHeader('/app/dist/pwa-192x192.png'), SHORT_STATIC_CACHE_CONTROL);
});
