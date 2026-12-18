import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL_UUID_PATTERN = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;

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

export function auditBrowserStoreBundle(root) {
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !STORE_FILE_PATTERN.test(entry.name)) continue;
    const file = join(entry.parentPath, entry.name);
    const content = readFileSync(file, 'utf8');
    const host = content.match(SCRIPT_HOST_PATTERN)?.[0];
    if (host || REMOTE_SCRIPT_PATTERN.test(content)) {
      throw new Error(
        `Remote executable reference in ${relative(root, file)} (${host ?? 'external script tag'}).`,
      );
    }
  }
}

export function prepareMobileConfig({
  config,
  version,
  ref,
  build,
  token,
  projectId,
}) {
  validateVersion(version, ref, 'mobile-v');
  if (config.expo?.version !== version)
    throw new Error('Expo app version must match the mobile package version.');
  if (!build) return structuredClone(config);
  if (!token?.trim())
    throw new Error('EXPO_TOKEN is required for a remote EAS build.');
  if (!UUID_PATTERN.test(projectId ?? '') || NIL_UUID_PATTERN.test(projectId)) {
    throw new Error(
      'EXPO_PROJECT_ID must identify the linked Expo project (UUID).',
    );
  }
  if (!config.expo.ios?.bundleIdentifier || !config.expo.android?.package) {
    throw new Error(
      'Expo app config must define iOS bundleIdentifier and Android package.',
    );
  }
  const result = structuredClone(config);
  result.expo.extra = {
    ...result.expo.extra,
    eas: { ...result.expo.extra?.eas, projectId },
  };
  return result;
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
      const build = process.env.REMOTE_BUILD === 'true';
      prepareMobileConfig({
        config,
        version: readJson('apps/mobile/package.json').version,
        ref: process.env.GITHUB_REF,
        build,
        token: process.env.EXPO_TOKEN,
        projectId: process.env.EXPO_PROJECT_ID,
      });
      if (
        build &&
        config.expo.extra?.eas?.projectId !== process.env.EXPO_PROJECT_ID
      )
        throw new Error('Expo app config must use EXPO_PROJECT_ID.');
    } else throw new Error('Select browser or mobile delivery validation.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
