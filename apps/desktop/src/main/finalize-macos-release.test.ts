import { describe, expect, it } from 'bun:test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

interface MacosReleaseFinalizer {
  finalizeMacosRelease(releaseRoot: string): Promise<void>;
}

interface ReleaseManifestWriter {
  listReleaseArtifacts(releaseRoot: string): Promise<
    Array<{
      name: string;
      sha256: string;
      sizeBytes: number;
    }>
  >;
}

const require = createRequire(import.meta.url);
const { finalizeMacosRelease } =
  require('../../scripts/finalize-macos-release.cjs') as MacosReleaseFinalizer;
const { listReleaseArtifacts } =
  require('../../scripts/write-release-manifest.cjs') as ReleaseManifestWriter;

describe('finalize macOS release metadata', () => {
  it('refreshes the stapled DMG checksum via streaming hash and removes its stale blockmap', async () => {
    const releaseRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), 'genfeed-macos-release-'),
    );
    const dmgName = 'Genfeed-0.1.1-arm64.dmg';
    const dmgPath = path.join(releaseRoot, dmgName);
    const blockmapPath = `${dmgPath}.blockmap`;
    const metadataPath = path.join(releaseRoot, 'latest-mac.yml');
    const dmgBytes = Buffer.from('notarized and stapled dmg');

    try {
      fs.writeFileSync(dmgPath, dmgBytes);
      fs.writeFileSync(blockmapPath, 'pre-staple blockmap');
      fs.writeFileSync(
        metadataPath,
        `version: 0.1.1
files:
  - url: Genfeed-0.1.1-arm64.zip
    sha512: zip-checksum
    size: 123
  - url: ${dmgName}
    sha512: stale-dmg-checksum
    size: 456
path: Genfeed-0.1.1-arm64.zip
sha512: zip-checksum
`,
      );

      await finalizeMacosRelease(releaseRoot);

      const expectedChecksum = crypto
        .createHash('sha512')
        .update(dmgBytes)
        .digest('base64');
      const metadata = fs.readFileSync(metadataPath, 'utf8');

      expect(metadata).toContain(`sha512: ${expectedChecksum}`);
      expect(metadata).toContain(`size: ${dmgBytes.byteLength}`);
      expect(metadata).toContain('sha512: zip-checksum');
      expect(fs.existsSync(blockmapPath)).toBe(false);

      const manifestArtifacts = await listReleaseArtifacts(releaseRoot);
      expect(manifestArtifacts).toEqual([
        {
          name: dmgName,
          sha256: crypto.createHash('sha256').update(dmgBytes).digest('hex'),
          sizeBytes: dmgBytes.byteLength,
        },
      ]);
    } finally {
      fs.rmSync(releaseRoot, { force: true, recursive: true });
    }
  });
});
