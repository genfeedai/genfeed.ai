import { randomUUID } from 'node:crypto';
import { AgentDevicesService } from '@api/collections/agent-threads/services/agent-devices.service';
import { AgentRemoteMessagesService } from '@api/collections/agent-threads/services/agent-remote-messages.service';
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
  'remote control of a computer against PostgreSQL (#14336)',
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
    const service = asPrismaService((prisma ?? {}) as never);
    const claims = new AgentTurnClaimsService(service);
    const devices = new AgentDevicesService(service);
    const messages = new AgentRemoteMessagesService(service);
    type Member = { organizationId: string; userId: string };
    let member: Member;
    let threadId: string;
    let installKey: string;
    let deviceId: string;

    const createUser = async () => {
      const id = randomUUID();
      return database().user.create({
        data: { email: `${id}@example.com`, handle: id },
      });
    };
    const createMember = async (): Promise<Member> => {
      const id = randomUUID();
      const user = await createUser();
      const organization = await database().organization.create({
        data: { label: id, slug: id, userId: user.id },
      });
      return { organizationId: organization.id, userId: user.id };
    };
    const open = async (isTurningOn = true, key = installKey) => {
      const session = await devices.openRemoteControl(member, {
        deviceName: 'Mac',
        installKey: key,
        isTurningOn,
      });
      if (!session.isOn) throw new Error('Remote control is off');
      return session;
    };
    const send = (turnId: string, by: Member = member) =>
      messages.send(by, threadId, { message: 'Plan Monday', turnId });
    const start = (turnId: string) =>
      claims.startLocal({
        ...member,
        deviceName: 'Mac',
        installKey,
        threadId,
        turnId,
      });
    const readCommand = (turnId: string) =>
      database().agentDeviceCommand.findUniqueOrThrow({
        where: { threadId_turnId: { threadId, turnId } },
      });

    beforeEach(async () => {
      member = await createMember();
      installKey = randomUUID();
      threadId = (
        await database().agentThread.create({
          data: { ...member, runtimeKey: 'local/claude-cli' },
        })
      ).id;
      const turn = await start('first');
      deviceId = turn.deviceId;
      await claims.release(turn);
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('is off until the computer turns it on', async () => {
      expect(await send('m1')).toEqual({ refusal: 'off', status: 'refused' });
      expect(
        await devices.openRemoteControl(member, {
          deviceName: 'Mac',
          installKey,
          isTurningOn: false,
        }),
      ).toEqual({ isOn: false });
      expect(await devices.list(member)).toMatchObject([
        { id: deviceId, isRemoteControlOn: false },
      ]);
    });

    it('hands a message to the computer once and starts its turn', async () => {
      const { credential } = await open();
      expect(await send('m1')).toEqual({ status: 'waiting' });
      expect(await send('m1')).toEqual({ status: 'waiting' });

      const checkIns = await Promise.all(
        Array.from({ length: 5 }, () => devices.checkIn(member, credential)),
      );
      expect(checkIns.flatMap((checkIn) => checkIn.messages)).toEqual([
        {
          message: 'Plan Monday',
          model: null,
          runtimeKey: 'local/claude-cli',
          threadId,
          turnId: 'm1',
        },
      ]);

      const turn = await start('m1');
      expect(await messages.getState(member, threadId, 'm1')).toEqual({
        status: 'waiting',
      });
      await claims.settleCommand(turn, 'started');
      expect(await messages.getState(member, threadId, 'm1')).toEqual({
        status: 'started',
      });
      expect(await send('m2')).toEqual({ refusal: 'busy', status: 'refused' });
      expect((await readCommand('m1')).message).toBe('');
    });

    it('answers only the credential it gave last', async () => {
      const first = await open();
      const second = await open(false);
      await send('m1');

      expect(await devices.checkIn(member, first.credential)).toEqual({
        isAccepted: false,
        messages: [],
      });
      await database().agentDevice.update({
        data: { credentialExpiresAt: new Date(0) },
        where: { id: deviceId },
      });
      expect(
        (await devices.checkIn(member, second.credential)).isAccepted,
      ).toBe(false);
      const stored = await database().agentDevice.findUniqueOrThrow({
        where: { id: deviceId },
      });
      expect(JSON.stringify(stored)).not.toContain(second.credential);
    });

    it('works for the owner only, also inside the organization', async () => {
      const { credential } = await open();
      const colleague = {
        organizationId: member.organizationId,
        userId: (await createUser()).id,
      };

      for (const other of [colleague, await createMember()]) {
        await expect(send('theirs', other)).rejects.toThrow('not found');
        await expect(messages.getComputer(other, threadId)).rejects.toThrow(
          'not found',
        );
        await expect(
          devices.turnOffRemoteControl(other, deviceId),
        ).rejects.toThrow('not found');
        await expect(devices.remove(other, deviceId)).rejects.toThrow(
          'not found',
        );
        expect(await devices.list(other)).toEqual([]);
        expect(await devices.checkIn(other, credential)).toEqual({
          isAccepted: false,
          messages: [],
        });
      }
    });

    it('drops waiting messages when it is turned off', async () => {
      const { credential } = await open();
      await send('m1');
      await devices.turnOffRemoteControl(member, deviceId);

      expect(await messages.getState(member, threadId, 'm1')).toEqual({
        refusal: 'off',
        status: 'refused',
      });
      expect((await devices.checkIn(member, credential)).isAccepted).toBe(
        false,
      );
      expect((await readCommand('m1')).message).toBe('');
    });

    it('gives a message back when the computer is away', async () => {
      await open();
      await send('m1');
      await database().agentDeviceCommand.updateMany({
        data: { expiresAt: new Date(0) },
        where: { threadId },
      });
      expect(await messages.getState(member, threadId, 'm1')).toEqual({
        refusal: 'offline',
        status: 'refused',
      });

      await database().agentDevice.update({
        data: { lastSeenAt: new Date(0) },
        where: { id: deviceId },
      });
      expect(await send('m2')).toEqual({
        refusal: 'offline',
        status: 'refused',
      });
      expect(
        (
          await database().agentThread.findUniqueOrThrow({
            where: { id: threadId },
          })
        ).executionDeviceId,
      ).toBe(deviceId);
    });

    it('gives a message back when its turn ends before it does anything', async () => {
      const { credential } = await open();
      await send('m1');
      await devices.checkIn(member, credential);
      await claims.releaseLocal(await start('m1'));
      expect(await messages.getState(member, threadId, 'm1')).toEqual({
        refusal: 'failed',
        status: 'refused',
      });

      await send('m2');
      await devices.checkIn(member, credential);
      await messages.refuse(member, threadId, 'm2');
      expect(await messages.getState(member, threadId, 'm2')).toEqual({
        refusal: 'failed',
        status: 'refused',
      });
    });

    it('never starts a message that was stopped first', async () => {
      const { credential } = await open();
      await send('m1');
      await devices.checkIn(member, credential);
      expect(
        await claims.requestStop({
          organizationId: member.organizationId,
          threadId,
          turnId: 'm1',
        }),
      ).toBe('idle');

      await expect(start('m1')).rejects.toThrow('stopped before it started');
      const next = await start('m2');
      expect(next.fence).toBeGreaterThan(0);
    });

    it('either stops a message or its turn when both happen at once', async () => {
      const { credential } = await open();
      for (let round = 0; round < 10; round += 1) {
        const turnId = `race-${round}`;
        await send(turnId);
        await devices.checkIn(member, credential);
        const [started] = await Promise.allSettled([
          start(turnId),
          claims.requestStop({
            organizationId: member.organizationId,
            threadId,
            turnId,
          }),
        ]);
        const claim = await database().agentTurnClaim.findUniqueOrThrow({
          where: { threadId },
        });
        if (started.status === 'fulfilled') {
          expect(claim.stopRequestedAt).not.toBeNull();
          await claims.release(started.value);
        } else {
          expect(claim.turnId).toBeNull();
        }
      }
    });

    it('does not hand out a message for a thread that moved away', async () => {
      const { credential } = await open();
      await send('m1');
      await claims.moveToCloud(threadId, member.organizationId);

      expect(await devices.checkIn(member, credential)).toEqual({
        isAccepted: true,
        messages: [],
      });
    });

    it('refuses a runtime that may ask at the computer', async () => {
      await open();
      await database().agentThread.update({
        data: { runtimeKey: 'local/opencode-cli' },
        where: { id: threadId },
      });
      expect(await send('m1')).toEqual({
        refusal: 'failed',
        status: 'refused',
      });
      expect(await messages.getComputer(member, threadId)).toMatchObject({
        computer: { id: deviceId, isRemoteControlOn: true },
        isRemoteRuntime: false,
      });
    });

    it('stops and forgets a removed computer', async () => {
      await open();
      await start('running');
      await devices.remove(member, deviceId);

      expect(
        (
          await database().agentTurnClaim.findUniqueOrThrow({
            where: { threadId },
          })
        ).stopRequestedAt,
      ).not.toBeNull();
      expect(await devices.list(member)).toEqual([]);
      await expect(open()).rejects.toThrow('was removed');
      await expect(start('next')).rejects.toThrow('was removed');
    });
  },
);
