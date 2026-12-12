import type { ActionContractSchemas } from './action-contract.interface';
import {
  arraySchema,
  closedObjectSchema,
  enumSchema,
  JSON_DOCUMENT_SCHEMA,
  STRING_SCHEMA,
} from './schema-builders';

export const IMAGE_GRID_SPLIT_CONTRACT: ActionContractSchemas = {
  inputSchema: closedObjectSchema(
    {
      image: JSON_DOCUMENT_SCHEMA,
      brandId: STRING_SCHEMA,
      gridRows: { type: 'integer', minimum: 1, maximum: 10 },
      gridCols: { type: 'integer', minimum: 1, maximum: 10 },
      borderInset: { type: 'integer', minimum: 0, maximum: 50 },
      outputFormat: enumSchema(['png', 'jpg', 'webp']),
      quality: { type: 'integer', minimum: 1, maximum: 100 },
    },
    ['image'],
  ),
  outputSchema: closedObjectSchema(
    {
      images: arraySchema(STRING_SCHEMA),
      ...Object.fromEntries(
        Array.from({ length: 100 }, (_, index) => [
          `frame${index + 1}`,
          STRING_SCHEMA,
        ]),
      ),
    },
    ['images', 'frame1'],
  ),
};
