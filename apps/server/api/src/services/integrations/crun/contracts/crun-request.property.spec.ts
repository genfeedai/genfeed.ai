import { buildCrunContract } from '@api/services/integrations/crun/contracts/crun-contract-import.service';
import {
  CRUN_IMAGE_MANIFEST,
  CRUN_VIDEO_MANIFEST,
  type CrunManifestEntry,
} from '@api/services/integrations/crun/contracts/crun-manifest';
import type {
  CrunInputField,
  CrunInputValue,
  CrunModelInputContract,
} from '@genfeedai/contracts/interfaces';
import { normalizeCrunInput } from '@genfeedai/helpers/crun-input-contract.helper';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

/**
 * The request built for a Crun model is valid for every option its recorded
 * contract offers (#11699). For each reviewed model the generator draws every
 * kind of value the contract allows, and the properties state what must hold:
 * the request passes the provider's own request schema, and no option the
 * caller set is silently dropped.
 */

const FIXED = { numRuns: 300, seed: 11699 };
const RANDOM = { numRuns: 300 };

const MANIFEST = [
  ...CRUN_IMAGE_MANIFEST,
  ...CRUN_VIDEO_MANIFEST,
] as readonly CrunManifestEntry[];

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
    case 'array':
      return fc
        .array(
          fc
            .integer({ max: 9_999, min: 0 })
            .map((n) => `https://example.com/reference-${n}.jpg`),
          {
            maxLength: field.maxItems ?? 3,
            minLength: Math.max(field.minItems ?? 1, 1),
          },
        )
        .map((urls) => urls as string[]);
    default:
      return fc.string({
        maxLength: Math.min(field.maxLength ?? 60, 60),
        minLength: Math.max(field.minLength ?? 1, 1),
        unit: fc.constantFrom(...'abcdefghij'.split('')),
      });
  }
}

/** Every required field plus any subset of the optional ones. */
function inputArbitrary(
  contract: CrunModelInputContract,
): fc.Arbitrary<Record<string, CrunInputValue>> {
  // A text-only video model refuses reference images; that rule is stated in
  // the contract helper, so the generator leaves the field out.
  const textOnly = contract.endpoint === 'google/veo3-1-fast-t2v';
  const names = Object.keys(contract.fields).filter(
    (name) => !(textOnly && name === 'img_urls'),
  );

  return fc
    .tuple(
      ...names.map((name) =>
        fc.record({
          include: fc.boolean(),
          value: valueArbitrary(
            contract.fields[name] as CrunInputField,
            name === 'duration'
              ? contract.videoRules?.availableDurations
              : undefined,
          ),
        }),
      ),
    )
    .map((drawn) =>
      Object.fromEntries(
        names.flatMap((name, index) =>
          contract.fields[name]?.isRequired || drawn[index]?.include
            ? [[name, drawn[index]?.value as CrunInputValue]]
            : [],
        ),
      ),
    );
}

function hasReference(
  contract: CrunModelInputContract,
  values: Record<string, CrunInputValue>,
): boolean {
  return Object.keys(contract.referenceRoles).some(
    (name) => Array.isArray(values[name]) && values[name].length > 0,
  );
}

describe.each(MANIFEST.map((entry) => [entry.endpoint, entry] as const))(
  'Crun request for %s',
  (_endpoint, entry) => {
    const contract = buildCrunContract(entry);
    const providerSchema = providerRequestSchema(entry);

    describe.each([
      ['a fixed seed', FIXED],
      ['a random seed', RANDOM],
    ])('(%s)', (_name, params) => {
      it('passes the provider request schema for every option the contract offers', () => {
        fc.assert(
          fc.property(inputArbitrary(contract), (values) => {
            fc.pre(
              !(
                contract.isAutoAspectReferenceRequired &&
                values.aspect_ratio === 'auto' &&
                !hasReference(contract, values)
              ),
            );
            const result = normalizeCrunInput(contract, values);
            expect(result, JSON.stringify(values)).toMatchObject({
              isValid: true,
            });
            if (!result.isValid) return;

            const request = { input: result.input, model: contract.endpoint };
            const parsed = providerSchema.safeParse(request);
            expect(
              parsed.success,
              `${JSON.stringify(request)} ${parsed.success ? '' : parsed.error.message}`,
            ).toBe(true);
          }),
          params,
        );
      });

      it('drops no option the caller set', () => {
        fc.assert(
          fc.property(inputArbitrary(contract), (values) => {
            fc.pre(
              !(
                contract.isAutoAspectReferenceRequired &&
                values.aspect_ratio === 'auto' &&
                !hasReference(contract, values)
              ),
            );
            const result = normalizeCrunInput(contract, values);
            if (!result.isValid) return;

            const references = hasReference(contract, values);
            for (const [name, value] of Object.entries(values)) {
              // The contract states these two exceptions: the aspect ratio is
              // ignored when a start frame is given, and an empty list is not
              // forwarded.
              if (
                name === 'aspect_ratio' &&
                references &&
                contract.videoRules?.omitAspectRatioWithReferences
              )
                continue;
              expect(
                result.input[name],
                `${name} in ${JSON.stringify(values)}`,
              ).toEqual(value);
            }
            for (const [name, value] of Object.entries(
              contract.serverOverrides,
            )) {
              expect(result.input[name], name).toEqual(value);
            }
          }),
          params,
        );
      });
    });

    it('would catch an option dropped on the way to the provider', () => {
      const outcome = fc.check(
        fc.property(inputArbitrary(contract), (values) => {
          const optional = Object.keys(values).filter(
            (name) => !contract.fields[name]?.isRequired,
          );
          fc.pre(optional.length > 0);
          const result = normalizeCrunInput(contract, values);
          if (!result.isValid) return true;
          const dropped = { ...result.input };
          delete dropped[optional[0] as string];

          const references = hasReference(contract, values);
          return Object.entries(values).every(
            ([name, value]) =>
              (name === 'aspect_ratio' &&
                references &&
                contract.videoRules?.omitAspectRatioWithReferences) ||
              JSON.stringify(dropped[name]) === JSON.stringify(value),
          );
        }),
        { seed: 11699 },
      );

      expect(outcome.failed).toBe(true);
    });
  },
);
