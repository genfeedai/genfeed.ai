import { createEntityAttributes } from '@genfeedai/helpers';

export const ingredientAttributes = createEntityAttributes([
  'imageEdit',
  'generationHarness',
  'isEnhancementFailed',
  'generationEntry',
  'agentWorkObject',
  'userId',
  'organizationId',
  'brandId',
  'folderId',
  'parentId',
  'metadataId',
  'promptId',
  'trainingId',
  'parent',
  'folder',
  'sources',
  'frame',
  'user',
  'organization',
  'brand',
  'metadata',
  'prompt',
  'script',
  'training',
  'references',
  'tags',
  'publications',
  'category',
  'status',
  'origin',
  'relationKind',
  'reviewStatus',
  'qualityStatus',
  'transformations',
  'order',
  'version',
  'scope',
  'isHighlighted',
  'isDefault',
  'isDeleted',
  'isFavorite',
  'storageExpiredAt',
  'viewCount',
  'recreateCount',
  'width',
  'height',
  'model',
  'text',
  'enhanceModel',
  'upscaleFactor',
  'faceEnhancement',
  'subjectDetection',
  'faceEnhancementStrength',
  'faceEnhancementCreativity',
  'speech',
  'outputFormat',
  'outputs',
  'style',
  'mood',
  'camera',
  'scene',
  'fontFamily',
  'blacklists',
  'pendingIngredientIds',
  'promptTemplate',
  'templateVersion',
  'totalVotes',
  'totalChildren',
  'hasVoted',
  'evaluation',
  'reviewState',
  'stack',
  'performance',
  'workflowExecutionId',
  'agentStrategyId',
  'cdnUrl',
  'thumbnailUrl',
  'mediaDelivery',
  's3Key',
  // Generation ledger. The Library list view reports what produced an asset and
  // why a failed one failed; without these the operator sees a red status chip
  // and no reason for it.
  'generationError',
  'generationStage',
  'generationProgress',
  'generationCompletedAt',
  // What the generation cost; only the superadmin generation ledger sets it.
  'generationCredits',
  'generationPrompt',
  'modelUsed',
  'fileSize',
  'mimeType',
  // Text alternative of an image; Instagram receives it as alt_text.
  'altText',
]);

/**
 * The media an anonymous visitor reads from a gallery or a media page. Only what
 * drawing it needs: never the prompt, model settings, other generation inputs or
 * the ids of the people who made it.
 */
export const publicMediaAttributes = [
  'category',
  'status',
  'createdAt',
  'updatedAt',
  'brandId',
  'label',
  'model',
  'width',
  'height',
  'duration',
  'cdnUrl',
  's3Key',
  'thumbnailUrl',
  'mediaDelivery',
  'altText',
  'isHighlighted',
  'viewCount',
  'recreateCount',
  'storageExpiredAt',
];

/** The parts of the metadata row a public media card or page shows. */
export const publicMediaMetadataAttributes = [
  'label',
  'width',
  'height',
  'duration',
  'model',
  'modelLabel',
  'extension',
  'size',
  'hasAudio',
];

/**
 * Request-only fields a Studio image or video generation sends. They are not
 * stored on the ingredient, so only generation request serializers carry them;
 * without them the JSON:API serializer silently drops the fields.
 */
export const generationRequestAttributes = createEntityAttributes([
  'harness',
  'knowledge',
  'requestedSkillSlugs',
]);
