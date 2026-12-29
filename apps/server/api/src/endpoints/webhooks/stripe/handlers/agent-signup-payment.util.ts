import {
  PAID_AGENT_SIGNUP_KEY_TTL_MS,
  PAID_AGENT_SIGNUP_SCOPES,
  PAID_AGENT_SIGNUP_TTL_MS,
} from '@api/agent-auth/agent-signup.constants';
import type { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { AGENT_SIGNUP_OFFER } from '@genfeedai/pricing';
import { traced } from '@libs/tracing/traced';

type AgentSignupPaymentDeps = {
  apiKeys: Pick<ApiKeysService, 'invalidateVerificationCache'>;
  prisma: PrismaService;
};

type AgentSignupCheckoutSession = {
  customer_details?: { email?: string | null } | null;
  id: string;
  metadata?: Record<string, string> | null;
  payment_status?: string | null;
};

/**
 * Records the payment of a workspace an agent registered (#6760): the
 * workspace waits for its person instead of expiring with the unpaid ones,
 * and the agent's key keeps working and can now generate images and videos. The
 * email typed at checkout is kept as the one address that may claim it. A
 * repeated delivery changes nothing.
 */
export const recordAgentSignupPayment = traced(
  'recordAgentSignupPayment',
  async (
    session: AgentSignupCheckoutSession,
    organizationId: string,
    { apiKeys, prisma }: AgentSignupPaymentDeps,
  ): Promise<void> => {
    if (
      session.metadata?.offer !== AGENT_SIGNUP_OFFER ||
      session.payment_status !== 'paid'
    ) {
      return;
    }

    const now = Date.now();
    const keyIds = await prisma.$transaction(async (tx) => {
      const signup = await tx.agentSignup.findFirst({
        select: { id: true },
        where: { organizationId, paidAt: null },
      });
      if (!signup) return [];

      // sql-risk-audit: ignore bulk-write-tenant-review -- one signup by id and organization, conditional on not being paid yet
      const { count } = await tx.agentSignup.updateMany({
        data: {
          checkoutSessionId: session.id,
          expiresAt: new Date(now + PAID_AGENT_SIGNUP_TTL_MS),
          paidAt: new Date(now),
          payerEmail:
            session.customer_details?.email?.trim().toLowerCase() || null,
        },
        where: { id: signup.id, organizationId, paidAt: null },
      });
      if (count === 0) return [];

      const keys = await tx.apiKey.updateManyAndReturn({
        data: {
          description:
            'Drafts, images and videos, until a person claims this workspace',
          expiresAt: new Date(now + PAID_AGENT_SIGNUP_KEY_TTL_MS),
          scopes: [...PAID_AGENT_SIGNUP_SCOPES],
        },
        select: { id: true },
        where: {
          isRevoked: false,
          metadata: { equals: signup.id, path: ['agentSignupId'] },
          organizationId,
        },
      });
      return keys.map(({ id }) => id);
    });

    await Promise.all(
      keyIds.map((id) => apiKeys.invalidateVerificationCache(id)),
    );
  },
);
