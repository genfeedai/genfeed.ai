import { createHash } from 'node:crypto';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import type { MembersService } from '@api/collections/members/services/members.service';
import { WorkflowExecutionController } from '@api/collections/workflows/controllers/workflow-execution.controller';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { keyWithScopes } from '@api/helpers/guards/api-key/api-key-route-scope.fixture';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import {
  ActionOrigin,
  MCP_ACTION_ORIGIN_PROOF_HEADER,
  MCP_CONFIRMATION_PROOF_HEADER,
  MCP_WORKFLOW_REVIEW_PROOF_HEADER,
  MemberRole,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

const SERVICE_KEY = 'internal-service-key';
/** The role check itself refused, on the role the key is capped to. */
const REFUSED_AS_USER = {
  response: { detail: expect.stringContaining('Your role: user') },
  status: 403,
};
const { submitApproval, execute } = WorkflowExecutionController.prototype;

function digest(suffix: string): string {
  return createHash('sha256')
    .update(`${SERVICE_KEY}${suffix}`)
    .digest('base64url');
}

/** Spelled out, as the MCP server spells it, so neither side can drift alone. */
function reviewProof(run: string, node: string, isApproved: boolean): string {
  return digest(`:workflow-review:["${run}","${node}",${isApproved}]`);
}

interface AnswerInput {
  body?: Record<string, unknown>;
  handler?: (...args: never[]) => unknown;
  headers?: Record<string, string>;
  memberRole?: MemberRole;
  serviceKey?: string;
}

/** Runs the real key guard, then the real role guard, as the route does. */
async function answer({
  body = { approved: true, nodeId: 'review' },
  handler = submitApproval,
  headers = {},
  memberRole = MemberRole.OWNER,
  serviceKey = SERVICE_KEY,
}: AnswerInput): Promise<boolean> {
  const apiKey: ApiKeyDocument = keyWithScopes(['videos:create']);
  const apiKeysService = Object.assign(
    Object.create(ApiKeysService.prototype) as ApiKeysService,
    {
      canSwitchOrganizations: () => false,
      checkRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
      configService: { get: () => serviceKey },
      findByKey: async () => apiKey,
      isActiveMember: async () => true,
      isIpAllowed: () => true,
      isMcpOAuthSession: () => false,
      readMcpAccessMode: () => 'standard',
      resolveActionOrigin: () => ActionOrigin.API,
      resolveAnyBrandId: async () => 'brand-1',
      resolveEffectiveOrganizationId: async () => testId('org'),
      resolveValidDefaultBrandId: async () => undefined,
      updateLastUsed: async () => undefined,
    },
  );
  const request = {
    body,
    connection: {},
    headers: { authorization: 'Bearer gf_test_key', ...headers },
    ip: '203.0.113.7',
    method: 'POST',
    params: { executionId: 'run-1', workflowId: 'workflow-1' },
  };
  const context = {
    getClass: () => WorkflowExecutionController,
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ setHeader: () => undefined }),
    }),
  } as unknown as ExecutionContext;
  const members = {
    findOne: async () => ({ id: 'member-1', role: { key: memberRole } }),
  } as unknown as MembersService;

  await new ApiKeyAuthGuard(apiKeysService, new Reflector()).canActivate(
    context,
  );
  return new RolesGuard(new Reflector(), members).canActivate(context);
}

const proven = (proof = reviewProof('run-1', 'review', true)) => ({
  [MCP_WORKFLOW_REVIEW_PROOF_HEADER]: proof,
});

describe('answering a workflow review with an API key', () => {
  it.each([MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR])(
    'accepts the proven answer of an %s',
    async (memberRole) => {
      await expect(answer({ headers: proven(), memberRole })).resolves.toBe(
        true,
      );
    },
  );

  it('accepts a proven rejection', async () => {
    await expect(
      answer({
        body: { approved: false, nodeId: 'review' },
        headers: proven(reviewProof('run-1', 'review', false)),
      }),
    ).resolves.toBe(true);
  });

  it('still refuses a member whose own role may not answer', async () => {
    await expect(
      answer({ headers: proven(), memberRole: MemberRole.USER }),
    ).rejects.toMatchObject(REFUSED_AS_USER);
  });

  it.each([
    ['no proof', {}],
    ['a forged proof', proven('made-up')],
    ['a proof for another run', proven(reviewProof('run-2', 'review', true))],
    ['a proof for another step', proven(reviewProof('run-1', 'next', true))],
    ['a proof of a rejection', proven(reviewProof('run-1', 'review', false))],
    [
      'only the proofs every MCP call or confirmed call carries',
      {
        [MCP_ACTION_ORIGIN_PROOF_HEADER]: digest(''),
        [MCP_CONFIRMATION_PROOF_HEADER]: digest(':confirmed-in-conversation'),
      },
    ],
  ])('refuses an owner key with %s', async (_label, headers) => {
    await expect(answer({ headers })).rejects.toMatchObject(REFUSED_AS_USER);
  });

  it('refuses every proof when no service key is configured', async () => {
    const unkeyed = createHash('sha256')
      .update(':workflow-review:["run-1","review",true]')
      .digest('base64url');
    await expect(
      answer({ headers: proven(unkeyed), serviceKey: '' }),
    ).rejects.toMatchObject(REFUSED_AS_USER);
  });

  it('does not lift the cap on another route', async () => {
    await expect(
      answer({ handler: execute, headers: proven() }),
    ).rejects.toMatchObject(REFUSED_AS_USER);
  });
});
