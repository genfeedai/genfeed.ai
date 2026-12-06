/**
 * Write-DTO id fields (`Class.property`) that an ownership test proves: with an
 * id of another organization the write is refused and nothing is stored. Each
 * group names the spec that covers it.
 */
export interface CoveredForeignIdFieldGroup {
  /** Path of the spec, from `apps/server/api/src`. The spec must exist. */
  spec: string;
  fields: readonly string[];
}

export const COVERED_FOREIGN_ID_FIELD_GROUPS: readonly CoveredForeignIdFieldGroup[] =
  [
    {
      // Real database, PostsService.create and PostsService.patch with a record
      // of another organization.
      fields: [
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
      ],
      spec: 'collections/posts/services/post-write-id-ownership.postgres.spec.ts',
    },
    {
      // The thread of a local CLI turn: a thread the caller does not own runs
      // no tool and keeps no card.
      fields: ['ExecuteAgentToolContextDto.threadId'],
      spec: 'services/agent-orchestrator/agent-tools.controller.scope.spec.ts',
    },
  ];

export const COVERED_FOREIGN_ID_FIELDS: readonly string[] =
  COVERED_FOREIGN_ID_FIELD_GROUPS.flatMap((group) => group.fields);
