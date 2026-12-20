import { isModelChoices } from '@genfeedai/contracts/constants';
import { ValidateBy, type ValidationOptions } from 'class-validator';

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
