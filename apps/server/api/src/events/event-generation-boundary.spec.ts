import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Landing pages make media through `MediaGenerationService`. The services below
 * are the provider side of it; an import of one is a second copy starting.
 */
const PROVIDER_IMPORT =
  /from '@api\/(services\/integrations\/(?!llm\/|openrouter\/dto\/|stripe\/)|collections\/(images|videos|musics|voices)\/)[^']*'/g;

describe('event generation boundary', () => {
  it('reaches image, video, speech and music providers only through the shared service', () => {
    const files = readdirSync(__dirname).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'),
    );
    const direct = files.flatMap((name) =>
      [
        ...readFileSync(join(__dirname, name), 'utf8').matchAll(
          PROVIDER_IMPORT,
        ),
      ].map(([statement]) => `${name}: ${statement}`),
    );

    expect(files).toContain('event-fulfilment.service.ts');
    expect(direct).toEqual([]);
  });
});
