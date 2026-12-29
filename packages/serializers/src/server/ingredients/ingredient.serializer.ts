import { buildSerializer, buildSingleSerializer } from '@serializers/builders';
import {
  ingredientBulkDeleteSerializerConfig,
  ingredientMergeSerializerConfig,
  ingredientSerializerConfig,
  ingredientUploadSerializerConfig,
  publicIngredientSerializerConfig,
  publicMusicSerializerConfig,
  publicVideoSerializerConfig,
} from '@serializers/configs';

export const { IngredientSerializer } = buildSerializer(
  'server',
  ingredientSerializerConfig,
);

export const { IngredientBulkDeleteSerializer } = buildSerializer(
  'server',
  ingredientBulkDeleteSerializerConfig,
);

export const { IngredientMergeSerializer } = buildSerializer(
  'server',
  ingredientMergeSerializerConfig,
);

export const { IngredientUploadSerializer } = buildSerializer(
  'server',
  ingredientUploadSerializerConfig,
);

export const PublicIngredientSerializer = buildSingleSerializer(
  'server',
  publicIngredientSerializerConfig,
);

export const PublicVideoSerializer = buildSingleSerializer(
  'server',
  publicVideoSerializerConfig,
);

export const PublicMusicSerializer = buildSingleSerializer(
  'server',
  publicMusicSerializerConfig,
);
