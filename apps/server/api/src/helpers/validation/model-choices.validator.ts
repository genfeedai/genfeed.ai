import { isModelChoices } from '@genfeedai/contracts/constants';
import { ValidateBy, type ValidationOptions } from 'class-validator';

/** OpenAPI shape of a map from content type to what was picked for it. */
export const MODEL_CHOICES_API_SCHEMA = {
  additionalProperties: {
    properties: {
      choiceId: { type: 'string' },
      modelKey: { type: 'string' },
    },
    type: 'object',
  },
  type: 'object',
} as const;

export function IsModelChoices(options?: ValidationOptions): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isModelChoices',
      constraints: [],
      validator: {
        defaultMessage: () =>
          'modelChoices must map known types to either a choice or one model',
        validate: (value: unknown) => isModelChoices(value),
      },
    },
    options,
  );
}
