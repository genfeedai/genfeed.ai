import { createHash, randomBytes } from 'node:crypto';
import type { AgentMember } from '@api/collections/agent-threads/interfaces/agent-device.interface';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { AgentThreadStatus } from '@genfeedai/contracts';
import {
  AGENT_DEVICE_CREDENTIAL_TTL_MS,
  AGENT_DEVICE_ONLINE_MS,
  AGENT_DEVICE_REMOVED_CODE,
  AGENT_REMOTE_MESSAGE_TTL_MS,
  isAgentRemoteRuntimeKey,
} from '@genfeedai/contracts/constants';
import type {
  IAgentDevice,
  IAgentDeviceCheckIn,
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
  constructor(private readonly prisma: PrismaService) {}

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
    { organizationId, userId }: AgentMember,
    { deviceName, installKey, isTurningOn }: IAgentRemoteControlSessionInput,
  ): Promise<IAgentRemoteControlSession> {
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

  /** Hands a computer the messages waiting for it. Each is handed out once. */
  async checkIn(
    { organizationId, userId }: AgentMember,
    credential: string,
  ): Promise<IAgentDeviceCheckIn> {
    const now = new Date();
    const device = await this.prisma.agentDevice.findFirst({
      select: { id: true, lastSeenAt: true },
      where: scopedWhere(organizationId, {
        credentialExpiresAt: { gt: now },
        credentialHash: hash(credential),
        remoteControlAt: { not: null },
        userId,
      }),
    });
    if (!device) return { isAccepted: false, messages: [] };
    if (now.getTime() - device.lastSeenAt.getTime() > SEEN_WRITE_MS) {
      await this.prisma.agentDevice.updateMany({
        data: { lastSeenAt: now },
        where: scopedWhere(organizationId, { id: device.id }),
      });
    }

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
    if (taken.length === 0) return { isAccepted: true, messages: [] };

    // Checked again here: the thread may have moved since the message was sent.
    const threads = await this.prisma.agentThread.findMany({
      select: { id: true, requestedModel: true, runtimeKey: true },
      where: scopedWhere(organizationId, {
        executionDeviceId: device.id,
        id: { in: taken.map(({ threadId }) => threadId) },
        status: { not: AgentThreadStatus.ARCHIVED },
        userId,
      }),
    });
    const messages = taken.flatMap(
      ({ message, threadId, turnId }): IAgentRemoteMessage[] => {
        const thread = threads.find(({ id }) => id === threadId);
        return thread && isAgentRemoteRuntimeKey(thread.runtimeKey)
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
    return { isAccepted: true, messages };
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
  }
}
