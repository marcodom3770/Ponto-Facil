import fs from 'node:fs';
import path from 'node:path';
import { buildZipArchive, ZipEntryInput } from './android-wrapper';

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.git',
  '.aistudio',
  '.playwright-cli',
  '.firebase',
]);

const EXCLUDED_PREFIX_PATHS = ['public/assets/aistudio'];

export function isIncludedInProjectZip(relativePosixPath: string): boolean {
  const normalized = relativePosixPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized) return false;

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (EXCLUDED_DIRS.has(seg)) return false;
  }

  for (const prefix of EXCLUDED_PREFIX_PATHS) {
    if (normalized === prefix || normalized.startsWith(`${prefix}/`)) {
      return false;
    }
  }

  const base = segments[segments.length - 1];
  if (base === '.DS_Store' || base.endsWith('.log')) return false;
  if (base.startsWith('.pontofacil-')) return false;
  if ((base === '.env' || base.startsWith('.env.')) && base !== '.env.example') {
    return false;
  }

  return true;
}

export function collectProjectZipEntries(rootDir: string): ZipEntryInput[] {
  const resolvedRoot = path.resolve(rootDir);
  const entries: ZipEntryInput[] = [];

  function walk(currentDir: string) {
    const dirItems = fs.readdirSync(currentDir, { withFileTypes: true });
    dirItems.sort((a, b) => a.name.localeCompare(b.name));

    for (const item of dirItems) {
      if (item.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, item.name);
      const relPosix = path.relative(resolvedRoot, fullPath).replace(/\\/g, '/');

      if (!isIncludedInProjectZip(relPosix)) continue;

      if (item.isDirectory()) {
        walk(fullPath);
      } else if (item.isFile()) {
        entries.push({
          name: relPosix,
          content: fs.readFileSync(fullPath),
        });
      }
    }
  }

  walk(resolvedRoot);
  return entries;
}

export function buildProjectSourceZip(rootDir: string): Buffer {
  const entries = collectProjectZipEntries(rootDir);
  return buildZipArchive(entries);
}
