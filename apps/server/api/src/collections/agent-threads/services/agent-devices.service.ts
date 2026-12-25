import { createHash, randomBytes } from 'node:crypto';
import type { AgentMember } from '@api/collections/agent-threads/interfaces/agent-device.interface';
import {
  AgentComputerAccessService,
  runningComputerTurn,
} from '@api/collections/agent-threads/services/agent-computer-access.service';
import {
  approvalHash,
  operationFields,
} from '@api/collections/agent-threads/utils/agent-permission-policy';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { AgentThreadStatus } from '@genfeedai/contracts';
import {
  AGENT_DEVICE_CREDENTIAL_TTL_MS,
  AGENT_DEVICE_ONLINE_MS,
  AGENT_DEVICE_REMOVED_CODE,
  AGENT_PERMISSION_DECISIONS,
  AGENT_REMOTE_MESSAGE_TTL_MS,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants';
import type {
  IAgentDevice,
  IAgentDeviceCheckIn,
  IAgentPermissionAnswer,
  IAgentRemoteControlSession,
  IAgentRemoteControlSessionInput,
  IAgentRemoteMessage,
} from '@genfeedai/contracts/interfaces';
import type { AgentDevice, Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable } from '@nestjs/common';

/** Check-ins come every few seconds; the time is only written this often. */
const SEEN_WRITE_MS = 6_000;

const hash = (credential: string) =>
  createHash('sha256').update(credential).digest('hex');

export function toAgentDevice(
  device: Pick<
    AgentDevice,
    'createdAt' | 'id' | 'lastSeenAt' | 'name' | 'remoteControlAt'
  >,
): IAgentDevice {
  return {
    createdAt: device.createdAt.toISOString(),
    id: device.id,
    isOnline: device.lastSeenAt.getTime() > Date.now() - AGENT_DEVICE_ONLINE_MS,
    isRemoteControlOn: device.remoteControlAt !== null,
    lastSeenAt: device.lastSeenAt.toISOString(),
    name: device.name,
  };
}

/**
 * The computers a member runs local agents on, and the member's switch to let
 * their other clients send messages to one (#14336).
 *
 * The switch only goes on with the computer's own install key, which no answer
 * of this API contains, so it cannot be turned on from anywhere else. Messages
 * are handed to a short-lived credential on top of the member's sign-in.
 */
@Traced()
@Injectable()
export class AgentDevicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AgentComputerAccessService,
  ) {}

  async list({ organizationId, userId }: AgentMember): Promise<IAgentDevice[]> {
    const devices = await this.prisma.agentDevice.findMany({
      orderBy: { lastSeenAt: 'desc' },
      take: 50,
      where: scopedWhere(organizationId, { userId }),
    });
    return devices.map(toAgentDevice);
  }

  /** Turns remote control on, or renews the credential while it still is. */
  async openRemoteControl(
    member: AgentMember,
    { deviceName, installKey, isTurningOn }: IAgentRemoteControlSessionInput,
  ): Promise<IAgentRemoteControlSession> {
    const { apiKeyId, organizationId, userId } = member;
    if (!apiKeyId || !(await this.access.threads(member, apiKeyId)))
      throw new ForbiddenException('Desktop sign-in required.');
    const now = new Date();
    if (isTurningOn) {
      await this.prisma.agentDevice.createMany({
        data: [{ installKey, name: deviceName, organizationId, userId }],
        skipDuplicates: true,
      });
    }
    const credential = randomBytes(32).toString('base64url');
    const credentialExpiresAt = new Date(
      now.getTime() + AGENT_DEVICE_CREDENTIAL_TTL_MS,
    );
    const [device] = await this.prisma.agentDevice.updateManyAndReturn({
      data: {
        credentialExpiresAt,
        remoteApiKeyId: apiKeyId,
        credentialHash: hash(credential),
        lastSeenAt: now,
        ...(isTurningOn ? { remoteControlAt: now } : {}),
      },
      select: { id: true },
      where: scopedWhere(organizationId, {
        installKey,
        userId,
        ...(isTurningOn ? {} : { remoteControlAt: { not: null } }),
      }),
    });
    if (device) {
      // What a computer that quit in the middle of a turn never closed.
      // sql-risk-audit: ignore bulk-write-tenant-review -- The old requests of one computer, scoped by its organization.
      await this.prisma.agentPermissionRequest.updateMany({
        data: { command: null, status: 'closed', title: '' },
        where: {
          deviceId: device.id,
          expiresAt: { lte: now },
          organizationId,
          status: { in: ['open', 'answered'] },
        },
      });
      return {
        credential,
        deviceId: device.id,
        expiresAt: credentialExpiresAt.toISOString(),
        isOn: true,
      };
    }
    if (isTurningOn) {
      throw new ForbiddenException({
        code: AGENT_DEVICE_REMOVED_CODE,
        message: 'This computer was removed from Genfeed.',
      });
    }
    return { isOn: false };
  }

  /** Works from any client: it only takes a permission away. */
  async turnOffRemoteControl(
    member: AgentMember,
    deviceId: string,
  ): Promise<void> {
    await this.prisma.$transaction((tx) =>
      this.disconnect(tx, member, deviceId, {}),
    );
  }

  /**
   * Takes a computer off the member's list. What it runs is stopped, and it can
   * start nothing more until the member signs in on it again.
   */
  async remove(member: AgentMember, deviceId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await this.disconnect(tx, member, deviceId, { isDeleted: true });
      await tx.agentTurnClaim.updateMany({
        data: { stopRequestedAt: new Date() },
        where: { deviceId, organizationId: member.organizationId },
      });
    });
  }

  /** The computer holding this credential, while its switch is on. */
  async findConnected(
    { apiKeyId, organizationId, userId }: AgentMember,
    credential: string,
  ): Promise<Pick<AgentDevice, 'id' | 'lastSeenAt'> | null> {
    if (!apiKeyId) return null;
    return this.prisma.agentDevice.findFirst({
      select: { id: true, lastSeenAt: true },
      where: scopedWhere(organizationId, {
        credentialExpiresAt: { gt: new Date() },
        credentialHash: hash(credential),
        remoteApiKeyId: apiKeyId,
        remoteControlAt: { not: null },
        userId,
      }),
    });
  }

  /**
   * Hands a computer the messages waiting for it, each once, and the answers to
   * what it asked until it closes the request.
   */
  async checkIn(
    member: AgentMember,
    credential: string,
  ): Promise<IAgentDeviceCheckIn> {
    const { organizationId, userId } = member;
    const now = new Date();
    const device = await this.findConnected(member, credential);
    if (!device || !member.apiKeyId) return { isAccepted: false, messages: [] };
    const scope = await this.access.threads(member, member.apiKeyId);
    if (!scope) return { isAccepted: false, messages: [] };
    if (now.getTime() - device.lastSeenAt.getTime() > SEEN_WRITE_MS) {
      await this.prisma.agentDevice.updateMany({
        data: { lastSeenAt: now },
        where: scopedWhere(organizationId, { id: device.id }),
      });
    }

    const permissionAnswers = await this.readAnswers(
      member,
      device.id,
      member.apiKeyId,
      scope,
    );
    const taken = await this.prisma.agentDeviceCommand.updateManyAndReturn({
      data: {
        expiresAt: new Date(now.getTime() + AGENT_REMOTE_MESSAGE_TTL_MS),
        status: 'taken',
      },
      select: { message: true, threadId: true, turnId: true },
      where: {
        deviceId: device.id,
        expiresAt: { gt: now },
        organizationId,
        status: 'waiting',
        userId,
      },
    });
    if (taken.length === 0) {
      return { isAccepted: true, messages: [], permissionAnswers };
    }

    // Checked again here: the thread may have moved since the message was sent.
    const threads = await this.prisma.agentThread.findMany({
      select: { id: true, requestedModel: true, runtimeKey: true },
      where: scopedWhere(organizationId, {
        AND: [scope],
        executionDeviceId: device.id,
        id: { in: taken.map(({ threadId }) => threadId) },
        status: { not: AgentThreadStatus.ARCHIVED },
        userId,
      }),
    });
    const messages = taken.flatMap(
      ({ message, threadId, turnId }): IAgentRemoteMessage[] => {
        const thread = threads.find(({ id }) => id === threadId);
        return thread && isAgentExternalRuntimeKey(thread.runtimeKey)
          ? [
              {
                message,
                model: thread.requestedModel || null,
                runtimeKey: thread.runtimeKey,
                threadId,
                turnId,
              },
            ]
          : [];
      },
    );
    return { isAccepted: true, messages, permissionAnswers };
  }

  private async readAnswers(
    { organizationId, userId }: AgentMember,
    deviceId: string,
    apiKeyId: string,
    scope: Prisma.AgentThreadWhereInput,
  ): Promise<IAgentPermissionAnswer[]> {
    const answered = await this.prisma.agentPermissionRequest.findMany({
      select: {
        ...operationFields,
        approvedRequestHash: true,
        id: true,
        organizationId: true,
        userId: true,
        threadId: true,
        deviceId: true,
        decision: true,
        requestId: true,
        turnId: true,
        thread: { select: { turnClaim: { select: { turnId: true } } } },
      },
      take: 50,
      where: {
        deviceId,
        expiresAt: { gt: new Date() },
        organizationId,
        status: 'answered',
        thread: {
          is: {
            AND: [scope],
            executionDeviceId: deviceId,
            turnClaim: {
              is: runningComputerTurn(organizationId, deviceId, apiKeyId),
            },
          },
        },
        userId,
      },
    });
    return answered.flatMap((request) => {
      const { decision: stored, requestId, turnId, thread } = request;
      if (
        stored === 'allow-once' &&
        request.approvedRequestHash !== approvalHash(request)
      )
        return [];
      if (thread.turnClaim?.turnId !== turnId) return [];
      const decision = AGENT_PERMISSION_DECISIONS.find((key) => key === stored);
      return decision ? [{ decision, requestId, turnId }] : [];
    });
  }

  private async disconnect(
    tx: Prisma.TransactionClient,
    { organizationId, userId }: AgentMember,
    deviceId: string,
    data: { isDeleted?: true },
  ): Promise<void> {
    const changed = await tx.agentDevice.updateMany({
      data: {
        ...data,
        credentialExpiresAt: null,
        credentialHash: null,
        remoteControlAt: null,
        remoteApiKeyId: null,
      },
      where: scopedWhere(organizationId, { id: deviceId, userId }),
    });
    if (changed.count === 0) throw new NotFoundException('Computer', deviceId);
    // sql-risk-audit: ignore bulk-write-tenant-review -- The open messages of one computer, scoped by its organization.
    await tx.agentDeviceCommand.updateMany({
      data: { message: '', refusal: 'off', status: 'refused' },
      where: {
        deviceId,
        organizationId,
        status: { in: ['waiting', 'taken'] },
      },
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- The open requests of one computer, scoped by its organization.
    await tx.agentPermissionRequest.updateMany({
      data: { command: null, decision: null, status: 'closed', title: '' },
      where: {
        deviceId,
        organizationId,
        status: { in: ['open', 'answered'] },
      },
    });
  }
}
