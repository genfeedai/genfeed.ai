// Import by alias: a relative path resolves to a second LoggerService
// declaration in typecheck, and its private members make the two incompatible.
import type { LoggerService } from '@libs/logger/logger.service';
import { type Mock, vi } from 'vitest';

type LoggerMethod =
  | 'debug'
  | 'error'
  | 'fatal'
  | 'log'
  | 'verbose'
  | 'warn'
  | 'wideEvent';

type LoggerOverrides = Partial<
  Record<LoggerMethod, (...args: never[]) => unknown>
>;

/** A real `LoggerService` to the type checker, with every method a `vi.fn()`. */
export type MockLogger<Overrides extends LoggerOverrides = object> =
  LoggerService & Omit<Record<LoggerMethod, Mock>, keyof Overrides> & Overrides;

/**
 * The logger for specs. Pass it wherever a `LoggerService` is expected and
 * assert on its methods directly. `overrides` replaces single methods, for a
 * spec that records or shares them.
 */
export function createMockLogger<Overrides extends LoggerOverrides = object>(
  overrides?: Overrides,
): MockLogger<Overrides> {
  // The one cast: LoggerService has private members, so no object literal can
  // satisfy it.
  return {
    debug: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
    log: vi.fn(),
    verbose: vi.fn(),
    warn: vi.fn(),
    wideEvent: vi.fn(),
    ...overrides,
  } as unknown as MockLogger<Overrides>;
}
