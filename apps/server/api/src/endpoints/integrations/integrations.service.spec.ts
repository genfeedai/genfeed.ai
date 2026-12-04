import type { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import type { CreateIntegrationDto } from '@api/endpoints/integrations/dto/create-integration.dto';
import { IntegrationsService } from '@api/endpoints/integrations/integrations.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { IntegrationPlatform, MemberRole } from '@genfeedai/contracts';
import { ForbiddenException } from '@nestjs/common';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import { describe, expect, it } from 'vitest';

function createFixture(
  tenantBrands: Array<{ id: string; organizationId: string }>,
) {
  const createdIntegrations: Array<Record<string, unknown>> = [];
  const emittedEvents: Array<{ event: string; payload: unknown }> = [];

  const prisma = {
    brand: {
      findMany: async ({
        where,
      }: {
        where: {
          id: { in: string[] };
          isDeleted: boolean;
          organizationId: string;
        };
      }) =>
        tenantBrands
          .filter(
            (brand) =>
              brand.organizationId === where.organizationId &&
              where.id.in.includes(brand.id),
          )
          .map((brand) => ({ id: brand.id })),
    },
    member: {
      findFirst: async ({
        where,
      }: {
        where: { organizationId: string; userId: string };
      }) =>
        where.organizationId === 'org-1' && where.userId === 'user-owner'
          ? { id: 'member-1', role: { key: MemberRole.OWNER } }
          : null,
    },
    orgIntegration: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const record = {
          createdAt: new Date('2026-12-04T00:00:00Z'),
          id: 'integration-1',
          isDeleted: false,
          status: 'ACTIVE',
          updatedAt: new Date('2026-12-04T00:00:00Z'),
          ...data,
        };
        createdIntegrations.push(record);
        return record;
      },
      findFirst: async () => null,
    },
  };

  const eventEmitter = {
    emit: (event: string, payload: unknown) => {
      emittedEvents.push({ event, payload });
      return true;
    },
  };

  const cryptoService = {
    encrypt: (token: string) => `enc:${token}`,
  };

  const service = new IntegrationsService(
    prisma as unknown as PrismaService,
    eventEmitter as unknown as EventEmitter2,
    cryptoService as unknown as CredentialCryptoService,
  );

  return { createdIntegrations, emittedEvents, service };
}

describe('IntegrationsService agent report brand bindings', () => {
  it('accepts multiple report bindings across tenant-owned brands including repeated brand IDs', async () => {
    const { createdIntegrations, service } = createFixture([
      { id: 'brand-1', organizationId: 'org-1' },
      { id: 'brand-2', organizationId: 'org-1' },
    ]);

    const dto: CreateIntegrationDto = {
      botToken: 'bot-secret-token',
      config: {
        agentReportBindings: [
          {
            brandId: 'brand-1',
            channelId: 'chan-1',
            enabled: true,
            remoteUserId: 'U001',
            userId: 'user-owner',
          },
          {
            brandId: 'brand-2',
            channelId: 'chan-2',
            enabled: true,
            remoteUserId: 'U001',
            userId: 'user-owner',
          },
          {
            brandId: 'brand-1',
            channelId: 'chan-3',
            enabled: true,
            remoteUserId: 'U001',
            userId: 'user-owner',
          },
        ],
      },
      platform: IntegrationPlatform.SLACK,
    };

    const created = await service.create('org-1', dto, 'user-owner');

    expect(created).toMatchObject({
      id: 'integration-1',
      organizationId: 'org-1',
    });
    expect(createdIntegrations).toHaveLength(1);
  });

  it('rejects report bindings when any referenced brand belongs to another organization or does not exist', async () => {
    const { createdIntegrations, service } = createFixture([
      { id: 'brand-1', organizationId: 'org-1' },
      { id: 'brand-foreign', organizationId: 'org-2' },
    ]);

    const dto: CreateIntegrationDto = {
      botToken: 'bot-secret-token',
      config: {
        agentReportBindings: [
          {
            brandId: 'brand-1',
            channelId: 'chan-1',
            enabled: true,
            remoteUserId: 'U001',
            userId: 'user-owner',
          },
          {
            brandId: 'brand-foreign',
            channelId: 'chan-2',
            enabled: true,
            remoteUserId: 'U001',
            userId: 'user-owner',
          },
        ],
      },
      platform: IntegrationPlatform.SLACK,
    };

    await expect(service.create('org-1', dto, 'user-owner')).rejects.toThrow(
      new ForbiddenException('Agent report brand is unavailable'),
    );
    expect(createdIntegrations).toEqual([]);
  });
});
