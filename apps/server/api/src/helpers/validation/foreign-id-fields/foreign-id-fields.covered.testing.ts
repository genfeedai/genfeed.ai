/**
 * Write-DTO id fields (`Class.property`) that an ownership test proves: with an
 * id of another organization the write is refused and nothing is stored. Each
 * group names the spec that covers it.
 */
export const COVERED_FOREIGN_ID_FIELDS: readonly string[] = [
  // posts/services/post-write-id-ownership.postgres.spec.ts (real database,
  // PostsService.create and PostsService.patch with a record of another org)
  'CreatePostDto.brandId',
  'CreatePostDto.campaignId',
  'CreatePostDto.contentRunId',
  'CreatePostDto.credentialId',
  'CreatePostDto.ingredients',
  'CreatePostDto.parentId',
  'CreatePostDto.personaId',
  'CreatePostDto.tags',
  'UpdatePostDto.brandId',
  'UpdatePostDto.campaignId',
  'UpdatePostDto.contentRunId',
  'UpdatePostDto.credentialId',
  'UpdatePostDto.ingredients',
  'UpdatePostDto.parentId',
  'UpdatePostDto.personaId',
  'UpdatePostDto.tags',
];
