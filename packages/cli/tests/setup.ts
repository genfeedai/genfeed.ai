import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';

// The config store reads and writes ~/.gf: tests get their own home folder.
process.env.HOME = mkdtempSync(path.join(os.tmpdir(), 'gf-home-'));

// Mock chalk to return plain strings in tests
vi.mock('chalk', () => ({
  default: {
    blue: (s: string) => s,
    bold: (s: string) => s,
    cyan: (s: string) => s,
    dim: (s: string) => s,
    green: (s: string) => s,
    hex: () => (s: string) => s,
    red: (s: string) => s,
    yellow: (s: string) => s,
  },
}));

// Mock ora spinner
vi.mock('ora', () => ({
  default: (options: { text: string }) => ({
    fail: vi.fn().mockReturnThis(),
    start: vi.fn().mockReturnThis(),
    stop: vi.fn().mockReturnThis(),
    succeed: vi.fn().mockReturnThis(),
    text: options.text,
  }),
}));
