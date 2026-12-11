import { concreteResolutionChoices } from '@api/services/integrations/provider-schema/provider-model-capabilities.util';
import type { ReplicateModelSchema } from '@api/services/prompt-builder/interfaces/replicate-schema.interface';

/**
 * The resolution a generic image request sends. With no reviewed schema the
 * caller's value passes through. A schema that lists sizes gets the caller's
 * value when it names a real size (any case), otherwise the schema default or
 * the first concrete size, so the quote and the dispatch bill the same tier.
 */
export function resolveGenericResolution(
  schema: ReplicateModelSchema | null,
  requested: string | undefined,
): string | undefined {
  if (!schema) return requested || undefined;
  const property = schema.properties.resolution;
  if (!property) return undefined;
  const choices = property.enum;
  if (!Array.isArray(choices) || choices.length === 0)
    return requested || undefined;
  const sizes = concreteResolutionChoices(
    choices.filter((choice): choice is string => typeof choice === 'string'),
    typeof property.default === 'string' ? property.default : undefined,
  );
  const match = requested
    ? sizes.resolutions.find(
        (size) => size.toLowerCase() === requested.toLowerCase(),
      )
    : undefined;
  return match ?? sizes.defaultResolution ?? (requested || undefined);
}
