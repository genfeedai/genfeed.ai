import { lstatSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Logger } from '@nestjs/common';
import { globSync } from 'glob';

const logger = new Logger('CheckNestedNodeModules');

// Vitest stores one results directory per project name under Vite's cache.
// Check the entire shape so a real package under either directory still fails.
const VITEST_PROJECT = /^[a-f0-9]{40}$/u;

function isVitestCache(dir: string): boolean {
  const entries = readdirSync(dir, { withFileTypes: true });
  const [vitest] = entries;
  if (
    entries.length !== 1 ||
    vitest?.name !== 'vitest' ||
    !vitest.isDirectory()
  ) {
    return false;
  }
  const root = path.join(dir, vitest.name);
  return readdirSync(root, { withFileTypes: true }).every((entry) => {
    if (entry.isFile()) return entry.name === 'CACHEDIR.TAG';
    if (!entry.isDirectory() || !VITEST_PROJECT.test(entry.name)) return false;
    return readdirSync(path.join(root, entry.name), {
      withFileTypes: true,
    }).every(
      (file) =>
        file.isFile() &&
        (file.name === 'results.json' || file.name === 'dependencies.json'),
    );
  });
}

/**
 * Check for nested node_modules that are NOT bun workspace symlinks.
 * Bun creates nested node_modules with symlinks for workspace resolution — those are expected.
 * Scoped packages (e.g. @genfeedai/) are real directories containing symlinks — also expected.
 * We only flag directories that contain real, non-symlinked packages.
 */

function hasRealPackages(dir: string): boolean {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return false;
  }

  return entries.some((entry) => {
    if (
      entry === '.bin' ||
      entry === '.cache' ||
      entry === '.package-lock.json'
    ) {
      return false;
    }

    const entryPath = path.join(dir, entry);
    const stat = lstatSync(entryPath, { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink()) return false;
    if (stat.isDirectory()) {
      if (entry === '.vite-temp') return readdirSync(entryPath).length !== 0;
      if (entry === '.vite') return !isVitestCache(entryPath);

      if (entry.startsWith('@')) return hasRealPackages(entryPath);
    }
    return true;
  });
}

const matches = globSync('packages/*/node_modules', {
  dot: false,
  nodir: false,
});

const problematic: string[] = [];

for (const match of matches) {
  if (hasRealPackages(match)) {
    problematic.push(path.relative(process.cwd(), match));
  }
}

if (problematic.length > 0) {
  logger.error('Found nested node_modules with real (non-symlinked) packages:');
  for (const match of problematic) {
    logger.error(`- ${match}`);
  }
  process.exit(1);
}

logger.log('No problematic nested node_modules found in packages.');
