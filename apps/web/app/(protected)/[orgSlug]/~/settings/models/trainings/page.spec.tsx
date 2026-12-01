import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as PageModule from '@app/(protected)/[orgSlug]/~/settings/models/trainings/page';
import { runPageModuleTests } from '@shared/pages/pageTestUtils';
import { describe, expect, it } from 'vitest';

runPageModuleTests(
  'app/(protected)/settings/models/trainings/page',
  PageModule,
);

describe('synchronous route shell', () => {
  it('renders the trainings view without awaiting URL props', () => {
    const source = readFileSync(
      join(
        process.cwd(),
        'app/(protected)/[orgSlug]/~/settings/models/trainings/page.tsx',
      ),
      'utf8',
    );
    expect(source).toMatch(/export default function/);
    expect(source).not.toMatch(/await (params|searchParams)/);
    expect(source).toContain(
      '<ModelsTypePageClientContent type="trainings" />',
    );
  });
});
