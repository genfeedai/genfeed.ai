#!/usr/bin/env node

const crypto = require('node:crypto');
const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const RELEASE_ARTIFACT_EXTENSION_PATTERN = /\.(dmg|zip|blockmap)$/u;

const desktopRoot = path.resolve(__dirname, '..');
const releaseRoot = path.join(desktopRoot, 'release');
const packageJsonPath = path.join(desktopRoot, 'package.json');
const manifestPath = path.join(releaseRoot, 'genfeed-desktop-release.json');

function readPackageJson() {
  return JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
}

function readGitValue(args, fallback) {
  try {
    return execSync(`git ${args}`, {
      cwd: desktopRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return fallback;
  }
}

function getReleaseChannel() {
  const refName = process.env.GITHUB_REF_NAME || '';

  if (refName.startsWith('desktop-v')) {
    return 'desktop-tag';
  }

  if (process.env.GITHUB_ACTIONS) {
    return 'workflow-dispatch';
  }

  return 'local';
}

async function getArtifactSha256(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

async function listReleaseArtifacts(targetReleaseRoot = releaseRoot) {
  if (!fs.existsSync(targetReleaseRoot)) {
    return [];
  }

  const entries = fs
    .readdirSync(targetReleaseRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .filter((entry) => entry.name !== path.basename(manifestPath))
    .filter((entry) => RELEASE_ARTIFACT_EXTENSION_PATTERN.test(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name));

  const artifacts = [];
  for (const entry of entries) {
    const filePath = path.join(targetReleaseRoot, entry.name);
    const stat = fs.statSync(filePath);

    artifacts.push({
      name: entry.name,
      sha256: await getArtifactSha256(filePath),
      sizeBytes: stat.size,
    });
  }

  return artifacts;
}

async function writeManifest(targetReleaseRoot = releaseRoot) {
  const packageJson = readPackageJson();
  const build = packageJson.build || {};
  const mac = build.mac || {};
  const gitCommit =
    process.env.GITHUB_SHA || readGitValue('rev-parse HEAD', 'unknown');
  const gitTag =
    process.env.GITHUB_REF_NAME ||
    readGitValue('describe --tags --exact-match', '');
  const outputManifestPath = path.join(
    targetReleaseRoot,
    'genfeed-desktop-release.json',
  );

  const manifest = {
    appId: build.appId,
    artifactName: build.artifactName,
    artifacts: await listReleaseArtifacts(targetReleaseRoot),
    channel: getReleaseChannel(),
    commit: gitCommit,
    generatedAt: new Date().toISOString(),
    mac: {
      category: mac.category,
      hardenedRuntime: mac.hardenedRuntime === true,
      notarization: {
        afterSign: build.afterSign,
        requiredEnvironment: [
          'APPLE_API_KEY',
          'APPLE_API_KEY_ID',
          'APPLE_API_ISSUER',
        ],
      },
      signing: {
        certificateEnvironment: [
          'DEVELOPER_ID_P12_BASE64',
          'DEVELOPER_ID_P12_PASSWORD',
        ],
        entitlements: mac.entitlements,
      },
      targets: mac.target || [],
    },
    productName: packageJson.productName,
    release: process.env.GENFEED_DESKTOP_RELEASE || gitCommit,
    tag: gitTag || null,
    version: packageJson.version,
  };

  fs.mkdirSync(targetReleaseRoot, { recursive: true });
  fs.writeFileSync(
    outputManifestPath,
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  process.stdout.write(
    `Wrote desktop release manifest to ${outputManifestPath}\n`,
  );
}

module.exports = {
  getArtifactSha256,
  listReleaseArtifacts,
  writeManifest,
};

if (require.main === module) {
  writeManifest().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.stack || error.message : String(error)}\n`,
    );
    process.exit(1);
  });
}
