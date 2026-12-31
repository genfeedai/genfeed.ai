import { isPlainObject } from '../data/json-api/relationship.helper';

const SEPARATOR_WITH_NEXT_CHAR_PATTERN = /[-_\s]+(.)?/g;
const LEADING_UPPERCASE_PATTERN = /^[A-Z]/;

export interface JsonApiResource {
  id?: string;
  type: string;
  attributes?: Record<string, unknown>;
  relationships?: Record<string, JsonApiRelationship>;
}

interface JsonApiResourceIdentifier {
  id: string;
  type: string;
}

type JsonApiRelationship =
  | { data: JsonApiResourceIdentifier | null }
  | { data: JsonApiResourceIdentifier[] | null };

export interface JsonApiDocument {
  data?: JsonApiResource | JsonApiResource[];
  included?: JsonApiResource[];
}

type JsonApiDocumentWithData = JsonApiDocument & {
  data: JsonApiResource | JsonApiResource[];
};

interface RelationshipDeserializerOptions {
  valueForRelationship: (
    relationship: JsonApiResourceIdentifier,
    included?: Record<string, unknown> | null,
  ) => unknown;
}

type AttributeCaseOption =
  | 'dash-case'
  | 'lisp-case'
  | 'spinal-case'
  | 'kebab-case'
  | 'underscore_case'
  | 'snake_case'
  | 'camelCase'
  | 'CamelCase';

interface JsonApiDeserializerOptions {
  keyForAttribute?: AttributeCaseOption | ((attribute: string) => string);
  nullIfMissing?: boolean;
  relationships?: Record<string, RelationshipDeserializerOptions>;
}

interface JsonApiDeserializerRuntimeOptions
  extends Required<
    Pick<JsonApiDeserializerOptions, 'keyForAttribute' | 'nullIfMissing'>
  > {
  [relationshipType: string]:
    | RelationshipDeserializerOptions
    | JsonApiDeserializerOptions['keyForAttribute']
    | JsonApiDeserializerOptions['nullIfMissing'];
}

interface JsonApiDeserializerRuntime {
  deserialize<TOutput = unknown>(document: JsonApiDocument): TOutput;
  collection<TOutput = unknown>(document: JsonApiDocument): TOutput[];
  resource<TOutput = unknown>(document: JsonApiDocument): TOutput;
}

// ── Native camelCase conversion (replaces inflected dependency) ──

function toCamelCase(str: string): string {
  return str
    .replace(SEPARATOR_WITH_NEXT_CHAR_PATTERN, (_, c) =>
      c ? c.toUpperCase() : '',
    )
    .replace(LEADING_UPPERCASE_PATTERN, (c) => c.toLowerCase());
}

function convertKey(
  key: string,
  keyForAttribute: JsonApiDeserializerOptions['keyForAttribute'],
): string {
  if (typeof keyForAttribute === 'function') {
    return keyForAttribute(key);
  }
  // Default and most common case
  return toCamelCase(key);
}

// ── Opaque dictionaries ──

const NO_OPAQUE_ATTRIBUTE_KEYS: ReadonlySet<string> = new Set();

/**
 * Attributes whose inner keys are data, not field names: a model's
 * `inputControls` (provider schema keys), a platform setting's `flags` (keys
 * such as `seasonal_christmas`), a workflow's `nodes` (step settings such as
 * `generate_audio`) and a run's `inputValues` (names people give their inputs).
 * They are cloned as received; camelCasing them would rename
 * `seasonal_christmas` to `seasonalChristmas`, which no flag lookup finds, and
 * the editor would save `generateAudio`, which the video step refuses.
 */
const OPAQUE_ATTRIBUTE_KEYS_BY_TYPE: Readonly<
  Record<string, ReadonlySet<string>>
> = {
  model: new Set(['inputControls']),
  platformsetting: new Set(['flags']),
  workflow: new Set(['nodes']),
  workflowexecution: new Set(['inputValues']),
};

function opaqueAttributeKeysOf(type: unknown): ReadonlySet<string> {
  if (typeof type !== 'string') return NO_OPAQUE_ATTRIBUTE_KEYS;
  return (
    OPAQUE_ATTRIBUTE_KEYS_BY_TYPE[type.replace(/[^a-z]/gi, '').toLowerCase()] ??
    NO_OPAQUE_ATTRIBUTE_KEYS
  );
}

// ── Native Deserializer (replaces ts-jsonapi + lodash) ──

class NativeDeserializer {
  constructor(
    _jsonapi: JsonApiDocument,
    private opts: JsonApiDeserializerRuntimeOptions,
  ) {}

  deserialize<TOutput = unknown>(document: JsonApiDocument): TOutput {
    if (Array.isArray(document.data)) {
      return this.collection(document) as TOutput;
    }
    return this.resource(document) as TOutput;
  }

  collection<TOutput = unknown>(document: JsonApiDocument): TOutput[] {
    const included = this.indexIncluded(document);
    return (document.data as JsonApiResource[]).map(
      (d) => this.processResource(included, d) as TOutput,
    );
  }

  resource<TOutput = unknown>(document: JsonApiDocument): TOutput {
    return this.processResource(
      this.indexIncluded(document),
      document.data as JsonApiResource,
    ) as TOutput;
  }

  private indexIncluded(
    document: JsonApiDocument,
  ): Map<string, JsonApiResource> {
    const included = new Map<string, JsonApiResource>();
    for (const resource of document.included ?? []) {
      const key = JSON.stringify([resource.type, resource.id]);
      // Preserve Array.find's first-match behavior for duplicate identifiers.
      if (!included.has(key)) {
        included.set(key, resource);
      }
    }
    return included;
  }

  private processResource(
    included: ReadonlyMap<string, JsonApiResource>,
    data: JsonApiResource,
  ): Record<string, unknown> {
    const utils = new DeserializerUtils(included, data, this.opts);
    return utils.perform();
  }
}

class DeserializerUtils {
  private alreadyIncluded = new Set<string>();

  constructor(
    private included: ReadonlyMap<string, JsonApiResource>,
    private data: JsonApiResource,
    private opts: JsonApiDeserializerRuntimeOptions,
  ) {}

  perform(): Record<string, unknown> {
    return {
      ...this.extractAttributes(this.data),
      ...this.extractRelationships(this.data),
    };
  }

  private extractAttributes(from: JsonApiResource): Record<string, unknown> {
    const dest = this.convertKeys(
      from.attributes || {},
      opaqueAttributeKeysOf(from.type),
    );
    if ('id' in from) {
      dest.id = from.id;
    }
    return dest;
  }

  private cloneOpaqueValue(value: unknown): unknown {
    if (Array.isArray(value))
      return value.map((item) => this.cloneOpaqueValue(item));
    if (isPlainObject(value))
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          this.cloneOpaqueValue(item),
        ]),
      );
    return value;
  }

  private convertKeys(
    obj: Record<string, unknown>,
    opaqueAttributeKeys: ReadonlySet<string> = NO_OPAQUE_ATTRIBUTE_KEYS,
  ): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      const newKey = convertKey(key, this.opts.keyForAttribute);
      if (opaqueAttributeKeys.has(newKey)) {
        result[newKey] = this.cloneOpaqueValue(value);
      } else if (Array.isArray(value)) {
        result[newKey] = value.map((item) =>
          isPlainObject(item)
            ? this.convertKeys(item as Record<string, unknown>)
            : item,
        );
      } else if (isPlainObject(value)) {
        result[newKey] = this.convertKeys(value as Record<string, unknown>);
      } else {
        result[newKey] = value;
      }
    }
    return result;
  }

  private extractRelationships(from: JsonApiResource): Record<string, unknown> {
    if (!from.relationships) {
      return {};
    }

    const dest: Record<string, unknown> = {};
    const { keyForAttribute } = this.opts;

    for (const key of Object.keys(from.relationships)) {
      const relationship = from.relationships[key] as {
        data: JsonApiResourceIdentifier | JsonApiResourceIdentifier[] | null;
      };

      if (relationship.data === null) {
        dest[convertKey(key, keyForAttribute)] = null;
      } else if (Array.isArray(relationship.data)) {
        dest[convertKey(key, keyForAttribute)] = relationship.data.map((rd) =>
          this.extractIncludes(rd, key, from),
        );
      } else {
        const includes = this.extractIncludes(relationship.data, key, from);
        if (includes) {
          dest[convertKey(key, keyForAttribute)] = includes;
        }
      }
    }

    return dest;
  }

  private extractIncludes(
    relationshipData: JsonApiResourceIdentifier,
    relationshipName: string,
    from: JsonApiResource,
  ): unknown {
    const included = this.findIncluded(
      relationshipData,
      relationshipName,
      from,
    );
    return this.getValueForRelationship(relationshipData, included);
  }

  private getValueForRelationship(
    relationshipData: JsonApiResourceIdentifier,
    included: Record<string, unknown> | null,
  ): unknown {
    const relOpts = this.opts[relationshipData.type] as
      | RelationshipDeserializerOptions
      | undefined;
    if (
      relOpts &&
      typeof relOpts === 'object' &&
      'valueForRelationship' in relOpts
    ) {
      return relOpts.valueForRelationship(relationshipData, included);
    }
    return included;
  }

  private findIncluded(
    relationshipData: JsonApiResourceIdentifier,
    relationshipName: string,
    from: JsonApiResource,
  ): Record<string, unknown> | null {
    if (!relationshipData) {
      return null;
    }

    const edge = JSON.stringify([
      from.type,
      from.id,
      relationshipName,
      relationshipData.type,
      relationshipData.id,
    ]);
    if (this.alreadyIncluded.has(edge)) {
      return null;
    }
    this.alreadyIncluded.add(edge);

    const included = this.included.get(
      JSON.stringify([relationshipData.type, relationshipData.id]),
    );

    if (included) {
      return {
        ...this.extractAttributes(included),
        ...this.extractRelationships(included),
      };
    }

    return null;
  }
}

// ── Public API (unchanged interface) ──

function buildRuntimeOptions(
  document?: JsonApiDocument,
  customOptions?: JsonApiDeserializerOptions,
): JsonApiDeserializerRuntimeOptions {
  const options: JsonApiDeserializerRuntimeOptions = {
    keyForAttribute: customOptions?.keyForAttribute ?? 'camelCase',
    nullIfMissing: customOptions?.nullIfMissing ?? true,
  };

  const relationshipOptions = {
    ...inferRelationshipOptions(document),
    ...(customOptions?.relationships ?? {}),
  };

  for (const [relationshipType, config] of Object.entries(
    relationshipOptions,
  )) {
    options[relationshipType] = config;
  }

  return options;
}

function inferRelationshipOptions(
  document?: JsonApiDocument,
): Record<string, RelationshipDeserializerOptions> {
  if (!hasPrimaryData(document) || hasIncludedResources(document)) {
    return {};
  }

  const inferred: Record<string, RelationshipDeserializerOptions> = {};

  for (const resource of normalizeResources(document.data)) {
    const relationships = resource.relationships;
    if (!relationships) {
      continue;
    }

    for (const relationshipKey of Object.keys(relationships)) {
      const relationship = relationships[relationshipKey] as {
        data: JsonApiResourceIdentifier | JsonApiResourceIdentifier[] | null;
      };
      const relationshipData = relationship?.data;

      let relationType: string | undefined;
      if (Array.isArray(relationshipData) && relationshipData.length > 0) {
        relationType = relationshipData[0].type;
      } else if (relationshipData && !Array.isArray(relationshipData)) {
        relationType = relationshipData.type;
      }

      const optionKey = relationType || relationshipKey;

      if (inferred[optionKey]) {
        continue;
      }

      inferred[optionKey] = {
        valueForRelationship: (rel) => {
          if (!rel || typeof rel.id !== 'string') {
            return null;
          }

          return { id: rel.id };
        },
      };
    }
  }

  return inferred;
}

function hasIncludedResources(document: JsonApiDocument): boolean {
  return Array.isArray(document.included) && document.included.length > 0;
}

function hasPrimaryData(
  document?: JsonApiDocument,
): document is JsonApiDocumentWithData {
  if (!document) {
    return false;
  }
  if (Array.isArray(document.data)) {
    return true;
  }
  return typeof document.data === 'object' && document.data !== null;
}

function normalizeResources(
  data: JsonApiResource | JsonApiResource[],
): JsonApiResource[] {
  return Array.isArray(data) ? data : [data];
}

export function getDeserializer<TOutput = unknown>(
  document?: JsonApiDocument,
  customOptions?: JsonApiDeserializerOptions,
): JsonApiDeserializerRuntime | TOutput {
  const options = buildRuntimeOptions(document, customOptions);
  const deserializer = new NativeDeserializer(
    document || { data: [] },
    options,
  ) as unknown as JsonApiDeserializerRuntime;

  if (!document || !hasPrimaryData(document)) {
    return deserializer;
  }

  return deserializer.deserialize<TOutput>(document as JsonApiDocumentWithData);
}

export function isDeserializerRuntime(
  value: unknown,
): value is JsonApiDeserializerRuntime {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as JsonApiDeserializerRuntime).deserialize === 'function'
  );
}
