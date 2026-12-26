import { randomUUID } from 'node:crypto';
import { AuthDesktopService } from '@api/auth/services/auth-desktop.service';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AgentLocalTurnsController } from '@api/collections/agent-threads/controllers/agent-local-turns.controller';
import { AgentPermissionRequestsController } from '@api/collections/agent-threads/controllers/agent-permission-requests.controller';
import { AgentRemoteMessagesController } from '@api/collections/agent-threads/controllers/agent-remote-messages.controller';
import { AgentComputerAccessService } from '@api/collections/agent-threads/services/agent-computer-access.service';
import { AgentDevicesService } from '@api/collections/agent-threads/services/agent-devices.service';
import { AgentPermissionRequestsService } from '@api/collections/agent-threads/services/agent-permission-requests.service';
import { AgentRemoteMessagesService } from '@api/collections/agent-threads/services/agent-remote-messages.service';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import { ApiKeyScope, MemberRole } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));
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
    const access = new AgentComputerAccessService(
      service,
      new BrandAccessService(service),
    );
    const devices = new AgentDevicesService(service, access);
    const permissions = new AgentPermissionRequestsService(
      service,
      devices,
      access,
    );
    const messages = new AgentRemoteMessagesService(
      service,
      permissions,
      access,
    );
    type Member = { organizationId: string; userId: string };
    const turns = new AgentLocalTurnsController(
      claims,
      {} as never,
      {} as never,
      createMockLogger(),
      access,
    );
    let member: Member;
    let computer: Member & {
      apiKeyId: string;
      isApiKey: true;
      id: string;
      brandId: string;
      scopes: string[];
    };
    let membershipId: string;
    let sessionId: string;
    const signIn = async (owner: Member = member) => {
      const session = await database().session.create({
        data: {
          userId: owner.userId,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 60_000),
        },
      });
      const key = await database().apiKey.create({
        data: {
          ...owner,
          key: randomUUID(),
          label: 'Desktop',
          expiresAt: new Date(Date.now() + 60_000),
          metadata: { kind: 'desktop-session' },
          scopes: [ApiKeyScope.IMAGES_CREATE, ApiKeyScope.BRANDS_READ],
        },
      });
      await database().session.update({
        where: { id: session.id },
        data: { desktopApiKeyId: key.id },
      });
      return { key, session };
    };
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
      const session = await devices.openRemoteControl(computer, {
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
        apiKeyId: computer.apiKeyId,
        deviceName: 'Mac',
        installKey,
        threadId,
        turnId,
      });
    const readCommand = (turnId: string) =>
      database().agentDeviceCommand.findUniqueOrThrow({
        where: { threadId_turnId: { threadId, turnId } },
      });

    const setUpComputer = async (owner: Member) => {
      const slug = randomUUID();
      const brand = await database().brand.create({
        data: { ...owner, slug, label: slug },
      });
      const role = await database().role.upsert({
        where: { key: MemberRole.CREATOR },
        update: {},
        create: { key: MemberRole.CREATOR, label: MemberRole.CREATOR },
      });
      const membershipId = (
        await database().member.create({
          data: {
            ...owner,
            roleId: role.id,
            roleKey: role.key,
            currentBrandId: brand.id,
            brands: { connect: [{ id: brand.id }] },
          },
        })
      ).id;
      const { key, session } = await signIn(owner);
      return {
        membershipId,
        sessionId: session.id,
        computer: {
          ...owner,
          apiKeyId: key.id,
          brandId: brand.id,
          id: owner.userId,
          isApiKey: true as const,
          scopes: key.scopes,
        },
      };
    };
    beforeEach(async () => {
      member = await createMember();
      ({ computer, sessionId, membershipId } = await setUpComputer(member));
      installKey = randomUUID();
      threadId = (
        await database().agentThread.create({
          data: {
            ...member,
            brandId: computer.brandId,
            runtimeKey: 'local/claude-cli',
          },
        })
      ).id;
      const turn = await start('first');
      deviceId = turn.deviceId;
      await claims.release(turn);
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('retires only the authenticated Desktop key on sign-out', async () => {
      const other = await signIn();
      const auth = new AuthDesktopService(
        { invalidateRotationCaches: async () => {} } as never,
        {} as never,
        createMockLogger(),
        service,
      );
      // Ordinary key metadata must never choose which login to sign out.
      await database().apiKey.update({
        where: { id: computer.apiKeyId },
        data: {
          metadata: { kind: 'desktop-session', sessionId: other.session.id },
        },
      });
      await auth.signOut(computer);
      const readKey = (id: string) =>
        database().apiKey.findUniqueOrThrow({ where: { id } });
      expect((await readKey(computer.apiKeyId)).isRevoked).toBe(true);
      expect((await readKey(other.key.id)).isRevoked).toBe(false);
      expect(
        await database().session.findUnique({ where: { id: sessionId } }),
      ).toBeNull();
      expect(
        await database().session.findUnique({
          where: { id: other.session.id },
        }),
      ).not.toBeNull();
      const ordinary = await database().apiKey.create({
        data: { ...member, key: randomUUID(), label: 'ordinary' },
      });
      await expect(
        auth.signOut({ ...computer, apiKeyId: ordinary.id }),
      ).rejects.toThrow();
      expect((await readKey(ordinary.id)).isRevoked).toBe(false);
    });

    it('is off until the computer turns it on', async () => {
      expect(await send('m1')).toEqual({ refusal: 'off', status: 'refused' });
      expect(
        await devices.openRemoteControl(computer, {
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
        Array.from({ length: 5 }, () => devices.checkIn(computer, credential)),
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

      expect(await devices.checkIn(computer, first.credential)).toEqual({
        isAccepted: false,
        messages: [],
      });
      await database().agentDevice.update({
        data: { credentialExpiresAt: new Date(0) },
        where: { id: deviceId },
      });
      expect(
        (await devices.checkIn(computer, second.credential)).isAccepted,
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
      expect((await devices.checkIn(computer, credential)).isAccepted).toBe(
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
      await devices.checkIn(computer, credential);
      await claims.releaseLocal(await start('m1'));
      expect(await messages.getState(member, threadId, 'm1')).toEqual({
        refusal: 'failed',
        status: 'refused',
      });

      await send('m2');
      await devices.checkIn(computer, credential);
      await messages.refuse(member, threadId, 'm2');
      expect(await messages.getState(member, threadId, 'm2')).toEqual({
        refusal: 'failed',
        status: 'refused',
      });
    });

    it('never starts a message that was stopped first', async () => {
      const { credential } = await open();
      await send('m1');
      await devices.checkIn(computer, credential);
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
        await devices.checkIn(computer, credential);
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

      expect(await devices.checkIn(computer, credential)).toEqual({
        isAccepted: true,
        messages: [],
        permissionAnswers: [],
      });
    });

    it('refuses a thread that runs in the cloud', async () => {
      await open();
      await database().agentThread.update({
        data: { runtimeKey: null },
        where: { id: threadId },
      });
      expect(await send('m1')).toEqual({
        refusal: 'failed',
        status: 'refused',
      });
      expect(await messages.getComputer(member, threadId)).toMatchObject({
        computer: { id: deviceId, isRemoteControlOn: true },
        permissionRequests: [],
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

    describe('permission requests', () => {
      let credential: string;
      let browser: Member & { sessionId: string };
      const ask = (requestId: string, over = {}) =>
        permissions.open(
          { ...computer, credential },
          {
            command: 'bun test',
            isAllowableRemotely: true,
            kind: 'execute',
            requestId,
            threadId,
            title: 'Run the tests',
            turnId: 'running',
            ...over,
          },
        );
      const answer = (
        requestId: string,
        decision: 'allow-once' | 'deny' = 'allow-once',
        by: Member & { sessionId?: string } = browser,
      ) => permissions.answer(by, threadId, requestId, decision);
      const shown = async () =>
        (await messages.getComputer(browser, threadId)).permissionRequests;
      const answers = async () =>
        (await devices.checkIn(computer, credential)).permissionAnswers;
      const read = (requestId: string) =>
        database().agentPermissionRequest.findUniqueOrThrow({
          where: { deviceId_requestId: { deviceId, requestId } },
        });

      const signInOnWeb = (userId = member.userId) =>
        database().session.create({
          data: {
            userId,
            token: randomUUID(),
            expiresAt: new Date(Date.now() + 60_000),
          },
        });

      beforeEach(async () => {
        ({ credential } = await open());
        await start('running');
        browser = { ...member, sessionId: (await signInOnWeb()).id };
      });

      const ageLogin = () =>
        database().session.update({
          where: { id: browser.sessionId },
          data: { createdAt: new Date(Date.now() - 601_000) },
        });

      it('requires a new browser session for a command even with a refreshed token and forged answer fields', async () => {
        await ask('command');
        await ageLogin();
        const api = new AgentPermissionRequestsController(
          permissions,
          {} as never,
          createMockLogger(),
          access,
        );
        const actor = {
          ...browser,
          id: member.userId,
          brandId: computer.brandId,
        };
        const fresh = await signInOnWeb();
        const forged = {
          decision: 'allow-once' as const,
          kind: 'read',
          command: null,
          requiresSignIn: false,
          sessionId: fresh.id,
          createdAt: new Date(),
        };
        expect(await api.answer(threadId, 'command', forged, actor)).toEqual({
          isAccepted: false,
          requiresSignIn: true,
        });
        expect(await shown()).toMatchObject([{ requiresSignIn: true }]);
        expect(await answers()).toEqual([]);
        expect((await read('command')).status).toBe('open');
        const signedIn = { ...actor, sessionId: fresh.id };
        expect(
          (await messages.getComputer(signedIn, threadId)).permissionRequests,
        ).toMatchObject([{ decision: null, requiresSignIn: false }]);
        expect(await answers()).toEqual([]);
        expect(
          await api.answer(
            threadId,
            'command',
            { decision: 'allow-once' },
            signedIn,
          ),
        ).toEqual({ isAccepted: true });
        expect(await answers()).toMatchObject([
          { requestId: 'command', decision: 'allow-once' },
        ]);
      });

      it('accepts a read and a decline with an older login but challenges mutations and unknown operations', async () => {
        await ageLogin();
        await ask('read', {
          kind: 'read',
          command: null,
          title: 'Read notes.txt',
        });
        expect(await answer('read')).toEqual({ isAccepted: true });
        for (const kind of [
          'read',
          'execute',
          'delete',
          'edit',
          'write',
          'move',
          'unrecognized',
        ]) {
          const id = `risky-${kind}`;
          await ask(id, { kind, command: kind === 'read' ? 'bun test' : null });
          expect(await answer(id)).toEqual({
            isAccepted: false,
            requiresSignIn: true,
          });
          expect(await answer(id, 'deny')).toEqual({ isAccepted: true });
        }
      });

      it('cannot use a different member’s fresh login or an impersonation session', async () => {
        await ask('waiting');
        const other = await signInOnWeb((await createUser()).id);
        expect(
          await answer('waiting', 'allow-once', {
            ...member,
            sessionId: other.id,
          }),
        ).toEqual({ isAccepted: false, requiresSignIn: true });
        await database().session.update({
          where: { id: browser.sessionId },
          data: { impersonatedBy: other.userId },
        });
        expect(await answer('waiting')).toEqual({
          isAccepted: false,
          requiresSignIn: true,
        });
        expect(await answers()).toEqual([]);
      });

      it('does not deliver an approval if the stored command changes', async () => {
        await ask('changed');
        expect(await answer('changed')).toEqual({ isAccepted: true });
        await database().agentPermissionRequest.updateMany({
          where: {
            deviceId,
            organizationId: member.organizationId,
            requestId: 'changed',
          },
          data: { command: 'bun run build' },
        });
        expect(await answers()).toEqual([]);
      });

      it('invalidates an answered request if the computer repeats its id with a changed command', async () => {
        await ask('changed');
        expect(await answer('changed')).toEqual({ isAccepted: true });
        await ask('changed', { command: 'bun run build' });
        expect(await answers()).toEqual([]);
        expect(await shown()).toEqual([]);
      });

      it('does not accept an answer or message from a revoked web session', async () => {
        const web = await signInOnWeb();
        const actor = {
          ...member,
          id: member.userId,
          brandId: computer.brandId,
          sessionId: web.id,
        };
        const answersApi = new AgentPermissionRequestsController(
          permissions,
          {} as never,
          createMockLogger(),
          access,
        );
        const messagesApi = new AgentRemoteMessagesController(
          messages,
          {} as never,
          createMockLogger(),
          access,
        );
        await ask('before');
        await ask('after');
        expect(
          await answersApi.answer(
            threadId,
            'before',
            { decision: 'deny' },
            actor,
          ),
        ).toEqual({ isAccepted: true });
        await database().session.delete({ where: { id: web.id } });
        await expect(
          answersApi.answer(
            threadId,
            'after',
            { decision: 'allow-once' },
            actor,
          ),
        ).rejects.toThrow();
        await expect(
          messagesApi.send(
            threadId,
            { message: 'Test', turnId: 'after' },
            actor,
          ),
        ).rejects.toThrow();
      });

      it('does not revive a local turn after the offline deadline', async () => {
        const claim = await database().agentTurnClaim.update({
          where: { threadId },
          data: { updatedAt: new Date(0) },
        });
        await expect(
          turns.renew(threadId, 'running', { fence: claim.fence }, computer),
        ).resolves.toMatchObject({ isHeld: false });
      });

      it('does not open a turn from an unbound Desktop key', async () => {
        await database().session.update({
          where: { id: sessionId },
          data: { desktopApiKeyId: null },
        });
        await expect(
          turns.start(
            threadId,
            { deviceName: 'Mac', installKey, turnId: 'next' },
            computer,
          ),
        ).rejects.toThrow('Desktop turn access denied');
      });
      const losses = {
        membership: () =>
          database().member.update({
            where: { id: membershipId },
            data: { isActive: false },
          }),
        brand: () =>
          database().member.update({
            where: { id: membershipId },
            data: { brands: { set: [] } },
          }),
        session: () => database().session.delete({ where: { id: sessionId } }),
        key: () =>
          database().apiKey.update({
            where: { id: computer.apiKeyId },
            data: { isRevoked: true },
          }),
        unlink: () => devices.remove(member, deviceId),
      };
      for (const [loss, revoke] of Object.entries(losses)) {
        it(`rejects renewals and starts after losing ${loss}`, async () => {
          const claim = await database().agentTurnClaim.findUniqueOrThrow({
            where: { threadId },
          });
          expect(
            await turns.renew(
              threadId,
              'running',
              { fence: claim.fence },
              computer,
            ),
          ).toMatchObject({ isHeld: true });
          await revoke();
          await expect(
            turns.renew(threadId, 'running', { fence: claim.fence }, computer),
          ).resolves.toMatchObject({ isHeld: false });
          await claims.release({
            threadId,
            turnId: 'running',
            organizationId: member.organizationId,
            fence: claim.fence,
          });
          await expect(
            turns.start(
              threadId,
              { deviceName: 'Mac', installKey, turnId: 'next' },
              computer,
            ),
          ).rejects.toThrow();
        });
        it(`blocks permission acceptance and delivery after losing ${loss}`, async () => {
          await ask('waiting');
          await ask('answered');
          expect(await answer('answered')).toEqual({ isAccepted: true });
          await revoke();
          expect(await answer('waiting')).toEqual({ isAccepted: false });
          expect((await answers()) ?? []).toEqual([]);
          expect(await shown()).toEqual([]);
        });
      }
      it('drops queued messages and rejects new ones after brand access ends', async () => {
        await claims.release({
          organizationId: member.organizationId,
          threadId,
          turnId: 'running',
          fence: (
            await database().agentTurnClaim.findUniqueOrThrow({
              where: { threadId },
            })
          ).fence,
        });
        expect(await send('before')).toEqual({ status: 'waiting' });
        await losses.brand();
        expect((await devices.checkIn(computer, credential)).messages).toEqual(
          [],
        );
        expect((await send('after')).status).toBe('refused');
      });
      it('rejects a claim renewal from a different login of the same owner', async () => {
        const { key } = await signIn();
        const claim = await database().agentTurnClaim.findUniqueOrThrow({
          where: { threadId },
        });
        await expect(
          turns.renew(
            threadId,
            'running',
            { fence: claim.fence },
            { ...computer, apiKeyId: key.id },
          ),
        ).resolves.toMatchObject({ isHeld: false });
      });
      it('does not answer or deliver after a stop request', async () => {
        await ask('waiting');
        await ask('answered');
        await answer('answered');
        await claims.requestStop({
          organizationId: member.organizationId,
          threadId,
          turnId: 'running',
        });
        expect(await answer('waiting')).toEqual({ isAccepted: false });
        expect(await answers()).toEqual([]);
      });
      it('does not answer an offline computer while the longer claim still exists', async () => {
        await ask('waiting');
        await database().agentDevice.update({
          where: { id: deviceId },
          data: { lastSeenAt: new Date(0) },
        });
        expect(await answer('waiting')).toEqual({ isAccepted: false });
      });

      it('carries one answer back until the computer closes it', async () => {
        await ask('p1');
        await ask('p1');
        expect(await shown()).toEqual([
          {
            command: 'bun test',
            decision: null,
            requiresSignIn: false,
            isAllowableRemotely: true,
            kind: 'execute',
            requestId: 'p1',
            title: 'Run the tests',
          },
        ]);
        expect(await answers()).toEqual([]);

        const results = await Promise.all([
          answer('p1'),
          answer('p1', 'deny'),
          answer('p1'),
        ]);
        expect(results.filter(({ isAccepted }) => isAccepted)).toHaveLength(1);
        const { decision } = await read('p1');
        const expected = [{ decision, requestId: 'p1', turnId: 'running' }];
        expect(await answers()).toEqual(expected);
        expect(await answers()).toEqual(expected);

        await permissions.close({ ...computer, credential }, 'p1');
        expect(await answers()).toEqual([]);
        expect(await shown()).toEqual([]);
        expect(await read('p1')).toMatchObject({ command: null, title: '' });
        expect(await answer('p1')).toEqual({ isAccepted: false });
      });

      it('never allows from here what cannot be shown whole', async () => {
        await ask('p1', { isAllowableRemotely: false });

        await expect(answer('p1')).rejects.toThrow('only be allowed at the');
        expect(await answers()).toEqual([]);
        expect(await answer('p1', 'deny')).toEqual({ isAccepted: true });
      });

      it('asks for and is answered by the owner only', async () => {
        await ask('p1');
        const colleague = {
          organizationId: member.organizationId,
          userId: (await createUser()).id,
        };
        const otherOrg = await createMember();
        for (const other of [
          { ...colleague, sessionId: (await signInOnWeb(colleague.userId)).id },
          { ...browser, organizationId: otherOrg.organizationId },
        ]) {
          await expect(answer('p1', 'allow-once', other)).rejects.toThrow(
            'not found',
          );
          await expect(
            permissions.open(
              { ...other, credential },
              {
                command: null,
                isAllowableRemotely: true,
                kind: 'execute',
                requestId: 'theirs',
                threadId,
                title: 'Theirs',
                turnId: 'running',
              },
            ),
          ).rejects.toThrow('Remote control is off');
          await expect(
            permissions.close({ ...other, credential }, 'p1'),
          ).rejects.toThrow('Remote control is off');
        }
        expect(await shown()).toHaveLength(1);
      });

      it('refuses to ask in a thread of another organization', async () => {
        const { computer: other } = await setUpComputer(await createMember());
        const session = await devices.openRemoteControl(other, {
          deviceName: 'Mac',
          installKey: randomUUID(),
          isTurningOn: true,
        });
        if (!session.isOn) throw new Error('Remote control is off');
        await expect(
          permissions.open(
            { ...other, credential: session.credential },
            {
              command: null,
              isAllowableRemotely: true,
              kind: 'execute',
              requestId: 'theirs',
              threadId,
              title: 'Theirs',
              turnId: 'running',
            },
          ),
        ).rejects.toThrow('not found');
        expect(
          await database().agentPermissionRequest.count({
            where: { threadId },
          }),
        ).toBe(0);
      });

      it('belongs to the turn that runs', async () => {
        await expect(ask('p1', { turnId: 'other' })).rejects.toThrow(
          'not found',
        );
        await ask('p2');
        await claims.moveToCloud(threadId, member.organizationId);

        expect(await answer('p2')).toEqual({ isAccepted: false });
        await expect(ask('p3')).rejects.toThrow('not found');
      });

      it('takes no answer after it ran out', async () => {
        await ask('p1');
        await database().agentPermissionRequest.updateMany({
          data: { expiresAt: new Date(0) },
          where: { deviceId },
        });

        expect(await shown()).toEqual([]);
        expect(await answer('p1')).toEqual({ isAccepted: false });
        await open(false);
        expect(await read('p1')).toMatchObject({
          command: null,
          status: 'closed',
        });
      });

      it('ends with remote control', async () => {
        await ask('p1');
        await answer('p1');
        await devices.turnOffRemoteControl(member, deviceId);

        expect(await shown()).toEqual([]);
        expect(await read('p1')).toMatchObject({
          command: null,
          decision: null,
          status: 'closed',
        });
        await expect(ask('p2')).rejects.toThrow('Remote control is off');
      });
    });
  },
);
