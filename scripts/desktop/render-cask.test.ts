import { describe, expect, it } from 'vitest';
import {
  assertNotDowngrade,
  type DesktopReleaseManifest,
  findMacArm64Artifact,
  renderCask,
} from './render-cask';

const SHA256 =
  '9eed87eda1f58a9f7c60d55039c8d2e6dd681d728822c70e29a457d747d91b6f';

function manifest(
  overrides: Partial<DesktopReleaseManifest> = {},
): DesktopReleaseManifest {
  return {
    artifacts: [
      { name: 'Genfeed-0.2.0-arm64.dmg', sha256: SHA256, sizeBytes: 155_000 },
      {
        name: 'Genfeed-0.2.0-arm64.zip',
        sha256: 'a'.repeat(64),
        sizeBytes: 150_000,
      },
    ],
    tag: 'desktop-v0.2.0',
    version: '0.2.0',
    ...overrides,
  };
}

describe('findMacArm64Artifact', () => {
  it('picks the disk image over the updater zip', () => {
    expect(findMacArm64Artifact(manifest()).name).toBe(
      'Genfeed-0.2.0-arm64.dmg',
    );
  });

  it('fails when no arm64 disk image was published', () => {
    expect(() =>
      findMacArm64Artifact(
        manifest({
          artifacts: [
            {
              name: 'Genfeed-0.2.0-arm64.zip',
              sha256: SHA256,
              sizeBytes: 1,
            },
          ],
        }),
      ),
    ).toThrow(/no Genfeed-\*-arm64\.dmg/);
  });
});

describe('renderCask', () => {
  it('carries the release version and the manifest checksum', () => {
    const cask = renderCask(manifest());

    expect(cask).toContain('cask "genfeed" do');
    expect(cask).toContain('version "0.2.0"');
    expect(cask).toContain(`sha256 "${SHA256}"`);
  });

  it('builds the download URL from the desktop tag series', () => {
    expect(renderCask(manifest())).toContain(
      'releases/download/desktop-v#{version}/Genfeed-#{version}-arm64.dmg',
    );
  });

  it('declares auto_updates so electron-updater does not strand the cask', () => {
    expect(renderCask(manifest())).toContain('auto_updates true');
  });

  it('uses the release-scanning livecheck strategy, never :github_latest', () => {
    const cask = renderCask(manifest());

    expect(cask).toContain('strategy :github_releases');
    expect(cask).not.toContain('strategy :github_latest');
  });

  it('restricts the cask to Apple Silicon, matching the only artifact built', () => {
    expect(renderCask(manifest())).toContain('depends_on arch: :arm64');
  });

  it('installs the app under its packaged name', () => {
    expect(renderCask(manifest())).toContain('app "Genfeed.app"');
  });

  it('uses only settings Homebrew still supports', () => {
    const cask = renderCask(manifest());

    expect(cask).toContain('depends_on macos: :ventura\n');
    expect(cask).not.toContain('verified:');
  });

  it('removes the updater caches on zap', () => {
    const zap = renderCask(manifest()).split('zap trash: [')[1];

    expect(zap).toContain('"~/Library/Caches/@genfeedaidesktop-updater"');
    expect(zap).toContain('"~/Library/Caches/ai.genfeed.desktop.ShipIt"');
  });

  it('rejects an artifact whose filename disagrees with the release version', () => {
    expect(() =>
      renderCask(
        manifest({
          artifacts: [
            {
              name: 'Genfeed-0.1.0-arm64.dmg',
              sha256: SHA256,
              sizeBytes: 155_000,
            },
          ],
        }),
      ),
    ).toThrow(/does not carry the release version 0\.2\.0/);
  });
});

describe('assertNotDowngrade', () => {
  const published = renderCask(manifest());

  it('refuses to replace a newer cask when an old release job is re-run', () => {
    expect(() => assertNotDowngrade(published, '0.1.9')).toThrow(
      /already serves 0\.2\.0, newer than 0\.1\.9/,
    );
  });

  it('allows the same version and newer ones, compared as numbers', () => {
    expect(() => assertNotDowngrade(published, '0.2.0')).not.toThrow();
    expect(() => assertNotDowngrade(published, '0.10.0')).not.toThrow();
  });

  it('orders a prerelease before the final release of the same version', () => {
    const beta = published.replace('version "0.2.0"', 'version "0.2.0-beta.2"');

    expect(() => assertNotDowngrade(beta, '0.2.0')).not.toThrow();
    expect(() => assertNotDowngrade(beta, '0.2.0-beta.10')).not.toThrow();
    expect(() => assertNotDowngrade(beta, '0.2.0-beta.1')).toThrow(/newer/);
    expect(() => assertNotDowngrade(published, '0.2.0-beta.2')).toThrow(
      /newer/,
    );
  });

  it('fails when the published cask has no readable version', () => {
    expect(() => assertNotDowngrade('cask "genfeed" do', '0.2.0')).toThrow(
      /no version/,
    );
  });
});
