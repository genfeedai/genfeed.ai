import { parsePlatformFlags } from '@genfeedai/contracts/constants';
import { deserializeResource } from '@services/core/json-api';
import { describe, expect, it } from 'vitest';
import {
  accessOf,
  buildAdminFlagRows,
  flagsForAccess,
} from './admin-flag-rows';

/**
 * What the API sends for platform settings: flags keyed by their stored names,
 * several of which contain an underscore (`seasonal_christmas`, `release_turbo`,
 * `reply_bot`). The page reads them through the real JSON:API deserializer.
 */
function settingsDocument(flags: Record<string, boolean>) {
  return {
    data: {
      attributes: { flags },
      id: 'settings-1',
      type: 'platformSetting',
    },
  };
}

function readFlags(flags: Record<string, boolean>) {
  const settings = deserializeResource<{ flags: unknown }>(
    settingsDocument(flags),
  );
  return parsePlatformFlags(settings.flags);
}

function rowOf(key: string) {
  const row = buildAdminFlagRows().find(
    (candidate) => candidate.flagKey === key,
  );
  if (!row) throw new Error(`No row for ${key}`);
  return row;
}

describe('Admin flags over the wire', () => {
  it('reads a switched-on underscore flag as on', () => {
    const flags = readFlags({ seasonal_christmas: true });

    expect(flags.seasonal_christmas).toBe(true);
    expect(accessOf(rowOf('seasonal_christmas'), flags)).toBe('released');
  });

  it('reads a switched-off underscore flag as off', () => {
    const flags = readFlags({ seasonal_christmas: false });

    expect(flags.seasonal_christmas).toBe(false);
    expect(accessOf(rowOf('seasonal_christmas'), flags)).toBe('off');
  });

  it('reads release and module flags with underscores', () => {
    const flags = readFlags({
      release_turbo: true,
      reply_bot: false,
      turbo: true,
    });

    expect(flags.release_turbo).toBe(true);
    expect(flags.reply_bot).toBe(false);
    expect(accessOf(rowOf('turbo'), flags)).toBe('released');
    expect(accessOf(rowOf('reply_bot'), flags)).toBe('off');
  });

  it('toggles an underscore flag on and off again', () => {
    const row = rowOf('seasonal_christmas');
    let stored: Record<string, boolean> = { seasonal_christmas: false };

    const turnOn = flagsForAccess(row, 'released');
    expect(turnOn).toEqual({ seasonal_christmas: true });
    stored = { ...stored, ...turnOn };
    expect(accessOf(row, readFlags(stored))).toBe('released');

    const turnOff = flagsForAccess(row, 'off');
    expect(turnOff).toEqual({ seasonal_christmas: false });
    stored = { ...stored, ...turnOff };
    expect(accessOf(row, readFlags(stored))).toBe('off');
  });
});
