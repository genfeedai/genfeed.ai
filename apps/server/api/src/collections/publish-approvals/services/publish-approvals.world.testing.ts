import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  MemberRole,
  PostStatus,
  TargetExecutionState,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import type {
  MediaAssessmentReason,
  MediaReadinessDiagnostic,
} from '@genfeedai/contracts/api-types/contracts';
import type { IMediaPublishGate } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';

export const ORG = 'org-1';
export const MEMBER = 'user-1';
export const POST = 'post-1';
/** What the clock reads in these specs. */
export const NOW = new Date('2026-07-13T22:00:00.000Z');
/** When the post of these specs goes out. */
export const DUE = new Date('2026-07-14T10:00:00.000Z');

const RELATIONS = {
  member: {
    brands: { from: 'id', isMany: true, table: 'memberBrand', to: 'memberId' },
    organization: { from: 'organizationId', table: 'organization', to: 'id' },
    role: { from: 'roleId', table: 'role', to: 'id' },
  },
  post: {
    children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
    ingredientLinks: {
      from: 'id',
      isMany: true,
      table: 'postIngredient',
      to: 'postId',
    },
    publishApprovals: {
      from: 'id',
      isMany: true,
      table: 'publishApproval',
      to: 'postId',
    },
  },
  postIngredient: {
    ingredient: { from: 'ingredientId', table: 'ingredient', to: 'id' },
  },
} as const;

/**
 * One X post with one image, due tomorrow. The approvals and the version pins
 * are the real services on in-memory tables. What is known about the media is
 * a fake: `diagnostics` and `reasons`.
 */
export function createPublishApprovalsWorld() {
  const tables = createInMemoryTables({
    relations: RELATIONS,
    unique: {
      contentVersionPin: ['organizationId', 'idempotencyKey'],
      publishApproval: ['organizationId', 'postId', 'scopeDigest'],
    },
  });
  /** The approval lines written to the log, oldest first. */
  const events: Row[] = [];
  /** The media each check was asked about. */
  const mediaChecks: Row[] = [];
  const world = {
    diagnostics: [] as MediaReadinessDiagnostic[],
    /** Whether a query outside the open transaction finds no connection. */
    isPoolFull: false,
    /** Runs before each query, as `publishApproval.create`. */
    onQuery: (_statement: string, _args: Row): void => {},
    reasons: [] as MediaAssessmentReason[],
  };
  const prisma = createInMemoryPrisma(tables, {
    onQuery: (statement, args, isInTransaction) => {
      if (world.isPoolFull && !isInTransaction)
        throw new Error('Timed out waiting for a database connection');
      world.onQuery(statement, args);
    },
  }) as PrismaService;
  const logger = createMockLogger({
    log: (name: string, fields: Row) => {
      if (name === 'conversation_shell_approval') events.push(fields);
    },
  });
  const gate: IMediaPublishGate = {
    assessPublishMedia: async () => ({
      isBlocking: world.reasons.length > 0,
      isPerceptionPending: false,
      reasons: world.reasons,
      warnings: [],
    }),
    evaluatePublishReadiness: async (request) => {
      mediaChecks.push({ ...request });
      return {
        checkedAt: NOW.toISOString(),
        diagnostics: world.diagnostics,
        isBlocked: world.diagnostics.some(
          ({ severity }) => severity === 'error',
        ),
      };
    },
  };

  tables.insert('organization', { id: ORG, userId: 'owner-1' });
  tables.insert('role', { id: 'role-1', key: MemberRole.CREATOR });
  tables.insert('member', {
    id: 'member-1',
    isActive: true,
    organizationId: ORG,
    roleId: 'role-1',
    userId: MEMBER,
  });
  // The brands this member may publish to on Genfeed Cloud.
  tables.insert('memberBrand', {
    id: 'brand-1',
    memberId: 'member-1',
    organizationId: ORG,
  });
  tables.insert('brand', { id: 'brand-1', organizationId: ORG });
  tables.insert('credential', {
    brandId: 'brand-1',
    id: 'credential-1',
    isConnected: true,
    organizationId: ORG,
    platform: toPrismaCredentialPlatform(CredentialPlatform.TWITTER),
  });
  tables.insert('ingredient', { id: 'image-1', organizationId: ORG });
  tables.insert('postIngredient', {
    ingredientId: 'image-1',
    organizationId: ORG,
    position: 0,
    postId: POST,
  });
  const post = tables.insert('post', {
    agentContextVersion: 4,
    brandId: 'brand-1',
    credentialId: 'credential-1',
    description: 'Launch note',
    id: POST,
    organizationId: ORG,
    platform: CredentialPlatform.TWITTER,
    scheduledDate: DUE,
    status: PostStatus.SCHEDULED,
    targetExecutionState: TargetExecutionState.SCHEDULED,
    timezone: 'UTC',
  });

  return {
    events,
    mediaChecks,
    post,
    prisma,
    /** The rows of a table, oldest first. */
    rows: (table: string): readonly Row[] => tables.table(table),
    seed: tables.insert,
    service: new PublishApprovalsService(
      prisma,
      new AgentArtifactReferenceService(prisma, createMockLogger()),
      logger,
      gate,
    ),
    world,
  };
}

export type PublishApprovalsWorld = ReturnType<
  typeof createPublishApprovalsWorld
>;
