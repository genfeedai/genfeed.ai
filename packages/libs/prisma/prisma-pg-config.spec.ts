import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPrismaPgConfig } from './prisma-pg-config';

let tempDirectories: string[] = [];

const defaultPool = {
  connectionTimeoutMillis: 10_000,
  idle_in_transaction_session_timeout: 60_000,
  idleTimeoutMillis: 300_000,
  keepAlive: true,
  max: 10,
  maxLifetimeSeconds: 1_800,
  min: 2,
  statement_timeout: 30_000,
} as const;

function pgUrl(host: string, query = ''): string {
  return [
    'postgresql',
    '://',
    'genfeed',
    ':',
    'genfeed_local',
    '@',
    host,
    ':5432/genfeed',
    query,
  ].join('');
}

function writeCaFile(contents = 'test-rds-ca'): string {
  const directory = mkdtempSync(join(tmpdir(), 'genfeed-prisma-ca-'));
  tempDirectories.push(directory);
  const caFile = join(directory, 'rds-ca.pem');
  writeFileSync(caFile, contents);
  return caFile;
}

afterEach(() => {
  for (const directory of tempDirectories) {
    rmSync(directory, { force: true, recursive: true });
  }
  tempDirectories = [];
});

describe('createPrismaPgConfig', () => {
  it('applies warm pool defaults to ordinary local Postgres URLs', () => {
    const connectionString = pgUrl('localhost');

    expect(createPrismaPgConfig(connectionString)).toEqual({
      connectionString,
      ...defaultPool,
    });
  });

  it('lets sslmode=disable win over CA env configuration and strips sslmode', () => {
    const connectionString = pgUrl('postgres', '?sslmode=disable');

    expect(
      createPrismaPgConfig(connectionString, {
        caFilePaths: [writeCaFile()],
      }),
    ).toEqual({
      connectionString: pgUrl('postgres'),
      ssl: false,
      ...defaultPool,
    });
  });

  it('rejects sslmode=no-verify so TLS verification cannot be switched off', () => {
    expect(() =>
      createPrismaPgConfig(pgUrl('db.example.com', '?sslmode=no-verify')),
    ).toThrow(/sslmode=no-verify is not supported/);
  });

  it('verifies against an available CA when the URL still says sslmode=no-verify', () => {
    expect(
      createPrismaPgConfig(pgUrl('db.example.com', '?sslmode=no-verify'), {
        caFilePaths: [writeCaFile('no-verify-ca')],
      }),
    ).toEqual({
      connectionString: pgUrl('db.example.com'),
      ssl: { ca: 'no-verify-ca', rejectUnauthorized: true },
      ...defaultPool,
    });
  });

  it('maps sslmode=require to verified TLS against the system trust store', () => {
    const connectionString = pgUrl('db.example.com', '?sslmode=require');

    // sslmode is resolved into the explicit ssl option and stripped from the
    // URL so pg never re-parses it (no deprecation warning, pg-upgrade safe).
    expect(createPrismaPgConfig(connectionString)).toEqual({
      connectionString: pgUrl('db.example.com'),
      ssl: true,
      ...defaultPool,
    });
  });

  it('lets an available CA win over sslmode=require and strips the param', () => {
    const connectionString = pgUrl('db.example.com', '?sslmode=require');

    expect(
      createPrismaPgConfig(connectionString, {
        caFilePaths: [writeCaFile('require-ca')],
      }),
    ).toEqual({
      connectionString: pgUrl('db.example.com'),
      ssl: { ca: 'require-ca', rejectUnauthorized: true },
      ...defaultPool,
    });
  });

  it('resolves Prisma pool params into pg pool config and strips them', () => {
    const connectionString = pgUrl(
      'db.example.com',
      '?schema=public&sslmode=require&connection_limit=5&pool_timeout=20&statement_timeout=45000&idle_in_transaction_session_timeout=90000',
    );

    expect(createPrismaPgConfig(connectionString)).toEqual({
      connectionString: pgUrl('db.example.com', '?schema=public'),
      ssl: true,
      ...defaultPool,
      connectionTimeoutMillis: 20_000,
      idle_in_transaction_session_timeout: 90_000,
      max: 5,
      statement_timeout: 45_000,
    });
  });

  it('caps the warm floor at connection_limit for tiny pools', () => {
    const connectionString = pgUrl('db.example.com', '?connection_limit=1');

    expect(createPrismaPgConfig(connectionString)).toEqual({
      connectionString: pgUrl('db.example.com'),
      ...defaultPool,
      max: 1,
      min: 1,
    });
  });

  it('ignores malformed pool params and keeps defaults', () => {
    const connectionString = pgUrl(
      'db.example.com',
      '?connection_limit=zero&pool_timeout=-5',
    );

    expect(createPrismaPgConfig(connectionString)).toEqual({
      connectionString: pgUrl('db.example.com'),
      ...defaultPool,
    });
  });

  it('passes an explicit Prisma Postgres CA file to the adapter', () => {
    const connectionString = pgUrl(
      'genfeed-data.cjo0gec08b5r.us-west-1.rds.amazonaws.com',
    );

    expect(
      createPrismaPgConfig(connectionString, {
        caFilePaths: [writeCaFile('explicit-ca')],
      }),
    ).toEqual({
      connectionString,
      ssl: { ca: 'explicit-ca', rejectUnauthorized: true },
      ...defaultPool,
    });
  });

  it('falls back to the standard PGSSLROOTCERT env var', () => {
    const connectionString = pgUrl('db.example.com');

    expect(
      createPrismaPgConfig(connectionString, {
        caFilePaths: [undefined, writeCaFile('pg-ca')],
      }),
    ).toEqual({
      connectionString,
      ssl: { ca: 'pg-ca', rejectUnauthorized: true },
      ...defaultPool,
    });
  });

  it('fails fast when an explicit CA file path is missing', () => {
    const missingCaFile = join(tmpdir(), 'missing-genfeed-rds-ca.pem');

    expect(() =>
      createPrismaPgConfig(pgUrl('db.example.com'), {
        caFilePaths: [missingCaFile],
      }),
    ).toThrow(/Postgres CA file does not exist/);
  });

  it('requires a CA file for verify-full mode', () => {
    expect(() =>
      createPrismaPgConfig(pgUrl('db.example.com', '?sslmode=verify-full')),
    ).toThrow(/Postgres SSL verification requires a CA file/);
  });
});
