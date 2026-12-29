import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkGenerationKindGates,
  findStaleGenerationKindGates,
} from './check-generation-kind-gates';

const testDirs: string[] = [];

afterEach(() => {
  for (const testDir of testDirs.splice(0))
    rmSync(testDir, { force: true, recursive: true });
});

const SERVICE =
  'apps/server/api/src/collections/videos/services/new.service.ts';

function fixture(file: string, source: string): string {
  const rootDir = mkdtempSync(path.join(tmpdir(), 'generation-kind-gates-'));
  testDirs.push(rootDir);
  const absolutePath = path.join(rootDir, file);
  mkdirSync(path.dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, source);
  return rootDir;
}

describe('generation kind gates', () => {
  it.each([
    'await this.replicateService.runModel(model, input);',
    'await this.falService\n  .generateVideo(model, input);',
    'await this.heygenVideoTools.submitVideoTranslation(input);',
    'await this.musicProviderRegistry.generate(input);',
  ])('names a submission that never asks: %s', (submission) => {
    const rootDir = fixture(SERVICE, `const start = 1;\n${submission}`);

    expect(checkGenerationKindGates({ gatedByCaller: [], rootDir })).toEqual([
      { file: SERVICE, line: 2 },
    ]);
  });

  it('accepts a submission that asks first', () => {
    const rootDir = fixture(
      SERVICE,
      "await this.generationKinds.assertGenerationKindAllowed(org, 'video');\nawait this.falService.generateVideo(model, input);",
    );

    expect(checkGenerationKindGates({ gatedByCaller: [], rootDir })).toEqual(
      [],
    );
  });

  it.each([
    'await this.replicateService.generateTextCompletionWithUsage(input);',
    'await this.heygenService.generateSpeech(input);',
    'await this.falService.readQueuedMedia(id);',
  ])('ignores text, speech and polls: %s', (call) => {
    const rootDir = fixture(SERVICE, call);

    expect(checkGenerationKindGates({ gatedByCaller: [], rootDir })).toEqual(
      [],
    );
  });

  it('reports a listed file that no longer submits anything', () => {
    const gatedByCaller = [{ file: SERVICE, reason: 'its caller asks' }];

    expect(
      findStaleGenerationKindGates({
        gatedByCaller,
        rootDir: fixture(SERVICE, 'const nothing = true;'),
      }),
    ).toEqual(gatedByCaller);
    expect(
      findStaleGenerationKindGates({
        gatedByCaller,
        rootDir: fixture(SERVICE, 'await this.fal.run(model, input);'),
      }),
    ).toEqual([]);
  });
});
