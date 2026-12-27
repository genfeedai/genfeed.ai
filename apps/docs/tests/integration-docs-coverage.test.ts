import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Platform } from '../../../packages/contracts/src/enums/platform.enum';
import { toPrismaCredentialPlatform } from '../../../packages/contracts/src/enums/platform-prisma.mapper';

const repositoryRoot = fileURLToPath(new URL('../../..', import.meta.url));
const integrationsContentDirectory = path.join(
  repositoryRoot,
  'apps/docs/content/integrations',
);

function readIntegrationDoc(fileName: string): string {
  return fs.readFileSync(
    path.join(integrationsContentDirectory, fileName),
    'utf8',
  );
}

describe('integration documentation coverage', () => {
  it('documents every server integration directory', () => {
    const serverIntegrationDirectory = path.join(
      repositoryRoot,
      'apps/server/api/src/services/integrations',
    );
    const adapterDirectories = fs
      .readdirSync(serverIntegrationDirectory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    const inventory = readIntegrationDoc('runtime-adapters.mdx');

    for (const directory of adapterDirectories) {
      expect(inventory, directory).toContain(`\`${directory}\``);
    }
  });

  it('documents every organization BYOK provider key', () => {
    const enumSource = fs.readFileSync(
      path.join(
        repositoryRoot,
        'packages/contracts/src/enums/byok-provider.enum.ts',
      ),
      'utf8',
    );
    const providerKeys = [...enumSource.matchAll(/= '([^']+)'/g)].map(
      (match) => match[1],
    );
    const providerGuide = readIntegrationDoc('ai-providers.mdx');

    for (const providerKey of providerKeys) {
      expect(providerGuide, providerKey).toContain(`\`${providerKey}\``);
    }
  });

  it('lists exactly the credential platforms offered by the product', () => {
    // Prisma retains retired labels for historical rows. Only product platforms
    // with a credential mapping belong in the connection guide.
    const credentialPlatforms = Object.values(Platform)
      .map(toPrismaCredentialPlatform)
      .filter(Boolean);
    const platformGuide = readIntegrationDoc('publishing-and-channels.mdx');
    const documentedKeys = [
      ...platformGuide.matchAll(/^\|\s*`([A-Z0-9_]+)`\s*\|/gm),
    ].map((match) => match[1]);
    expect(documentedKeys.sort()).toEqual(credentialPlatforms.sort());
  });
});
