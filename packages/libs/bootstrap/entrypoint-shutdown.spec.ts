import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as bootstrapExports from './index';

const serversRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../apps/server',
);

const entrypoints = readdirSync(serversRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => ({
    file: path.join(serversRoot, entry.name, 'src/main.ts'),
    service: entry.name,
  }))
  .flatMap(({ file, service }) => {
    try {
      return [{ service, source: readFileSync(file, 'utf8') }];
    } catch {
      return [];
    }
  });

/** Services on `runService` get the drain from it. */
const DRAINS = /\b(?:registerGracefulDrain|runService)\(/;

describe('server entrypoint shutdown', () => {
  it.each(entrypoints)(
    '$service drains before exit and has no second signal path',
    ({ source }) => {
      expect(source).toMatch(DRAINS);
      expect(source).not.toMatch(
        /enableShutdownHooks\(|process\.(?:on|once)\(/,
      );
    },
  );

  it.each(entrypoints)(
    '$service imports only what @libs/bootstrap exports',
    ({ source }) => {
      const imported = [
        ...source.matchAll(
          /import\s*\{([^}]*)\}\s*from\s*'@libs\/bootstrap';/g,
        ),
      ].flatMap((match) =>
        (match[1] ?? '')
          .split(',')
          .map((name) => name.trim())
          .filter(Boolean),
      );

      expect(
        imported.filter((name) => !(name in bootstrapExports)),
      ).toStrictEqual([]);
    },
  );
});
