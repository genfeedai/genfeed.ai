import {
  type AdMultiplierOperation,
  buildAdMultiplierEdit,
  describeAdMultiplierPlanError,
  planAdMultiplierVersions,
  resolveTranslationSource,
} from '@api/collections/content-runs/services/ad-multiplier-state';
import type { AdMultiplierSelection } from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';

const selection = (
  overrides: Partial<AdMultiplierSelection> = {},
): AdMultiplierSelection => ({
  avatars: [{ imageId: 'maya' }, { imageId: 'jonas' }],
  changes: [],
  hasOriginalPerson: true,
  languages: ['es', 'de'],
  sourceVideoId: 'source',
  ...overrides,
});

const edit = (
  overrides: Partial<AdMultiplierOperation>,
): AdMultiplierOperation => ({
  actorUserId: 'user',
  billing: 'none',
  billingMode: 'platform',
  credits: 284,
  id: crypto.randomUUID(),
  isKept: false,
  kind: 'edit',
  language: null,
  lookId: 'maya',
  state: 'pending',
  updatedAt: '2026-12-28T12:00:00.000Z',
  ...overrides,
});

describe('ad multiplier plan', () => {
  it('multiplies avatars by languages without remaking the original', () => {
    const versions = planAdMultiplierVersions(selection());

    expect(
      versions.map(({ lookId, language }) => `${lookId}:${language}`),
    ).toEqual([
      'original:es',
      'original:de',
      'maya:null',
      'maya:es',
      'maya:de',
      'jonas:null',
      'jonas:es',
      'jonas:de',
    ]);
    expect(versions.filter(({ kind }) => kind === 'edit')).toHaveLength(2);
  });

  it('edits the original person too when something else changes', () => {
    const versions = planAdMultiplierVersions(
      selection({
        avatars: [],
        changes: [{ instruction: 'a garden', kind: 'setting' }],
        languages: ['es'],
      }),
    );

    expect(versions).toEqual([
      { kind: 'edit', language: null, lookId: 'original' },
      { kind: 'translation', language: 'es', lookId: 'original' },
    ]);
  });

  it('refuses an empty selection and one above the maximum', () => {
    expect(describeAdMultiplierPlanError(0)).toContain('Pick an avatar');
    expect(describeAdMultiplierPlanError(12)).toBeUndefined();
    expect(describeAdMultiplierPlanError(13)).toContain('at most 12');
  });

  it('numbers each picture by its place in the references', () => {
    const { prompt, references } = buildAdMultiplierEdit(
      selection({
        changes: [
          { instruction: 'a garden', kind: 'setting' },
          { imageId: 'shirt', instruction: 'a linen shirt', kind: 'clothing' },
        ],
      }),
      'maya',
    );

    expect(references).toEqual(['maya', 'shirt']);
    expect(prompt).toContain(
      'same one in every shot. Match reference image 1.',
    );
    expect(prompt).toContain('a linen shirt. Match reference image 2.');
    expect(prompt).toContain('a garden.\n');
  });
});

describe('the video a translation starts from', () => {
  const resolve = (operations: AdMultiplierOperation[], lookId = 'maya') =>
    resolveTranslationSource({ operations, selection: selection() }, lookId);

  it('is the source itself for the untouched original person', () => {
    expect(resolve([], 'original')).toEqual({
      assetId: 'source',
      state: 'ready',
    });
  });

  it('waits for a running edit and fails with a failed one', () => {
    expect(resolve([edit({ state: 'submitted' })]).state).toBe('waiting');
    expect(resolve([edit({ state: 'failed' })]).state).toBe('failed');
    expect(
      resolve([edit({ state: 'failed' }), edit({ state: 'pending' })]).state,
    ).toBe('waiting');
  });

  it('keeps using a finished edit while another take is made', () => {
    expect(
      resolve([
        edit({ assetId: 'first', state: 'ready' }),
        edit({ state: 'submitted' }),
      ]),
    ).toEqual({ assetId: 'first', state: 'ready' });
  });
});
