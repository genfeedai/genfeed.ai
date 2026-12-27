import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { CookiesSetDetails } from 'electron';
import { deriveChromiumKey } from './browser-cookie-readers.util';
import { DesktopBrowserLoginImportService } from './browser-login-import.service';

const SECRET = 'keychain-secret';
const EXPIRES = 2_000_000_000;
const SUPPORT = 'Library/Application Support';

function encrypt(value: string, host: string): Buffer {
  const cipher = crypto.createCipheriv(
    'aes-128-cbc',
    deriveChromiumKey(SECRET),
    Buffer.alloc(16, 0x20),
  );
  return Buffer.concat([
    Buffer.from('v10'),
    cipher.update(crypto.createHash('sha256').update(host).digest()),
    cipher.update(value),
    cipher.final(),
  ]);
}

function safariFile(records: [host: string, name: string, value: string][]) {
  const cookies = records.map(([host, name, value]) => {
    const texts = [host, name, '/', value].map((text) =>
      Buffer.from(`${text}\0`),
    );
    const header = Buffer.alloc(56);
    let offset = 56;
    texts.forEach((text, index) => {
      header.writeUInt32LE(offset, 16 + index * 4);
      offset += text.length;
    });
    header.writeUInt32LE(offset, 0);
    header.writeUInt32LE(0x5, 8);
    header.writeDoubleLE(EXPIRES - 978_307_200, 40);
    return Buffer.concat([header, ...texts]);
  });
  const table = Buffer.alloc(12 + cookies.length * 4);
  table.writeUInt32LE(cookies.length, 4);
  let offset = table.length;
  cookies.forEach((cookie, index) => {
    table.writeUInt32LE(offset, 8 + index * 4);
    offset += cookie.length;
  });
  const page = Buffer.concat([table, ...cookies]);
  const head = Buffer.alloc(12);
  head.write('cook');
  head.writeUInt32BE(1, 4);
  head.writeUInt32BE(page.length, 8);
  return Buffer.concat([head, page]);
}

describe('DesktopBrowserLoginImportService', () => {
  let homeDir: string;
  let jar: CookiesSetDetails[];
  let openDatabases: DatabaseSync[];

  const cookies = {
    flushStore: async () => undefined,
    get: async () =>
      jar.map((cookie) => ({
        domain: cookie.domain ?? new URL(cookie.url).hostname,
        name: cookie.name ?? '',
        sameSite: 'unspecified' as const,
        value: cookie.value ?? '',
      })),
    set: async (cookie: CookiesSetDetails) => {
      if (cookie.value === 'refused') throw new Error('Invalid cookie');
      jar.push(cookie);
    },
  };
  const service = (readKeychainSecret = async () => SECRET) =>
    new DesktopBrowserLoginImportService({ homeDir, readKeychainSecret });
  const place = (file: string): string => {
    const target = path.join(homeDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    return target;
  };

  const writeBrave = (): void => {
    const root = `${SUPPORT}/BraveSoftware/Brave-Browser`;
    fs.writeFileSync(
      place(`${root}/Local State`),
      JSON.stringify({
        profile: { info_cache: { Default: { name: 'Work' } } },
      }),
    );
    const database = new DatabaseSync(place(`${root}/Default/Cookies`));
    // Left open in WAL mode, as a running browser does.
    openDatabases.push(database);
    database.exec(`pragma journal_mode = wal;
      create table meta (key text, value text);
      insert into meta values ('version', '24');
      create table cookies (host_key text, top_frame_site_key text, name text,
        value text, encrypted_value blob, path text, expires_utc integer,
        is_secure integer, is_httponly integer, samesite integer)`);
    const insert = database.prepare(
      `insert into cookies values (?, ?, ?, '', ?, '/', ?, 1, 1, ?)`,
    );
    const expires = BigInt(EXPIRES + 11_644_473_600) * 1_000_000n;
    const add = (
      host: string,
      name: string,
      encrypted: Buffer,
      sameSite = 0,
      partition = '',
    ) => insert.run(host, partition, name, encrypted, expires, sameSite);
    add('.x.com', 'auth_token', encrypt('x-login', '.x.com'));
    add('www.linkedin.com', 'li_at', encrypt('li', 'www.linkedin.com'), -1);
    add('.mybank.com', 'session', encrypt('bank', '.mybank.com'));
    add('mail.google.com', 'OSID', encrypt('mail', 'mail.google.com'));
    add('.reddit.com', 'moved', encrypt('other', '.x.com'));
    add('.reddit.com', 'part', encrypt('p', '.reddit.com'), 0, 'https://a.com');
    add('.reddit.com', 'bad', encrypt('refused', '.reddit.com'));
  };

  beforeEach(() => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'genfeed-import-test-'));
    jar = [];
    openDatabases = [];
  });
  afterEach(() => {
    for (const database of openDatabases) database.close();
    fs.rmSync(homeDir, { force: true, recursive: true });
  });

  it('copies social logins from a browser that is still open, and nothing else', async () => {
    writeBrave();

    expect(await service().listSources()).toEqual([
      {
        id: 'brave',
        name: 'Brave',
        profiles: [{ directory: 'Default', name: 'Work' }],
      },
    ]);
    expect(
      await service().importLogins(
        { profileDirectory: 'Default', sourceId: 'brave' },
        cookies,
      ),
    ).toEqual({
      importedCount: 2,
      signedInSites: ['linkedin', 'x'],
      skippedCount: 3,
      status: 'imported',
    });
    expect(jar).toEqual([
      {
        domain: '.x.com',
        expirationDate: EXPIRES,
        httpOnly: true,
        name: 'auth_token',
        path: '/',
        sameSite: 'no_restriction',
        secure: true,
        url: 'https://x.com/',
        value: 'x-login',
      },
      {
        expirationDate: EXPIRES,
        httpOnly: true,
        name: 'li_at',
        path: '/',
        sameSite: 'unspecified',
        secure: true,
        url: 'https://www.linkedin.com/',
        value: 'li',
      },
    ]);
  });

  it('leaves no copy of the cookies behind', async () => {
    writeBrave();
    const copies = () =>
      fs
        .readdirSync(os.tmpdir())
        .filter((name) => name.startsWith('genfeed-browser-import-'));
    const before = copies();
    await service().importLogins(
      { profileDirectory: 'Default', sourceId: 'brave' },
      cookies,
    );
    expect(copies()).toEqual(before);
  });

  it('reads Firefox without its containers', async () => {
    const database = new DatabaseSync(
      place(`${SUPPORT}/Firefox/Profiles/a.default/cookies.sqlite`),
    );
    database.exec(`pragma user_version = 16;
      create table moz_cookies (host text, name text, value text, path text,
        expiry integer, isSecure integer, isHttpOnly integer, sameSite integer,
        originAttributes text);
      insert into moz_cookies values
        ('.x.com', 'auth_token', 'mine', '/', ${EXPIRES}000, 1, 1, 0, ''),
        ('.x.com', 'auth_token', 'other', '/', ${EXPIRES}000, 1, 1, 0, '^userContextId=2')`);
    database.close();

    await service().importLogins(
      { profileDirectory: 'Profiles/a.default', sourceId: 'firefox' },
      cookies,
    );
    expect(
      jar.map(({ expirationDate, value }) => [value, expirationDate]),
    ).toEqual([['mine', EXPIRES]]);
  });

  it('reads Safari and refuses a damaged file', async () => {
    const file = place(
      'Library/Containers/com.apple.Safari/Data/Library/Cookies/Cookies.binarycookies',
    );
    const request = { profileDirectory: '.', sourceId: 'safari' };
    const good = safariFile([
      ['.instagram.com', 'sessionid', 'ig'],
      ['.mybank.com', 'session', 'bank'],
    ]);
    fs.writeFileSync(file, good);
    expect(await service().importLogins(request, cookies)).toMatchObject({
      importedCount: 1,
      signedInSites: ['instagram'],
    });

    fs.writeFileSync(file, good.subarray(0, 40));
    expect(await service().importLogins(request, cookies)).toEqual({
      reason: 'read-failed',
      status: 'failed',
    });
  });

  it('says so when the Keychain is refused, and imports nothing', async () => {
    writeBrave();
    const denied = service(() => Promise.reject(new Error('denied')));
    expect(
      await denied.importLogins(
        { profileDirectory: 'Default', sourceId: 'brave' },
        cookies,
      ),
    ).toEqual({ reason: 'keychain-denied', status: 'failed' });
    expect(jar).toEqual([]);
  });

  it.each([
    { profileDirectory: '../../../elsewhere', sourceId: 'brave' },
    { profileDirectory: 'Default', sourceId: 'netscape' },
    null,
  ])('reads only profiles it listed itself: %j', async (request) => {
    writeBrave();
    expect(await service().importLogins(request, cookies)).toEqual({
      reason: 'unknown-profile',
      status: 'failed',
    });
  });
});
