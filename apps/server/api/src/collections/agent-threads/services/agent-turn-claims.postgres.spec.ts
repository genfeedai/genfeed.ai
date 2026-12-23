import { randomUUID } from 'node:crypto';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Skipped unless `BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL` is set.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'agent turn claims against PostgreSQL (#14336)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) {
        throw new Error('BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL is required');
      }
      return prisma;
    };
    const service = new AgentTurnClaimsService(
      asPrismaService((prisma ?? {}) as never),
    );
    let organizationId: string;
    let userId: string;
    let threadId: string;

    const createMember = async () => {
      const id = randomUUID();
      const user = await database().user.create({
        data: { email: `${id}@example.com`, handle: id },
      });
      const organization = await database().organization.create({
        data: { label: id, slug: id, userId: user.id },
      });
      return { organizationId: organization.id, userId: user.id };
    };
    const start = (
      installKey: string,
      turnId: string = randomUUID(),
      owner: {
        isContinuedHere?: boolean;
        organizationId: string;
        userId: string;
      } = { organizationId, userId },
    ) =>
      service.startLocal({
        deviceName: 'Mac',
        installKey,
        threadId,
        turnId,
        ...owner,
      });
    const readThread = () =>
      database().agentThread.findUniqueOrThrow({ where: { id: threadId } });
    const expireHold = () =>
      database().agentTurnClaim.update({
        data: { expiresAt: new Date(0) },
        where: { threadId },
      });

    beforeEach(async () => {
      ({ organizationId, userId } = await createMember());
      threadId = (
        await database().agentThread.create({
          data: { organizationId, userId },
        })
      ).id;
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('lets exactly one of many simultaneous turns start', async () => {
      const deviceId = randomUUID();
      const results = await Promise.allSettled(
        Array.from({ length: 8 }, () => start(deviceId)),
      );

      expect(
        results.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(1);
    });

    it('refuses a second computer and leaves no hold behind', async () => {
      const first = await start(randomUUID());
      await service.release(first);

      await expect(start(randomUUID())).rejects.toThrow('another computer');
      expect(
        await service.startHosted({
          organizationId,
          threadId,
          turnId: 'cloud',
        }),
      ).not.toBeNull();
    });

    it('moves an idle thread to the computer the member continues on', async () => {
      const [first, second] = [randomUUID(), randomUUID()];
      const chosen = { isContinuedHere: true, organizationId, userId };
      const running = await start(first);

      await expect(start(second, 'taken', chosen)).rejects.toThrow(
        'already running',
      );
      expect((await readThread()).executionDeviceId).toBe(running.deviceId);

      await service.release(running);
      await expect(start(second)).rejects.toMatchObject({
        response: { code: 'agent_thread_on_other_computer' },
      });
      const moved = await start(second, 'moved', chosen);
      expect((await readThread()).executionDeviceId).toBe(moved.deviceId);
      await service.release(moved);
      await expect(start(first)).rejects.toThrow('another computer');
    });

    it("cannot continue another member's thread", async () => {
      await expect(
        start(randomUUID(), 'theirs', {
          ...(await createMember()),
          isContinuedHere: true,
        }),
      ).rejects.toThrow();
      expect((await readThread()).executionDeviceId).toBeNull();
    });

    it('takes over from a computer that was removed', async () => {
      const installKey = randomUUID();
      const removed = await start(installKey);
      await service.release(removed);
      await database().agentDevice.update({
        data: { isDeleted: true },
        where: { id: removed.deviceId },
      });

      await expect(start(installKey)).rejects.toThrow('was removed');
      const next = await start(randomUUID());
      expect((await readThread()).executionDeviceId).toBe(next.deviceId);
    });

    it('registers a computer once per member', async () => {
      const installKey = randomUUID();
      const first = await start(installKey);
      await service.release(first);

      expect((await start(installKey)).deviceId).toBe(first.deviceId);
    });

    it('runs a cloud turn after the local one ends, and then lets go', async () => {
      const claim = await start(randomUUID());
      const order: string[] = [];
      const hosted = service.runHosted(
        { organizationId, threadId, turnId: 'cloud' },
        async () => {
          order.push('cloud');
          await expect(start(randomUUID())).rejects.toThrow('already running');
        },
      );
      order.push('local ends');
      await service.finishLocal(claim, { runtimeKey: 'local/codex-cli' });
      await hosted;

      expect(order).toEqual(['local ends', 'cloud']);
      await service.moveToCloud(threadId, organizationId);
      await expect(start(randomUUID())).resolves.toBeDefined();
    });

    it('answers the same turn asked twice, and only the last answer holds', async () => {
      const deviceId = randomUUID();
      const first = await start(deviceId, 'turn');
      const second = await start(deviceId, 'turn');

      expect((await service.renew(first)).isHeld).toBe(false);
      expect((await service.renew(second)).isHeld).toBe(true);
    });

    it('renews after a sleep while nobody took the thread', async () => {
      const claim = await start(randomUUID());
      await expireHold();

      expect((await service.renew(claim)).isHeld).toBe(true);
    });

    it('changes nothing for a turn whose thread moved to the cloud', async () => {
      const claim = await start(randomUUID());
      await service.moveToCloud(threadId, organizationId);

      expect(await service.finishLocal(claim, { runtimeKey: 'late' })).toBe(
        false,
      );
      expect(await readThread()).toMatchObject({
        executionDeviceId: null,
        runtimeKey: null,
      });
    });

    it('keeps a running cloud turn when the thread moves to the cloud', async () => {
      const claim = await service.startHosted({
        organizationId,
        threadId,
        turnId: 'cloud',
      });
      await service.moveToCloud(threadId, organizationId);

      expect(claim && (await service.renew(claim)).isHeld).toBe(true);
    });

    it('refuses a cloud turn only while a computer runs one', async () => {
      const claim = await start(randomUUID());
      const check = () =>
        service.assertNotRunningLocally(threadId, organizationId);

      await expect(check()).rejects.toThrow('running on a computer');
      expect(
        await service.startHosted({
          organizationId,
          threadId,
          turnId: 'cloud',
        }),
      ).toBeNull();
      await service.finishLocal(claim, { runtimeKey: 'local/codex-cli' });
      await expect(check()).resolves.toBeUndefined();
    });

    it("refuses another member's thread, in or out of the organization", async () => {
      const other = await createMember();

      await expect(start(randomUUID(), 'turn', other)).rejects.toThrow();
      await expect(
        start(randomUUID(), 'turn', { organizationId, userId: other.userId }),
      ).rejects.toThrow();
      await expect(
        service.assertOwner(threadId, organizationId, other.userId),
      ).rejects.toThrow(/not found/i);
      expect((await readThread()).executionDeviceId).toBeNull();
    });

    const readClaim = () =>
      database().agentTurnClaim.findUniqueOrThrow({ where: { threadId } });

    it('keeps the reply so far in order and takes each batch once', async () => {
      const claim = await start(randomUUID());

      expect(
        await service.recordLive(claim, { sequence: 1, text: 'One ' }),
      ).toEqual({
        added: { offset: 0, text: 'One ' },
        isHeld: true,
        isStopRequested: false,
      });
      const [again, next] = [
        await service.recordLive(claim, { sequence: 1, text: 'One ' }),
        await service.recordLive(claim, { sequence: 2, text: 'two' }),
      ];
      expect(again.added).toBeNull();
      expect(next.added).toEqual({ offset: 4, text: 'two' });
      expect((await readClaim()).liveText).toBe('One two');

      await service.finishLocal(claim, { runtimeKey: 'local/codex-cli' });
      expect(await readClaim()).toMatchObject({
        liveSequence: 0,
        liveText: '',
        stopRequestedAt: null,
      });
    });

    it('takes no live text from a turn that lost the thread', async () => {
      const claim = await start(randomUUID());
      await service.moveToCloud(threadId, organizationId);

      expect(
        await service.recordLive(claim, { sequence: 1, text: 'late' }),
      ).toEqual({ added: null, isHeld: false, isStopRequested: false });
      expect((await readClaim()).liveText).toBe('');
    });

    it('tells the running turn to stop, and forgets it for the next one', async () => {
      const installKey = randomUUID();
      const claim = await start(installKey, 'turn');
      const stop = (turnId: string) =>
        service.requestStop({ organizationId, threadId, turnId });

      expect(await stop('another-turn')).toBe('idle');
      expect((await service.renew(claim)).isStopRequested).toBe(false);
      expect(await stop('turn')).toBe('asked');
      expect(await service.renew(claim)).toEqual({
        isHeld: true,
        isStopRequested: true,
      });
      await service.release(claim);
      expect(await stop('turn')).toBe('idle');
      expect(
        (await service.renew(await start(installKey))).isStopRequested,
      ).toBe(false);
    });

    it('ends the hold of a computer that went quiet, so it cannot resume', async () => {
      const claim = await start(randomUUID(), 'turn');
      await expireHold();

      expect(
        await service.requestStop({ organizationId, threadId, turnId: 'turn' }),
      ).toBe('ended');
      expect((await service.renew(claim)).isHeld).toBe(false);
    });

    it('cannot link a thread to a computer of another organization', async () => {
      const other = await createMember();
      const device = await database().agentDevice.create({
        data: { ...other, installKey: randomUUID(), name: 'Mac' },
      });

      await expect(
        database().agentThread.update({
          data: { executionDeviceId: device.id },
          where: { id: threadId },
        }),
      ).rejects.toThrow();
    });
  },
);
