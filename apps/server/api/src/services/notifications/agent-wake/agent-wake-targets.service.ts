import { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import type { SaveAgentWakeTargetDto } from '@api/services/notifications/agent-wake/dto/save-agent-wake-target.dto';
import {
  assertSafeWebhookEndpoint,
  WebhookEndpointValidationError,
} from '@api/services/webhook-client/webhook-endpoint.validator';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

/** The link and key stay out of every read the app makes. */
const PUBLIC_FIELDS = {
  createdAt: true,
  host: true,
  id: true,
  lastDeliveredAt: true,
  lastError: true,
  updatedAt: true,
} as const satisfies Prisma.AgentWakeTargetSelect;

type PublicAgentWakeTarget = Prisma.AgentWakeTargetGetPayload<{
  select: typeof PUBLIC_FIELDS;
}>;

/** Where each member's own agent is woken. A member manages only their own. */
@Traced()
@Injectable()
export class AgentWakeTargetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CredentialCryptoService,
  ) {}

  async find(
    organizationId: string,
    userId: string,
  ): Promise<PublicAgentWakeTarget | null> {
    return this.prisma.agentWakeTarget.findFirst({
      select: PUBLIC_FIELDS,
      where: scopedWhere(organizationId, { userId }),
    });
  }

  async save(
    organizationId: string,
    userId: string,
    dto: SaveAgentWakeTargetDto,
  ): Promise<PublicAgentWakeTarget> {
    const url = dto.url.trim();
    // Stored as it is, a sealed value would be opened and sent out later.
    if (this.crypto.isEncrypted(dto.key)) {
      throw new BadRequestException('This key cannot be used.');
    }
    const { hostname } = await assertSafeWebhookEndpoint(url).catch(
      (error: unknown) => {
        throw new BadRequestException(
          error instanceof WebhookEndpointValidationError
            ? error.message
            : 'This link could not be reached. Check it and try again.',
        );
      },
    );
    const data = {
      host: hostname,
      isDeleted: false,
      keyEncrypted: this.crypto.encrypt(dto.key),
      lastDeliveredAt: null,
      lastError: null,
      urlEncrypted: this.crypto.encrypt(url),
    };
    // A disconnected agent's row is brought back, so a member keeps one row.
    await this.prisma.agentWakeTarget.updateMany({
      data,
      where: { isDeleted: true, organizationId, userId },
    });
    return this.prisma.agentWakeTarget.upsert({
      create: { ...data, organizationId, userId },
      select: PUBLIC_FIELDS,
      update: data,
      where: scopedWhere(organizationId, {
        organizationId_userId: { organizationId, userId },
      }),
    });
  }

  /** Disconnects the agent and erases its link and key. */
  async remove(organizationId: string, userId: string): Promise<void> {
    await this.prisma.agentWakeTarget.updateMany({
      data: { isDeleted: true, keyEncrypted: '', urlEncrypted: '' },
      where: scopedWhere(organizationId, { userId }),
    });
  }

  async readSecret(
    organizationId: string,
    userId: string,
  ): Promise<{ key: string; url: string } | null> {
    const row = await this.prisma.agentWakeTarget.findFirst({
      select: { keyEncrypted: true, urlEncrypted: true },
      where: scopedWhere(organizationId, { userId }),
    });
    return row
      ? {
          key: this.crypto.decrypt(row.keyEncrypted),
          url: this.crypto.decrypt(row.urlEncrypted),
        }
      : null;
  }

  async recordOutcome(
    organizationId: string,
    userId: string,
    error: string | null,
  ): Promise<void> {
    await this.prisma.agentWakeTarget.updateMany({
      data: error
        ? { lastError: error }
        : { lastDeliveredAt: new Date(), lastError: null },
      where: scopedWhere(organizationId, { userId }),
    });
  }
}
