import type { CacheService } from '@api/services/cache/cache.service';
import { buildCrunContract } from '@api/services/integrations/crun/contracts/crun-contract-import.service';
import {
  CRUN_IMAGE_MANIFEST,
  CRUN_VIDEO_MANIFEST,
  type CrunManifestEntry,
} from '@api/services/integrations/crun/contracts/crun-manifest';
import { CrunClient } from '@api/services/integrations/crun/crun-client.service';
import {
  buildCrunImageProviderInput,
  buildCrunVideoProviderInput,
} from '@api/services/integrations/crun/crun-provider-input.util';
import type {
  CrunProviderRequest,
  CrunResolvedCredential,
} from '@api/services/integrations/crun/crun-task.schema';
import type {
  CrunInputField,
  CrunInputValue,
  CrunModelInputContract,
  CrunVideoQuoteControls,
} from '@genfeedai/contracts/interfaces';
import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

/**
 * The body sent to Crun is valid for every option the app lets a caller set
 * (#11699, #11831). The generator draws the controls the quote intent carries
 * (aspect ratio, resolution, duration, reference frames and the rest), the
 * real input builders turn them into a provider request, and the real
 * `CrunClient.createTask` puts it on the wire. The properties read the JSON
 * body the provider would receive: it passes the provider's own request
 * schema, and no option the caller set is missing from it.
 */

const FIXED = { numRuns: 300, seed: 11699 };
const RANDOM = { numRuns: 300 };

const MANIFEST = [
  ...CRUN_IMAGE_MANIFEST,
  ...CRUN_VIDEO_MANIFEST,
] as readonly CrunManifestEntry[];

const credential: CrunResolvedCredential = {
  apiKey: 'fixture-key',
  credentialSource: 'hosted',
  credentialId: null,
  credentialFingerprint: 'a'.repeat(64),
};

/** The control the app sends for each provider field it can set. */
const CONTROL_FIELDS = {
  aspectRatio: 'aspect_ratio',
  duration: 'duration',
  guidanceScale: 'cfg_scale',
  negativePrompt: 'negative_prompt',
  outputFormat: 'output_format',
  resolution: 'resolution',
  translatePrompt: 'translate_prompt',
} as const;

type ControlName = keyof typeof CONTROL_FIELDS;
type Controls = Partial<Record<ControlName, CrunInputValue>>;

interface AppRequest {
  controls: Controls;
  prompt: string;
  references: string[];
}

type Wire = Record<string, CrunInputValue>;

/** The request body schema the provider recorded for CreateTask. */
function providerRequestSchema(entry: CrunManifestEntry) {
  const openapi = entry.openapi as {
    paths: Record<
      string,
      {
        post: {
          requestBody: {
            content: {
              'application/json': { schema: Record<string, unknown> };
            };
          };
        };
      }
    >;
  };
  const schema =
    openapi.paths['/api/v1/client/job/CreateTask']?.post.requestBody.content[
      'application/json'
    ].schema;
  if (!schema) throw new Error(`No CreateTask schema for ${entry.endpoint}`);
  return z.fromJSONSchema(schema as never);
}

function valueArbitrary(
  field: CrunInputField,
  offered?: readonly CrunInputValue[],
): fc.Arbitrary<CrunInputValue> {
  // The provider lists durations the reviewed pricing does not cover yet; the
  // controls show them disabled, so only the priced ones are offered.
  if (offered?.length) return fc.constantFrom(...offered);
  if (field.enum?.length) return fc.constantFrom(...field.enum);
  switch (field.type) {
    case 'boolean':
      return fc.boolean();
    case 'integer':
      return fc.integer({
        max: field.maximum ?? 1000,
        min: field.minimum ?? 0,
      });
    case 'number':
      return fc.double({
        max: field.maximum ?? 1000,
        min: field.minimum ?? 0,
        noNaN: true,
      });
    default:
      return fc.string({
        maxLength: Math.min(field.maxLength ?? 60, 60),
        minLength: Math.max(field.minLength ?? 1, 1),
        unit: fc.constantFrom(...'abcdefghij'.split('')),
      });
  }
}

/** Reference URLs, as the reference resolver returns them. */
function referencesArbitrary(
  contract: CrunModelInputContract,
): fc.Arbitrary<string[]> {
  const field = contract.fields.img_urls;
  if (!field || contract.videoRules?.referenceMode === 'none')
    return fc.constant([]);
  // A video takes a start frame and an end frame; an image takes the field's own limit.
  const maxItems =
    contract.mediaKind === 'video' ? 2 : Math.min(field.maxItems ?? 3, 3);
  return fc
    .uniqueArray(fc.integer({ max: 9_999, min: 0 }), {
      maxLength: maxItems,
      minLength: 0,
    })
    .map((numbers) =>
      numbers.map((n) => `https://example.com/reference-${n}.jpg`),
    );
}

/** Every control the contract has a field for: required ones always, optional ones in any subset. */
function appRequestArbitrary(
  contract: CrunModelInputContract,
): fc.Arbitrary<AppRequest> {
  const names = (Object.keys(CONTROL_FIELDS) as ControlName[]).filter(
    (name) => contract.fields[CONTROL_FIELDS[name]],
  );
  return fc
    .tuple(
      fc.string({ maxLength: 60, minLength: 1, unit: 'grapheme-ascii' }),
      referencesArbitrary(contract),
      fc.tuple(
        ...names.map((name) => {
          const field = contract.fields[CONTROL_FIELDS[name]] as CrunInputField;
          return fc.record({
            include: fc.boolean(),
            value: valueArbitrary(
              field,
              name === 'duration'
                ? contract.videoRules?.availableDurations
                : undefined,
            ),
          });
        }),
      ),
    )
    .map(([prompt, references, drawn]) => ({
      controls: Object.fromEntries(
        names.flatMap((name, index) =>
          contract.fields[CONTROL_FIELDS[name]]?.isRequired ||
          drawn[index]?.include
            ? [[name, drawn[index]?.value as CrunInputValue]]
            : [],
        ),
      ),
      // The builder trims nothing but the video prompt; a letter-only prompt keeps both equal.
      prompt: prompt.replace(/\s/g, 'a'),
      references,
    }));
}

/** The provider request the app builds for one caller request. */
function buildRequest(
  contract: CrunModelInputContract,
  app: AppRequest,
): CrunProviderRequest | null {
  const built =
    contract.mediaKind === 'image'
      ? buildCrunImageProviderInput(contract, {
          controls: app.controls as never,
          prompt: app.prompt,
          references: app.references,
        })
      : buildCrunVideoProviderInput(contract, {
          controls: {
            contractVersion: contract.version,
            ...app.controls,
          } as CrunVideoQuoteControls,
          modelKey: `crun/${contract.endpoint}`,
          prompt: app.prompt,
          references: app.references,
        });
  return built.isValid
    ? { input: built.input, model: contract.endpoint }
    : null;
}

/** Sends the request through the client and returns the JSON body the provider would receive. */
async function sentBody(
  client: CrunClient,
  request: CrunProviderRequest,
): Promise<{ input: Wire; model: string }> {
  let body = '';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      body = init.body;
      return new Response(
        JSON.stringify({ code: 200, message: 'ok', data: { task_id: 'task' } }),
        { status: 200 },
      );
    }),
  );
  await client.createTask(credential, request);
  return JSON.parse(body) as { input: Wire; model: string };
}

const transport = new CrunClient({
  claimCrunRequestSlot: async () => ({ isAdmitted: true, retryAfterMs: 0 }),
} as unknown as CacheService);

/** A client that loses the first optional option on the way to the provider. */
class OptionDroppingClient extends CrunClient {
  constructor(private readonly contract: CrunModelInputContract) {
    super({
      claimCrunRequestSlot: async () => ({ isAdmitted: true, retryAfterMs: 0 }),
    } as unknown as CacheService);
  }

  override createTask(
    resolved: CrunResolvedCredential,
    request: CrunProviderRequest,
  ) {
    const dropped = Object.keys(request.input).find(
      (name) => name !== 'prompt' && !this.contract.fields[name]?.isRequired,
    );
    if (!dropped) return super.createTask(resolved, request);
    const { [dropped]: _omitted, ...input } = request.input;
    return super.createTask(resolved, { ...request, input });
  }
}

/** The caller's request names an auto aspect ratio the contract only allows with a reference. */
function isRefusedByContract(
  contract: CrunModelInputContract,
  app: AppRequest,
): boolean {
  return (
    contract.isAutoAspectReferenceRequired &&
    app.controls.aspectRatio === 'auto' &&
    app.references.length === 0
  );
}

/** What the wire body must carry for what the caller set; null when it carries it all. */
function missingFromBody(
  contract: CrunModelInputContract,
  app: AppRequest,
  body: { input: Wire },
): string | null {
  const expected: Wire = { prompt: app.prompt };
  for (const [name, value] of Object.entries(app.controls)) {
    // The contract states the one exception: the aspect ratio is ignored when
    // a start frame is given.
    if (
      name === 'aspectRatio' &&
      app.references.length > 0 &&
      contract.videoRules?.omitAspectRatioWithReferences
    )
      continue;
    expected[CONTROL_FIELDS[name as ControlName]] = value as CrunInputValue;
  }
  if (app.references.length > 0 && contract.fields.img_urls)
    expected.img_urls = app.references;
  Object.assign(expected, contract.serverOverrides);

  for (const [name, value] of Object.entries(expected))
    if (JSON.stringify(body.input[name]) !== JSON.stringify(value))
      return `${name}: sent ${JSON.stringify(body.input[name])}, expected ${JSON.stringify(value)}`;
  return null;
}

afterEach(() => vi.unstubAllGlobals());

describe.each(MANIFEST.map((entry) => [entry.endpoint, entry] as const))(
  'Crun request body for %s',
  (_endpoint, entry) => {
    const contract = buildCrunContract(entry);
    const providerSchema = providerRequestSchema(entry);

    describe.each([
      ['a fixed seed', FIXED],
      ['a random seed', RANDOM],
    ])('(%s)', (_name, params) => {
      it('passes the provider request schema for every option the app offers', async () => {
        await fc.assert(
          fc.asyncProperty(appRequestArbitrary(contract), async (app) => {
            fc.pre(!isRefusedByContract(contract, app));
            const request = buildRequest(contract, app);
            expect(request, JSON.stringify(app)).not.toBeNull();
            if (!request) return;

            const body = await sentBody(transport, request);
            const parsed = providerSchema.safeParse(body);
            expect(
              parsed.success,
              `${JSON.stringify(body)} ${parsed.success ? '' : parsed.error.message}`,
            ).toBe(true);
          }),
          params,
        );
      });

      it('sends every option the caller set', async () => {
        await fc.assert(
          fc.asyncProperty(appRequestArbitrary(contract), async (app) => {
            fc.pre(!isRefusedByContract(contract, app));
            const request = buildRequest(contract, app);
            if (!request) return;

            const body = await sentBody(transport, request);
            expect(
              missingFromBody(contract, app, body),
              JSON.stringify(app),
            ).toBeNull();
          }),
          params,
        );
      });
    });

    it('would catch an option lost between the builder and the provider', async () => {
      const outcome = await fc.check(
        fc.asyncProperty(appRequestArbitrary(contract), async (app) => {
          fc.pre(!isRefusedByContract(contract, app));
          const request = buildRequest(contract, app);
          if (!request) return true;
          const body = await sentBody(
            new OptionDroppingClient(contract),
            request,
          );
          return missingFromBody(contract, app, body) === null;
        }),
        { seed: 11699 },
      );

      expect(outcome.failed).toBe(true);
    });
  },
);
