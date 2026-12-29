import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  DesktopBrowserImportFailure,
  DesktopBrowserImportResult,
  DesktopBrowserImportSourceId,
  IDesktopBrowserImportProfile,
  IDesktopBrowserImportSource,
} from '@genfeedai/contracts/desktop';
import type { Cookies } from 'electron';
import type { CookieReadResult } from './browser.types';
import {
  deriveChromiumKey,
  parseSafariCookies,
  readChromiumCookies,
  readFirefoxCookies,
} from './browser-cookie-readers.util';
import { listSignedInSites } from './browser-sites.util';

const run = promisify(execFile);

/** The Keychain dialog waits for the user, so this is generous. */
const KEYCHAIN_TIMEOUT_MS = 120_000;
const SECURITY_COMMAND = '/usr/bin/security';
const DATABASE_SIDECARS = ['', '-wal', '-journal'];

type ImportSource = {
  id: DesktopBrowserImportSourceId;
  name: string;
  /** Data folders under the home folder; the first that exists is used. */
  root: string;
} & (
  | { engine: 'chromium'; keychain: { account: string; service: string } }
  | { engine: 'firefox' }
  | { engine: 'safari' }
);

const SUPPORT = 'Library/Application Support';

function chromium(
  id: DesktopBrowserImportSourceId,
  name: string,
  folder: string,
  account: string,
  service = `${account} Safe Storage`,
): ImportSource {
  return {
    engine: 'chromium',
    id,
    keychain: { account, service },
    name,
    root: `${SUPPORT}/${folder}`,
  };
}

const IMPORT_SOURCES: readonly ImportSource[] = [
  chromium('chrome', 'Google Chrome', 'Google/Chrome', 'Chrome'),
  chromium('brave', 'Brave', 'BraveSoftware/Brave-Browser', 'Brave'),
  chromium('arc', 'Arc', 'Arc/User Data', 'Arc'),
  chromium('edge', 'Microsoft Edge', 'Microsoft Edge', 'Microsoft Edge'),
  chromium('vivaldi', 'Vivaldi', 'Vivaldi', 'Vivaldi'),
  chromium('opera', 'Opera', 'com.operasoftware.Opera', 'Opera'),
  chromium('chromium', 'Chromium', 'Chromium', 'Chromium'),
  chromium(
    'helium',
    'Helium',
    'net.imput.helium',
    'Helium',
    'Helium Storage Key',
  ),
  {
    engine: 'safari',
    id: 'safari',
    name: 'Safari',
    root: 'Library/Containers/com.apple.Safari/Data/Library/Cookies',
  },
  {
    engine: 'firefox',
    id: 'firefox',
    name: 'Firefox',
    root: `${SUPPORT}/Firefox`,
  },
  { engine: 'firefox', id: 'zen', name: 'Zen', root: `${SUPPORT}/zen` },
];

const COOKIE_FILES: Record<ImportSource['engine'], readonly string[]> = {
  chromium: ['Network/Cookies', 'Cookies'],
  firefox: ['cookies.sqlite'],
  safari: ['Cookies.binarycookies'],
};

class BrowserImportError extends Error {
  constructor(readonly reason: DesktopBrowserImportFailure) {
    super(`Browser login import failed: ${reason}.`);
  }
}

export interface DesktopBrowserLoginImportOptions {
  homeDir?: string;
  readKeychainSecret?: (service: string, account: string) => Promise<string>;
}

async function readKeychainSecretWithSecurity(
  service: string,
  account: string,
): Promise<string> {
  const { stdout } = await run(
    SECURITY_COMMAND,
    ['find-generic-password', '-w', '-s', service, '-a', account],
    { timeout: KEYCHAIN_TIMEOUT_MS },
  );
  return stdout.trimEnd();
}

function isErrorCode(error: unknown, code: string): boolean {
  return isRecord(error) && error.code === code;
}

async function listFolders(directory: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/** The names people gave their profiles, by profile folder. */
async function readChromiumProfileNames(
  root: string,
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  try {
    const state: unknown = JSON.parse(
      await fs.readFile(path.join(root, 'Local State'), 'utf8'),
    );
    const cache =
      isRecord(state) && isRecord(state.profile) && state.profile.info_cache;
    if (!isRecord(cache)) return names;
    for (const [directory, info] of Object.entries(cache)) {
      if (isRecord(info) && typeof info.name === 'string' && info.name.trim())
        names.set(directory, info.name.trim());
    }
  } catch {
    // The folder name is shown instead.
  }
  return names;
}

/**
 * Copies the logins of the social sites from a browser on this Mac into the
 * Desktop browser. The source is only read, from a private temporary copy, so
 * that browser can stay open. Cookie values stay in this process.
 */
export class DesktopBrowserLoginImportService {
  private readonly homeDir: string;
  private readonly readKeychainSecret: (
    service: string,
    account: string,
  ) => Promise<string>;

  constructor(options: DesktopBrowserLoginImportOptions = {}) {
    this.homeDir = options.homeDir ?? os.homedir();
    this.readKeychainSecret =
      options.readKeychainSecret ?? readKeychainSecretWithSecurity;
  }

  async listSources(): Promise<IDesktopBrowserImportSource[]> {
    const sources = await Promise.all(
      IMPORT_SOURCES.map(async (source) => ({
        id: source.id,
        name: source.name,
        profiles: await this.listProfiles(source),
      })),
    );
    return sources.filter((source) => source.profiles.length > 0);
  }

  async importLogins(
    rawRequest: unknown,
    jar: Pick<Cookies, 'flushStore' | 'get' | 'set'>,
  ): Promise<DesktopBrowserImportResult> {
    try {
      const { cookies, unreadableCount } = await this.read(rawRequest);
      let importedCount = 0;
      for (const cookie of cookies) {
        const { domain, expirationDate, ...details } = cookie;
        try {
          await jar.set({
            ...details,
            ...(domain ? { domain } : {}),
            ...(expirationDate ? { expirationDate } : {}),
          });
          importedCount += 1;
        } catch {
          // Electron refuses expired or malformed cookies; the rest go on.
        }
      }
      await jar.flushStore();
      return {
        importedCount,
        signedInSites: listSignedInSites(await jar.get({})),
        skippedCount: cookies.length - importedCount + unreadableCount,
        status: 'imported',
      };
    } catch (error) {
      return {
        reason:
          error instanceof BrowserImportError ? error.reason : 'read-failed',
        status: 'failed',
      };
    }
  }

  private async read(rawRequest: unknown): Promise<CookieReadResult> {
    const request = isRecord(rawRequest) ? rawRequest : {};
    const source = IMPORT_SOURCES.find(({ id }) => id === request.sourceId);
    // Only a listed profile is read, so a path cannot lead anywhere else.
    const profile =
      source &&
      (await this.listProfiles(source)).find(
        ({ directory }) => directory === request.profileDirectory,
      );
    const file =
      source &&
      profile &&
      (await this.findCookieFile(source, profile.directory));
    if (!file) throw new BrowserImportError('unknown-profile');

    if (source.engine === 'safari') {
      try {
        return parseSafariCookies(await fs.readFile(file));
      } catch (error) {
        throw new BrowserImportError(
          isErrorCode(error, 'EPERM')
            ? 'needs-full-disk-access'
            : 'read-failed',
        );
      }
    }
    if (source.engine === 'firefox')
      return this.withCopy(file, readFirefoxCookies);

    const { account, service } = source.keychain;
    let secret: string;
    try {
      secret = await this.readKeychainSecret(service, account);
    } catch {
      throw new BrowserImportError('keychain-denied');
    }
    const key = deriveChromiumKey(secret);
    return this.withCopy(file, (copy) => readChromiumCookies(copy, key));
  }

  private async withCopy<T>(
    file: string,
    read: (copy: string) => T,
  ): Promise<T> {
    // mkdtemp makes the folder readable by this user only.
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), 'genfeed-browser-import-'),
    );
    try {
      const copy = path.join(directory, 'cookies');
      for (const suffix of DATABASE_SIDECARS) {
        await fs
          .copyFile(`${file}${suffix}`, `${copy}${suffix}`)
          .catch((error: unknown) => {
            if (!suffix || !isErrorCode(error, 'ENOENT')) throw error;
          });
      }
      return read(copy);
    } finally {
      await fs.rm(directory, { force: true, recursive: true });
    }
  }

  private async findCookieFile(
    source: ImportSource,
    directory: string,
  ): Promise<string | null> {
    for (const name of COOKIE_FILES[source.engine]) {
      const file = path.join(this.homeDir, source.root, directory, name);
      try {
        if ((await fs.stat(file)).isFile()) return file;
      } catch (error) {
        // macOS hides Safari's file until Genfeed has Full Disk Access. It is
        // offered anyway, so the user learns what to allow.
        if (source.engine === 'safari' && isErrorCode(error, 'EPERM'))
          return file;
      }
    }
    return null;
  }

  private async listProfiles(
    source: ImportSource,
  ): Promise<IDesktopBrowserImportProfile[]> {
    const root = path.join(this.homeDir, source.root);
    let candidates: string[];
    let names = new Map<string, string>();
    if (source.engine === 'safari') {
      candidates = ['.'];
      names.set('.', source.name);
    } else if (source.engine === 'firefox') {
      candidates = (await listFolders(path.join(root, 'Profiles'))).map(
        (name) => `Profiles/${name}`,
      );
    } else {
      candidates = ['.', ...(await listFolders(root))];
      names = await readChromiumProfileNames(root);
    }

    const profiles: IDesktopBrowserImportProfile[] = [];
    for (const directory of candidates) {
      if (await this.findCookieFile(source, directory)) {
        const fallback = directory === '.' ? source.name : directory;
        profiles.push({
          directory,
          name: names.get(directory) ?? path.basename(fallback),
        });
      }
    }
    return profiles;
  }
}
