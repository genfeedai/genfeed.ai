import type { AgentMember } from '@api/collections/agent-threads/interfaces/agent-device.interface';
import { AgentDevicesService } from '@api/collections/agent-threads/services/agent-devices.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  AGENT_PERMISSION_DECISIONS,
  AGENT_PERMISSION_REQUEST_TTL_MS,
  type AgentPermissionDecision,
} from '@genfeedai/contracts/constants';
import type {
  IAgentPermissionAnswerResult,
  IAgentPermissionRequest,
  IAgentPermissionRequestInput,
} from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

/** What a closed request keeps: that it was asked, not what. */
const CLOSED = { command: null, status: 'closed', title: '' };

/** The computer that asks, by its short-lived credential. */
type AskingComputer = AgentMember & { credential: string };

/**
 * What a local agent asks before it runs something on its owner's computer,
 * answered from another client (#14336).
 *
 * The computer keeps the last word: it alone runs the command, it takes an
 * answer once and only for a request it still holds, and an answer from here
 * covers that one request. Nothing is asked here while remote control is off.
 */
@Traced()
@Injectable()
export class AgentPermissionRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly devices: AgentDevicesService,
  ) {}

  /** The computer asks. It must be running the turn it asks for. */
  async open(
    computer: AskingComputer,
    input: IAgentPermissionRequestInput,
  ): Promise<void> {
    const { organizationId, userId } = computer;
    const deviceId = await this.requireDevice(computer);
    const { threadId, turnId } = input;
    const thread = await this.prisma.agentThread.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, {
        executionDeviceId: deviceId,
        id: threadId,
        userId,
      }),
    });
    const runningTurnId =
      thread &&
      (await this.findRunningTurn(organizationId, threadId, deviceId));
    if (runningTurnId !== turnId) throw new NotFoundException('Turn', turnId);

    await this.prisma.agentPermissionRequest.createMany({
      data: [
        {
          command: input.command,
          deviceId,
          expiresAt: new Date(Date.now() + AGENT_PERMISSION_REQUEST_TTL_MS),
          isAllowableRemotely: input.isAllowableRemotely,
          kind: input.kind,
          organizationId,
          requestId: input.requestId,
          threadId,
          title: input.title,
          turnId,
          userId,
        },
      ],
      skipDuplicates: true,
    });
  }

  /** The computer no longer waits: answered, timed out, or the turn ended. */
  async close(computer: AskingComputer, requestId: string): Promise<void> {
    const deviceId = await this.requireDevice(computer);
    // sql-risk-audit: ignore bulk-write-tenant-review -- One request of one computer, scoped by its organization.
    await this.prisma.agentPermissionRequest.updateMany({
      data: CLOSED,
      where: { deviceId, organizationId: computer.organizationId, requestId },
    });
  }

  /** What the turn running on this computer asks right now. */
  async list(
    { organizationId, userId }: AgentMember,
    threadId: string,
    deviceId: string,
  ): Promise<IAgentPermissionRequest[]> {
    const turnId = await this.findRunningTurn(
      organizationId,
      threadId,
      deviceId,
    );
    if (!turnId) return [];
    const requests = await this.prisma.agentPermissionRequest.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        command: true,
        decision: true,
        isAllowableRemotely: true,
        kind: true,
        requestId: true,
        title: true,
      },
      take: 20,
      where: {
        deviceId,
        expiresAt: { gt: new Date() },
        organizationId,
        status: { in: ['open', 'answered'] },
        threadId,
        turnId,
        userId,
      },
    });
    return requests.map((request) => ({
      ...request,
      decision:
        AGENT_PERMISSION_DECISIONS.find((key) => key === request.decision) ??
        null,
    }));
  }

  /** The member's first answer counts; the computer collects it. */
  async answer(
    { organizationId, userId }: AgentMember,
    threadId: string,
    requestId: string,
    decision: AgentPermissionDecision,
  ): Promise<IAgentPermissionAnswerResult> {
    const thread = await this.prisma.agentThread.findFirst({
      select: { executionDevice: true },
      where: scopedWhere(organizationId, { id: threadId, userId }),
    });
    if (!thread) throw new NotFoundException('Thread', threadId);
    const device = thread.executionDevice;
    if (
      !device ||
      device.userId !== userId ||
      device.isDeleted ||
      !device.remoteControlAt
    ) {
      return { isAccepted: false };
    }
    const turnId = await this.findRunningTurn(
      organizationId,
      threadId,
      device.id,
    );
    if (!turnId) return { isAccepted: false };

    const request = await this.prisma.agentPermissionRequest.findFirst({
      select: { id: true, isAllowableRemotely: true },
      where: {
        deviceId: device.id,
        organizationId,
        requestId,
        threadId,
        turnId,
      },
    });
    if (!request) return { isAccepted: false };
    if (decision === 'allow-once' && !request.isAllowableRemotely) {
      throw new BadRequestException(
        'This can only be allowed at the computer.',
      );
    }
    // sql-risk-audit: ignore bulk-write-tenant-review -- One request of one thread, scoped by its organization.
    const { count } = await this.prisma.agentPermissionRequest.updateMany({
      data: { decision, status: 'answered' },
      where: {
        expiresAt: { gt: new Date() },
        id: request.id,
        organizationId,
        status: 'open',
        userId,
      },
    });
    return { isAccepted: count > 0 };
  }

  private async requireDevice(computer: AskingComputer): Promise<string> {
    const device = await this.devices.findConnected(
      computer,
      computer.credential,
    );
    if (!device) throw new ForbiddenException('Remote control is off.');
    return device.id;
  }

  private async findRunningTurn(
    organizationId: string,
    threadId: string,
    deviceId: string,
  ): Promise<string | null> {
    const claim = await this.prisma.agentTurnClaim.findFirst({
      select: { turnId: true },
      where: {
        deviceId,
        expiresAt: { gt: new Date() },
        organizationId,
        threadId,
      },
    });
    return claim?.turnId ?? null;
  }
}
