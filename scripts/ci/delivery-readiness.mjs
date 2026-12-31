import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const STRICT_SEMVER_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const CHROME_EXTENSION_ID_PATTERN = /^[a-p]{32}$/;
const LOCALHOST_WORD_PATTERN = /\blocalhost\b/;
const STORE_FILE_PATTERN = /\.(?:m?js|html|json)$/i;
const SCRIPT_HOST_PATTERN =
  /\b(?:sentry-cdn\.com|cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com)\b/i;
const REMOTE_SCRIPT_PATTERN =
  /<script\b[^>]*\ssrc\s*=\s*(?:\\?["']\s*)?(?:https?:)?\/\//i;
const REMOTE_SCRIPT_URL_PATTERN =
  /\bhttps?:\/\/[^\s"'`()<>\\]+\.(?:m?js|wasm)(?![\w.-])/i;
const REMOTE_LOAD_PATTERN =
  /\bimport(?:Scripts)?\s*\(\s*\\?["'`](?:https?:)?\/\//;
const REMOTE_CODE_CHECKS = [
  [SCRIPT_HOST_PATTERN, 'script CDN host'],
  [REMOTE_SCRIPT_PATTERN, 'external script tag'],
  [REMOTE_SCRIPT_URL_PATTERN, 'script file URL'],
  [REMOTE_LOAD_PATTERN, 'remote import'],
];

// YouTube's video tiles. The extension may fill a YouTube comment box, but it may
// not read or score the videos on a page (YouTube Developer Policies III.E.4.h).
const YOUTUBE_TILE_PATTERN =
  /\byt-(?:lockup|content-metadata|thumbnail)-view-model\b|\bytd-(?:rich-item|grid-video|video)-renderer\b/;

function validateVersion(version, ref, prefix) {
  if (!STRICT_SEMVER_PATTERN.test(version ?? '')) {
    throw new Error(
      'Delivery package version must be a stable major.minor.patch version.',
    );
  }
  if (
    ref?.startsWith(`refs/tags/${prefix}`) &&
    ref !== `refs/tags/${prefix}${version}`
  ) {
    throw new Error('Release tag version must match the package version.');
  }
}

export function validateBrowserRelease({ version, ref, submit, keys }) {
  validateVersion(version, ref, 'extension-browser-v');
  if (!submit) return;
  if (ref !== `refs/tags/extension-browser-v${version}`) {
    throw new Error(
      'Browser submission requires the matching extension-browser release tag.',
    );
  }
  let config;
  try {
    config = JSON.parse(keys ?? '');
  } catch {
    throw new Error(
      'EXTENSION_SUBMIT_KEYS must contain valid Chrome publishing JSON.',
    );
  }
  if (
    !config ||
    typeof config !== 'object' ||
    Array.isArray(config) ||
    Object.keys(config).some((key) => !['chrome', '$schema'].includes(key)) ||
    ['clientId', 'clientSecret', 'refreshToken', 'extId'].some(
      (key) =>
        typeof config.chrome?.[key] !== 'string' || !config.chrome[key].trim(),
    ) ||
    !CHROME_EXTENSION_ID_PATTERN.test(config.chrome.extId)
  ) {
    throw new Error(
      'EXTENSION_SUBMIT_KEYS requires a Chrome clientId, clientSecret, refreshToken and 32-letter extId.',
    );
  }
}

// The store package must not carry the development `key` (the dashboard
// rejects it) or the localhost development hosts (reviewers flag unused hosts).
export function prepareBrowserStoreManifest(manifest) {
  const result = structuredClone(manifest);
  delete result.key;
  if (Array.isArray(result.host_permissions)) {
    result.host_permissions = result.host_permissions.filter(
      (host) => !LOCALHOST_WORD_PATTERN.test(host),
    );
  }
  return result;
}

function auditBrowserStoreManifest(root) {
  const file = join(root, 'manifest.json');
  if (!existsSync(file)) return;
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  if ('key' in manifest) {
    throw new Error('manifest.json still has the development key.');
  }
  const hosts = [
    ...(manifest.host_permissions ?? []),
    ...(manifest.content_scripts ?? []).flatMap((script) => script.matches),
  ];
  if (hosts.some((host) => LOCALHOST_WORD_PATTERN.test(host))) {
    throw new Error('manifest.json still has a localhost host.');
  }
}

export function auditBrowserStoreBundle(root) {
  auditBrowserStoreManifest(root);
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !STORE_FILE_PATTERN.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    const content = readFileSync(file, 'utf8');
    for (const [pattern, reason] of REMOTE_CODE_CHECKS) {
      const match = content.match(pattern)?.[0];
      if (match) {
        throw new Error(
          `Remote executable reference in ${relative(root, file)} (${reason}: ${match}).`,
        );
      }
    }
    const tile = content.match(YOUTUBE_TILE_PATTERN)?.[0];
    if (tile) {
      throw new Error(
        `YouTube video tiles are read in ${relative(root, file)} (${tile}).`,
      );
    }
  }
}

export function validateMobileRelease({ config, version }) {
  validateVersion(version);
  if (config.expo?.version !== version)
    throw new Error('Expo app version must match the mobile package version.');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
  try {
    if (process.argv[2] === 'browser') {
      validateBrowserRelease({
        version: readJson('apps/extension/package.json').version,
        ref: process.env.GITHUB_REF,
        submit: process.env.SUBMIT === 'true',
        keys: process.env.EXTENSION_SUBMIT_KEYS,
      });
    } else if (process.argv[2] === 'browser-store-manifest') {
      const file = process.argv[3];
      if (!file) throw new Error('Pass the manifest.json path to prepare.');
      writeFileSync(
        file,
        JSON.stringify(prepareBrowserStoreManifest(readJson(file))),
      );
    } else if (process.argv[2] === 'browser-store-bundle') {
      const root = process.argv[3];
      if (!root) throw new Error('Pass the unpacked store package directory.');
      auditBrowserStoreBundle(root);
    } else if (process.argv[2] === 'mobile') {
      const { default: config } = await import(
        '../../apps/mobile/app.config.js'
      );
      validateMobileRelease({
        config,
        version: readJson('apps/mobile/package.json').version,
      });
    } else throw new Error('Select browser or mobile delivery validation.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
