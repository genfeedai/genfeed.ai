import assert from 'node:assert/strict';
import test from 'node:test';
import {
  changedEndpoints,
  changedRoutes,
  changedTestIds,
  describeReferences,
  findReferences,
  routeTail,
} from './e2e-spec-references.mjs';

const diff = [
  'diff --git a/apps/web/src/features/Panel.tsx b/apps/web/src/features/Panel.tsx',
  '--- a/apps/web/src/features/Panel.tsx',
  '+++ b/apps/web/src/features/Panel.tsx',
  '@@ -1,1 +1,1 @@',
  '-<div data-testid="ads-wall-tile" />',
  '+<div data-testid="ads-wall-card" />',
  'diff --git a/packages/services/ads/ads-research.service.ts b/packages/services/ads/ads-research.service.ts',
  '--- a/packages/services/ads/ads-research.service.ts',
  '+++ b/packages/services/ads/ads-research.service.ts',
  '@@ -1,1 +1,1 @@',
  "-  return this.get('/ads/discovery');",
  `+  return this.get(\`/ads/discovery/$\{id}\`);`,
  'diff --git a/packages/services/ads/ads-research.service.test.ts b/packages/services/ads/ads-research.service.test.ts',
  '--- a/packages/services/ads/ads-research.service.test.ts',
  '+++ b/packages/services/ads/ads-research.service.test.ts',
  '@@ -1,1 +1,1 @@',
  '+<div data-testid="only-in-a-test" />',
].join('\n');

test('routeTail keeps the static tail after the last dynamic segment', () => {
  assert.equal(
    routeTail('(app)/[orgSlug]/[brandSlug]/discovery/ads'),
    'discovery/ads',
  );
  assert.equal(
    routeTail('(onboarding)/onboarding/(wizard)/brand'),
    'onboarding/brand',
  );
  assert.equal(routeTail('oauth/[platform]'), '');
});

test('changedRoutes reads pages, layouts and route handlers', () => {
  assert.deepEqual(
    changedRoutes([
      'apps/web/app/(app)/[orgSlug]/[brandSlug]/discovery/ads/page.tsx',
      'apps/web/app/oauth/[platform]/page.tsx',
      'apps/web/src/features/Panel.tsx',
    ]),
    ['discovery/ads'],
  );
});

test('changedTestIds reads added and removed ids of shipped sources only', () => {
  assert.deepEqual(changedTestIds(diff).sort(), [
    'ads-wall-card',
    'ads-wall-tile',
  ]);
});

test('changedEndpoints keeps the static part of an API path', () => {
  assert.deepEqual(changedEndpoints(diff), ['ads/discovery']);
});

test('findReferences lists each file with what it references', () => {
  const references = findReferences({
    endpoints: ['ads/discovery'],
    routes: ['discovery/ads'],
    specs: [
      {
        content: "await page.route('**/ads/discovery**', fulfill);",
        file: 'playwright/e2e/tests/ads.spec.ts',
      },
      {
        content: "await page.goto('/o/b/discovery/ads');",
        file: 'playwright/e2e/tests/nav.spec.ts',
      },
      {
        content: "page.goto('/other');",
        file: 'playwright/e2e/tests/other.spec.ts',
      },
    ],
    testIds: ['ads-wall-tile'],
  });
  assert.deepEqual(
    references.map(({ file, hits }) => [file, hits.map(({ kind }) => kind)]),
    [
      ['playwright/e2e/tests/ads.spec.ts', ['endpoint']],
      ['playwright/e2e/tests/nav.spec.ts', ['route']],
    ],
  );
});

test('describeReferences marks a file the PR did not touch', () => {
  const text = describeReferences(
    [
      {
        file: 'playwright/e2e/tests/ads.spec.ts',
        hits: [{ kind: 'endpoint', value: 'ads/discovery' }],
      },
    ],
    [],
  );
  assert.match(text, /`playwright\/e2e\/tests\/ads\.spec\.ts` \(not touched\)/);
});
