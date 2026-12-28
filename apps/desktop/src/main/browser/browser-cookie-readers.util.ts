/*
 * Cookie file formats adapted from T3 Code
 * (https://github.com/pingdotgg/t3code, apps/desktop/src/preview/BrowserImport).
 * Copyright (c) 2026 T3 Tools Inc. Used under the MIT License, whose full text
 * is in LICENSES/MIT.txt.
 */
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { CookieReadResult, ImportedCookie } from './browser.types';
import { isImportableCookieHost, normalizeHost } from './browser-sites.util';

/** Chromium's macOS key: PBKDF2 over the Keychain secret. */
const CHROMIUM_KEY_SALT = 'saltysalt';
const CHROMIUM_KEY_ITERATIONS = 1003;
const CHROMIUM_KEY_LENGTH = 16;
/** Chromium uses 16 spaces for every record. */
const CHROMIUM_IV = Buffer.alloc(16, 0x20);
/** From this schema on, the value starts with a hash of its own domain. */
const CHROMIUM_DOMAIN_HASH_SCHEMA = 24;
const CHROMIUM_PARTITION_SCHEMA = 15;
const DOMAIN_HASH_LENGTH = 32;
const WEBKIT_EPOCH_OFFSET_SECONDS = 11_644_473_600;

/** From this schema on, Firefox keeps expiry in milliseconds. */
const FIREFOX_MILLISECONDS_SCHEMA = 16;
/** Between these, `sameSite` may hold a default instead of the site's value. */
const FIREFOX_RAW_SAME_SITE_SCHEMAS = { first: 10, last: 14 };

const APPLE_EPOCH_OFFSET_SECONDS = 978_307_200;
const SAFARI_PAGE_HEADER_SIZE = 12;
const SAFARI_RECORD_HEADER_SIZE = 56;
const SAFARI_SECURE_FLAG = 0x1;
const SAFARI_HTTP_ONLY_FLAG = 0x4;

type SameSite = ImportedCookie['sameSite'];

const SAME_SITE_BY_COLUMN: Record<number, SameSite> = {
  0: 'no_restriction',
  1: 'lax',
  2: 'strict',
};

/** An unknown value stays unspecified: guessing would widen the cookie. */
function readSameSite(value: unknown): SameSite {
  return typeof value === 'number'
    ? (SAME_SITE_BY_COLUMN[value] ?? 'unspecified')
    : 'unspecified';
}

function toCookie(
  rawHost: string,
  cookie: Omit<ImportedCookie, 'domain' | 'url'>,
): ImportedCookie {
  return {
    ...cookie,
    domain: rawHost.startsWith('.') ? rawHost : undefined,
    url: `${cookie.secure ? 'https' : 'http'}://${normalizeHost(rawHost)}${cookie.path}`,
  };
}

function withDatabase<T>(path: string, read: (db: DatabaseSync) => T): T {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    return read(database);
  } finally {
    database.close();
  }
}

export function deriveChromiumKey(secret: string): Buffer {
  return crypto.pbkdf2Sync(
    secret,
    CHROMIUM_KEY_SALT,
    CHROMIUM_KEY_ITERATIONS,
    CHROMIUM_KEY_LENGTH,
    'sha1',
  );
}

function decryptChromiumValue(
  encrypted: Buffer,
  key: Buffer,
  host: string,
  schemaVersion: number,
): string | null {
  if (encrypted.subarray(0, 3).toString('latin1') !== 'v10') return null;
  let plaintext: Buffer;
  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', key, CHROMIUM_IV);
    plaintext = Buffer.concat([
      decipher.update(encrypted.subarray(3)),
      decipher.final(),
    ]);
  } catch {
    return null;
  }
  if (schemaVersion < CHROMIUM_DOMAIN_HASH_SCHEMA)
    return plaintext.toString('utf8');
  const domainHash = crypto.createHash('sha256').update(host).digest();
  return plaintext.subarray(0, DOMAIN_HASH_LENGTH).equals(domainHash)
    ? plaintext.subarray(DOMAIN_HASH_LENGTH).toString('utf8')
    : null;
}

export function readChromiumCookies(
  databasePath: string,
  key: Buffer,
): CookieReadResult {
  return withDatabase(databasePath, (database) => {
    const version = database
      .prepare("select value from meta where key = 'version'")
      .get();
    const schemaVersion = Number(version?.value ?? 0);
    const partition =
      schemaVersion >= CHROMIUM_PARTITION_SCHEMA ? 'top_frame_site_key' : "''";
    // Microseconds are divided in SQL: they exceed JavaScript's safe integers.
    const rows = database
      .prepare(
        `select host_key, name, value, encrypted_value, path,
           expires_utc / 1000000 as expires_seconds, is_secure, is_httponly,
           samesite, ${partition} as partition_key from cookies`,
      )
      .all();

    const result: CookieReadResult = { cookies: [], unreadableCount: 0 };
    for (const row of rows) {
      const host = String(row.host_key);
      if (!isImportableCookieHost(host)) continue;
      const encrypted = Buffer.from(
        (row.encrypted_value as Uint8Array | null) ?? [],
      );
      const value = encrypted.length
        ? decryptChromiumValue(encrypted, key, host, schemaVersion)
        : String(row.value);
      // Electron cannot set a cookie that belongs to one embedding site.
      if (value === null || row.partition_key !== '') {
        result.unreadableCount += 1;
        continue;
      }
      const expiry = Number(row.expires_seconds);
      result.cookies.push(
        toCookie(host, {
          expirationDate:
            expiry > 0 ? expiry - WEBKIT_EPOCH_OFFSET_SECONDS : undefined,
          httpOnly: row.is_httponly === 1,
          name: String(row.name),
          path: String(row.path),
          sameSite: readSameSite(row.samesite),
          secure: row.is_secure === 1,
          value,
        }),
      );
    }
    return result;
  });
}

export function readFirefoxCookies(databasePath: string): CookieReadResult {
  return withDatabase(databasePath, (database) => {
    const schemaVersion = Number(
      database.prepare('pragma user_version').get()?.user_version ?? 0,
    );
    const hasRawSameSite =
      schemaVersion >= FIREFOX_RAW_SAME_SITE_SCHEMAS.first &&
      schemaVersion <= FIREFOX_RAW_SAME_SITE_SCHEMAS.last;
    // Containers and private windows are other sessions; they stay behind.
    const rows = database
      .prepare(
        `select host, name, value, path, expiry, isSecure, isHttpOnly, sameSite,
           ${hasRawSameSite ? 'rawSameSite' : 'sameSite'} as declaredSameSite
           from moz_cookies where originAttributes = ''`,
      )
      .all();

    const cookies = rows
      .filter((row) => isImportableCookieHost(String(row.host)))
      .map((row) => {
        const expiry = Number(row.expiry);
        const expirySeconds =
          schemaVersion >= FIREFOX_MILLISECONDS_SCHEMA
            ? Math.floor(expiry / 1000)
            : expiry;
        const isDefaultedLax = row.sameSite === 1 && row.declaredSameSite === 0;
        return toCookie(String(row.host), {
          expirationDate: expiry > 0 ? expirySeconds : undefined,
          httpOnly: row.isHttpOnly === 1,
          name: String(row.name),
          path: String(row.path),
          sameSite: isDefaultedLax ? 'unspecified' : readSameSite(row.sameSite),
          secure: row.isSecure === 1,
          value: String(row.value),
        });
      });
    return { cookies, unreadableCount: 0 };
  });
}

function assertSafari(isValid: boolean): void {
  if (!isValid) throw new Error('Safari cookie file is not readable.');
}

function readCString(buffer: Buffer, start: number): string {
  assertSafari(start >= SAFARI_RECORD_HEADER_SIZE && start < buffer.length);
  const end = buffer.indexOf(0, start);
  return buffer.toString('utf8', start, end === -1 ? buffer.length : end);
}

function readSafariRecord(record: Buffer): ImportedCookie | null {
  const flags = record.readUInt32LE(8);
  const host = readCString(record, record.readUInt32LE(16));
  const name = readCString(record, record.readUInt32LE(20));
  const path = readCString(record, record.readUInt32LE(24)) || '/';
  const value = readCString(record, record.readUInt32LE(28));
  const expiry = record.readDoubleLE(40);
  if (!name || !isImportableCookieHost(host)) return null;
  return toCookie(host, {
    expirationDate:
      expiry > 0 ? Math.floor(expiry) + APPLE_EPOCH_OFFSET_SECONDS : undefined,
    httpOnly: (flags & SAFARI_HTTP_ONLY_FLAG) !== 0,
    name,
    path,
    // The file does not document this; "none" would widen the cookie.
    sameSite: 'lax',
    secure: (flags & SAFARI_SECURE_FLAG) !== 0,
    value,
  });
}

export function parseSafariCookies(file: Buffer): CookieReadResult {
  assertSafari(file.length >= 8 && file.toString('latin1', 0, 4) === 'cook');
  const pageCount = file.readUInt32BE(4);
  let pageStart = 8 + pageCount * 4;
  assertSafari(pageStart <= file.length);

  const cookies: ImportedCookie[] = [];
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const pageSize = file.readUInt32BE(8 + pageIndex * 4);
    assertSafari(
      pageSize >= SAFARI_PAGE_HEADER_SIZE &&
        pageStart + pageSize <= file.length,
    );
    const page = file.subarray(pageStart, pageStart + pageSize);
    pageStart += pageSize;

    const cookieCount = page.readUInt32LE(4);
    const tableEnd = SAFARI_PAGE_HEADER_SIZE + cookieCount * 4;
    assertSafari(tableEnd <= page.length);
    for (let index = 0; index < cookieCount; index += 1) {
      const start = page.readUInt32LE(8 + index * 4);
      assertSafari(
        start >= tableEnd && start + SAFARI_RECORD_HEADER_SIZE <= page.length,
      );
      const size = page.readUInt32LE(start);
      assertSafari(
        size >= SAFARI_RECORD_HEADER_SIZE && start + size <= page.length,
      );
      const cookie = readSafariRecord(page.subarray(start, start + size));
      if (cookie) cookies.push(cookie);
    }
  }
  return { cookies, unreadableCount: 0 };
}
