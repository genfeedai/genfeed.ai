import { CredentialCryptoService } from '@api/collections/credentials/services/credential-crypto.service';
import { TenantContextInterceptor } from '@api/helpers/interceptors/tenant-context/tenant-context.interceptor';
import { AgentWakeController } from '@api/services/notifications/agent-wake/agent-wake.controller';
import type { AgentWakeRecipient } from '@api/services/notifications/agent-wake/agent-wake.types';
import { AgentWakeDeliveryService } from '@api/services/notifications/agent-wake/agent-wake-delivery.service';
import { AgentWakeTargetsService } from '@api/services/notifications/agent-wake/agent-wake-targets.service';
import { SaveAgentWakeTargetDto } from '@api/services/notifications/agent-wake/dto/save-agent-wake-target.dto';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { ActivityKey } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { HttpService } from '@nestjs/axios';
import type { ExecutionContext } from '@nestjs/common';
import { validate } from 'class-validator';
import type { Request } from 'express';
import { defer, firstValueFrom, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const ORG = 'org-1';
const USER = 'user-1';
const KEY = 'agent-secret-key';
// An address needs no lookup, so the real endpoint check runs offline.
const URL_WITH_SECRET = 'https://8.8.8.8/routines/private-link';

function createWorld() {
  const tables = createInMemoryTables({
    defaults: {
      agentWakeTarget: {
        id: 'agent-1',
        isDeleted: false,
        lastDeliveredAt: null,
        lastError: null,
      },
    },
    relations: {
      member: {
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
      },
    },
    unique: { agentWakeTarget: ['organizationId', 'userId'] },
  });
  tables.insert('organization', { id: ORG, isDeleted: false, slug: 'acme' });
  tables.insert('member', {
    id: 'member-1',
    isActive: true,
    organizationId: ORG,
    userId: USER,
  });
  const prisma = asPrismaService(createInMemoryPrisma(tables) as object);
  const config = asConfigService({
    get: () => 'https://app.example.com',
    tokenEncryptionKey: 'test-encryption-key-for-testing-only',
  });
  const crypto = new CredentialCryptoService(config);
  const targets = new AgentWakeTargetsService(prisma, crypto);
  const sent: { body: Row; options: Row; url: string }[] = [];
  const answer: { error?: Error; status: number } = { status: 200 };
  const delivery = new AgentWakeDeliveryService(
    prisma,
    targets,
    {
      post: (url: string, body: Row, options: Row) => {
        sent.push({ body, options, url });
        return answer.error
          ? throwError(() => answer.error)
          : of({ status: answer.status });
      },
    } as unknown as HttpService,
    config,
  );
  return { answer, crypto, delivery, sent, tables, targets };
}

const recipient = (
  event: Partial<AgentWakeRecipient['event']>,
): AgentWakeRecipient => ({
  event: { activityId: null, eventKey: 'unknown', payload: {}, ...event },
  idempotencyKey: 'delivery-key',
  organizationId: ORG,
  user: { isDeleted: false },
  userId: USER,
});
const finishedRun = recipient({
  eventKey: 'agent.wake.completed',
  payload: {
    kind: 'agent_wake',
    runId: 'run-1',
    status: 'completed',
    threadId: 'thread-1',
    version: 1,
  },
});

let world: ReturnType<typeof createWorld>;
beforeEach(() => {
  world = createWorld();
});
const connect = () =>
  world.targets.save(ORG, USER, { key: KEY, url: URL_WITH_SECRET });

describe('AgentWakeTargetsService', () => {
  it('stores the link and key encrypted and returns only the host', async () => {
    const saved = await connect();

    expect(saved.host).toBe('8.8.8.8');
    expect(JSON.stringify(await world.targets.find(ORG, USER))).not.toMatch(
      /private-link|agent-secret-key|Encrypted/,
    );
    const stored = JSON.stringify(world.tables.table('agentWakeTarget'));
    expect(stored).not.toMatch(/private-link|agent-secret-key/);
    await expect(world.targets.readSecret(ORG, USER)).resolves.toEqual({
      key: KEY,
      url: URL_WITH_SECRET,
    });
  });

  it('erases the secrets on disconnect and connects again in the same row', async () => {
    await connect();
    await world.targets.remove(ORG, USER);

    await expect(world.targets.find(ORG, USER)).resolves.toBeNull();
    expect(world.tables.table('agentWakeTarget')).toEqual([
      expect.objectContaining({ keyEncrypted: '', urlEncrypted: '' }),
    ]);
    await connect();
    expect(world.tables.table('agentWakeTarget')).toHaveLength(1);
    await expect(world.targets.find(ORG, USER)).resolves.not.toBeNull();
  });

  it('refuses private addresses and a key that is already sealed', async () => {
    await expect(
      world.targets.save(ORG, USER, { key: KEY, url: 'https://127.0.0.1/x' }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      world.targets.save(ORG, USER, {
        key: world.crypto.encrypt('a stolen credential'),
        url: URL_WITH_SECRET,
      }),
    ).rejects.toMatchObject({ status: 400 });
    expect(world.tables.table('agentWakeTarget')).toEqual([]);
  });

  it('keeps members and organizations apart', async () => {
    await connect();
    await expect(world.targets.find('org-2', USER)).resolves.toBeNull();
    await expect(world.targets.find(ORG, 'user-2')).resolves.toBeNull();
  });
});

describe('AgentWakeController', () => {
  it('shows a superadmin only their own agent, never through another organization', async () => {
    const own = testId('org');
    const user = {
      brandId: testId('brand'),
      id: testId('user'),
      isSuperAdmin: true,
      organizationId: own,
      userId: testId('user'),
    };
    const request = { method: 'GET', query: {}, user };
    const controller = new AgentWakeController(world.targets, world.delivery);
    const read = (organizationId: string) => {
      request.query = { organizationId };
      return firstValueFrom(
        new TenantContextInterceptor().intercept(
          {
            getClass: () => AgentWakeController,
            getHandler: () => AgentWakeController.prototype.find,
            switchToHttp: () => ({ getRequest: () => request }),
          } as unknown as ExecutionContext,
          {
            handle: () =>
              defer(() => controller.find(request as unknown as Request, user)),
          },
        ),
      );
    };
    await world.targets.save(own, user.userId, {
      key: KEY,
      url: URL_WITH_SECRET,
    });

    await expect(read(own)).resolves.toMatchObject({
      data: [{ attributes: { host: '8.8.8.8' } }],
    });
    await expect((async () => read(testId('org', 2)))()).rejects.toMatchObject({
      status: 403,
    });
  });
});

describe('SaveAgentWakeTargetDto', () => {
  const errorsFor = async (input: SaveAgentWakeTargetDto) =>
    (await validate(Object.assign(new SaveAgentWakeTargetDto(), input))).map(
      (error) => error.property,
    );

  it('takes an https link and a key that fits in one header', async () => {
    const url = 'https://agent.example.com/hook';
    await expect(errorsFor({ key: KEY, url })).resolves.toEqual([]);
    await expect(
      errorsFor({ key: KEY, url: 'http://agent.example.com/hook' }),
    ).resolves.toEqual(['url']);
    await expect(errorsFor({ key: 'a\r\nHost: b', url })).resolves.toEqual([
      'key',
    ]);
  });
});

describe('AgentWakeDeliveryService', () => {
  it('sends a title, a status and a link with the key as bearer token', async () => {
    await connect();
    await expect(world.delivery.deliver(finishedRun)).resolves.toEqual({
      providerMessageId: 'delivery-key',
      status: 'delivered',
    });

    expect(world.sent).toHaveLength(1);
    const [{ body, options, url }] = world.sent;
    expect(url).toBe(URL_WITH_SECRET);
    expect(body).toEqual({
      link: 'https://app.example.com/acme/~/agent/thread-1',
      runId: 'run-1',
      status: 'completed',
      threadId: 'thread-1',
      title: 'A Genfeed chat finished',
    });
    expect(options).toMatchObject({
      headers: {
        Authorization: `Bearer ${KEY}`,
        'X-Genfeed-Delivery': 'delivery-key',
      },
      maxRedirects: 0,
    });
    expect(
      (await world.targets.find(ORG, USER))?.lastDeliveredAt,
    ).toBeInstanceOf(Date);
  });

  it('never passes on what an alert says', async () => {
    await connect();
    await world.delivery.deliver(
      recipient({
        eventKey: ActivityKey.DRAFTS_READY_FOR_REVIEW,
        payload: { body: 'Unreleased product copy', title: 'Launch plan' },
      }),
    );
    expect(Object.keys(world.sent[0].body).sort()).toEqual([
      'link',
      'status',
      'title',
    ]);
    expect(JSON.stringify(world.sent[0].body)).not.toMatch(
      /Unreleased|Launch plan/,
    );
  });

  it.each([
    [401, false],
    [302, false],
    [429, true],
    [503, true],
  ])('treats an answer of %i as retryable: %s', async (status, retryable) => {
    await connect();
    world.answer.status = status;
    await expect(world.delivery.deliver(finishedRun)).rejects.toMatchObject({
      retryable,
    });
    expect((await world.targets.find(ORG, USER))?.lastError).toBe(
      `The agent answered with status ${status}`,
    );
  });

  it('keeps the link and key out of a connection error', async () => {
    await connect();
    world.answer.error = new Error(`connect ${URL_WITH_SECRET} ${KEY}`);
    await expect(world.delivery.deliver(finishedRun)).rejects.toMatchObject({
      message: 'The agent could not be reached',
      retryable: true,
    });
  });

  it('sends nothing to a member who left, or without a connected agent', async () => {
    await expect(world.delivery.deliver(finishedRun)).resolves.toEqual({
      reason: 'no_connected_agent',
      status: 'skipped',
    });
    await connect();
    world.tables.table('member')[0].isActive = false;
    await expect(world.delivery.deliver(finishedRun)).resolves.toEqual({
      reason: 'recipient_membership_revoked',
      status: 'skipped',
    });
    expect(world.sent).toEqual([]);
  });
});
