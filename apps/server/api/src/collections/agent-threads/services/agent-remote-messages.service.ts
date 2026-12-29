import type { AgentMember } from '@api/collections/agent-threads/interfaces/agent-device.interface';
import { AgentComputerAccessService } from '@api/collections/agent-threads/services/agent-computer-access.service';
import { toAgentDevice } from '@api/collections/agent-threads/services/agent-devices.service';
import { AgentPermissionRequestsService } from '@api/collections/agent-threads/services/agent-permission-requests.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { AgentThreadStatus } from '@genfeedai/contracts';
import {
  AGENT_REMOTE_MESSAGE_REFUSALS,
  AGENT_REMOTE_MESSAGE_TTL_MS,
  type AgentRemoteMessageRefusal,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants';
import type {
  IAgentRemoteMessageState,
  IAgentThreadComputer,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const OPEN = { in: ['waiting', 'taken'] };

const refused = (
  refusal: AgentRemoteMessageRefusal,
): IAgentRemoteMessageState => ({ refusal, status: 'refused' });

/**
 * Messages a thread's owner sends from another client to the computer the
 * thread runs on (#14336). Nothing waits for long and nothing moves by itself:
 * a message its computer does not pick up is given back to the member.
 */
@Traced()
@Injectable()
export class AgentRemoteMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionRequests: AgentPermissionRequestsService,
    private readonly access: AgentComputerAccessService,
  ) {}

  async getComputer(
    member: AgentMember,
    threadId: string,
  ): Promise<IAgentThreadComputer> {
    const { device } = await this.findThread(member, threadId);
    return {
      computer: device && toAgentDevice(device),
      permissionRequests: device?.remoteControlAt
        ? await this.permissionRequests.list(member, threadId, device.id)
        : [],
    };
  }

  /** The same `turnId` sent twice is one message. */
  async send(
    member: AgentMember,
    threadId: string,
    input: { message: string; turnId: string },
  ): Promise<IAgentRemoteMessageState> {
    const { organizationId, userId } = member;
    const { turnId } = input;
    const { device, isArchived, runtimeKey } = await this.findThread(
      member,
      threadId,
    );
    await this.expire(organizationId, threadId);
    const sent = await this.read(organizationId, threadId, turnId);
    if (sent) return sent;

    if (!device || isArchived || !isAgentExternalRuntimeKey(runtimeKey)) {
      return refused('failed');
    }
    const { isOnline, isRemoteControlOn } = toAgentDevice(device);
    if (!isRemoteControlOn) return refused('off');
    if (!isOnline) return refused('offline');
    const scope = await this.access.threads(member, device.remoteApiKeyId);
    if (
      !scope ||
      !(await this.prisma.agentThread.findFirst({
        where: scopedWhere(organizationId, {
          AND: [scope],
          executionDeviceId: device.id,
          id: threadId,
          userId,
        }),
        select: { id: true },
      }))
    )
      return refused('off');
    if (await this.isBusy(organizationId, threadId)) return refused('busy');

    await this.prisma.agentDeviceCommand.createMany({
      data: [
        {
          deviceId: device.id,
          expiresAt: new Date(Date.now() + AGENT_REMOTE_MESSAGE_TTL_MS),
          message: input.message,
          organizationId,
          threadId,
          turnId,
          userId,
        },
      ],
      skipDuplicates: true,
    });
    return { status: 'waiting' };
  }

  async getState(
    member: AgentMember,
    threadId: string,
    turnId: string,
  ): Promise<IAgentRemoteMessageState> {
    await this.findThread(member, threadId);
    await this.expire(member.organizationId, threadId);
    const state = await this.read(member.organizationId, threadId, turnId);
    if (!state) throw new NotFoundException('Message', turnId);
    return state;
  }

  /** The computer could not start the turn. One that did start keeps going. */
  async refuse(
    member: AgentMember,
    threadId: string,
    turnId: string,
  ): Promise<void> {
    await this.findThread(member, threadId);
    // sql-risk-audit: ignore bulk-write-tenant-review -- The open message of one thread, scoped by its organization.
    await this.prisma.agentDeviceCommand.updateMany({
      data: { message: '', refusal: 'failed', status: 'refused' },
      where: {
        organizationId: member.organizationId,
        status: 'taken',
        threadId,
        turnId,
      },
    });
  }

  /** The member's own thread, and its computer when that is theirs too. */
  private async findThread(
    { organizationId, userId }: AgentMember,
    threadId: string,
  ) {
    const thread = await this.prisma.agentThread.findFirst({
      select: { executionDevice: true, runtimeKey: true, status: true },
      where: scopedWhere(organizationId, { id: threadId, userId }),
    });
    if (!thread) throw new NotFoundException('Thread', threadId);
    const device = thread.executionDevice;
    return {
      device:
        device && device.userId === userId && !device.isDeleted ? device : null,
      isArchived: thread.status === AgentThreadStatus.ARCHIVED,
      runtimeKey: thread.runtimeKey,
    };
  }

  private async isBusy(
    organizationId: string,
    threadId: string,
  ): Promise<boolean> {
    const [turn, message] = await Promise.all([
      this.prisma.agentTurnClaim.findFirst({
        select: { threadId: true },
        where: {
          expiresAt: { gt: new Date() },
          organizationId,
          threadId,
          turnId: { not: null },
        },
      }),
      this.prisma.agentDeviceCommand.findFirst({
        select: { id: true },
        where: { organizationId, status: OPEN, threadId },
      }),
    ]);
    return Boolean(turn ?? message);
  }

  /** Gives back what its computer never collected or never started. */
  private async expire(
    organizationId: string,
    threadId: string,
  ): Promise<void> {
    const expiresAt = { lte: new Date() };
    // sql-risk-audit: ignore bulk-write-tenant-review -- The open message of one thread, scoped by its organization.
    await this.prisma.agentDeviceCommand.updateMany({
      data: { message: '', refusal: 'offline', status: 'refused' },
      where: { expiresAt, organizationId, status: 'waiting', threadId },
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- The open message of one thread, scoped by its organization.
    await this.prisma.agentDeviceCommand.updateMany({
      data: { message: '', refusal: 'failed', status: 'refused' },
      where: {
        expiresAt,
        organizationId,
        status: { in: ['taken', 'held'] },
        threadId,
      },
    });
  }

  private async read(
    organizationId: string,
    threadId: string,
    turnId: string,
  ): Promise<IAgentRemoteMessageState | null> {
    const command = await this.prisma.agentDeviceCommand.findFirst({
      select: { refusal: true, status: true },
      where: { organizationId, threadId, turnId },
    });
    if (!command) return null;
    if (command.status === 'started') return { status: 'started' };
    if (command.status !== 'refused') return { status: 'waiting' };
    return refused(
      AGENT_REMOTE_MESSAGE_REFUSALS.find((key) => key === command.refusal) ??
        'failed',
    );
  }
}
