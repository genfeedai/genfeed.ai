import type { AgentMember } from '@api/collections/agent-threads/interfaces/agent-device.interface';
import {
  AgentComputerAccessService,
  runningComputerTurn,
} from '@api/collections/agent-threads/services/agent-computer-access.service';
import { AgentDevicesService } from '@api/collections/agent-threads/services/agent-devices.service';
import {
  approvalHash,
  needsRecentSignIn,
  operationFields,
} from '@api/collections/agent-threads/utils/agent-permission-policy';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  AGENT_DEVICE_ONLINE_MS,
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

const RECENT_SIGN_IN_MS = 10 * 60_000;

/** What a closed request keeps: that it was asked, not what. */
const CLOSED = {
  approvedRequestHash: null,
  command: null,
  status: 'closed',
  title: '',
};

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
    private readonly access: AgentComputerAccessService,
  ) {}

  /** The computer asks. It must be running the turn it asks for. */
  async open(
    computer: AskingComputer,
    input: IAgentPermissionRequestInput,
  ): Promise<void> {
    const { organizationId, userId } = computer;
    const deviceId = await this.requireDevice(computer);
    const { threadId, turnId } = input;
    const runningTurnId = await this.findRunningTurn(
      computer,
      threadId,
      deviceId,
    );
    if (runningTurnId !== turnId) throw new NotFoundException('Turn', turnId);

    const { command, kind, title, isAllowableRemotely, requestId } = input;
    const operation = {
      command,
      kind,
      title,
      isAllowableRemotely,
      threadId,
      turnId,
    };
    const created = await this.prisma.agentPermissionRequest.createMany({
      data: [
        {
          ...operation,
          deviceId,
          organizationId,
          requestId,
          expiresAt: new Date(Date.now() + AGENT_PERMISSION_REQUEST_TTL_MS),
          userId,
        },
      ],
      skipDuplicates: true,
    });
    if (!created.count) {
      // A retry is idempotent only for the same operation. Retire a reused
      // request id so its earlier decision cannot authorize a different call.
      const identity = { deviceId, organizationId, userId, requestId };
      const previous = await this.prisma.agentPermissionRequest.findFirst({
        select: { ...operationFields, id: true, threadId: true, turnId: true },
        where: identity,
      });
      if (
        previous &&
        approvalHash({ ...identity, ...previous }) !==
          approvalHash({ ...identity, ...operation, id: previous.id })
      ) {
        // sql-risk-audit: ignore bulk-write-tenant-review -- One scoped device request.
        await this.prisma.agentPermissionRequest.updateMany({
          data: CLOSED,
          where: { ...identity, id: previous.id },
        });
      }
    }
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
    member: AgentMember,
    threadId: string,
    deviceId: string,
  ): Promise<IAgentPermissionRequest[]> {
    const { organizationId, userId } = member;
    const turnId = await this.findRunningTurn(
      { organizationId, userId },
      threadId,
      deviceId,
    );
    if (!turnId) return [];
    const requests = await this.prisma.agentPermissionRequest.findMany({
      orderBy: { createdAt: 'asc' },
      select: {
        ...operationFields,
        decision: true,
        requestId: true,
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
    const recent =
      requests.some(needsRecentSignIn) && (await this.signedInRecently(member));
    return requests.map((request) => ({
      ...request,
      requiresSignIn: !recent && needsRecentSignIn(request),
      decision:
        AGENT_PERMISSION_DECISIONS.find((key) => key === request.decision) ??
        null,
    }));
  }

  /** The member's first answer counts; the computer collects it. */
  async answer(
    member: AgentMember,
    threadId: string,
    requestId: string,
    decision: AgentPermissionDecision,
  ): Promise<IAgentPermissionAnswerResult> {
    const { organizationId, userId } = member;
    const thread = await this.prisma.agentThread.findFirst({
      select: { executionDeviceId: true },
      where: scopedWhere(organizationId, { id: threadId, userId }),
    });
    if (!thread) throw new NotFoundException('Thread', threadId);
    const deviceId = thread.executionDeviceId;
    if (!deviceId) return { isAccepted: false };
    const turnId = await this.findRunningTurn(
      { organizationId, userId },
      threadId,
      deviceId,
    );
    if (!turnId) return { isAccepted: false };

    const request = await this.prisma.agentPermissionRequest.findFirst({
      select: { id: true, ...operationFields },
      where: {
        deviceId,
        organizationId,
        userId,
        requestId,
        threadId,
        turnId,
        status: 'open',
        expiresAt: { gt: new Date() },
      },
    });
    if (!request) return { isAccepted: false };
    if (decision === 'allow-once' && !request.isAllowableRemotely) {
      throw new BadRequestException(
        'This can only be allowed at the computer.',
      );
    }
    const allowing = decision === 'allow-once';
    if (
      allowing &&
      needsRecentSignIn(request) &&
      !(await this.signedInRecently(member))
    ) {
      return { isAccepted: false, requiresSignIn: true };
    }
    const identity = {
      deviceId,
      organizationId,
      userId,
      requestId,
      threadId,
      turnId,
    };
    const approvedRequestHash = allowing
      ? approvalHash({ ...identity, ...request })
      : null;
    // sql-risk-audit: ignore bulk-write-tenant-review -- One request of one thread, scoped by its organization.
    const { count } = await this.prisma.agentPermissionRequest.updateMany({
      data: { decision, approvedRequestHash, status: 'answered' },
      where: {
        ...request,
        deviceId,
        organizationId,
        userId,
        requestId,
        threadId,
        turnId,
        expiresAt: { gt: new Date() },
        status: 'open',
      },
    });
    return { isAccepted: count > 0 };
  }

  // The server-issued session creation time survives cookie and JWT refresh.
  private async signedInRecently({
    userId,
    sessionId,
  }: AgentMember): Promise<boolean> {
    if (!sessionId) return false;
    const now = new Date();
    const session = await this.prisma.session.findFirst({
      where: {
        id: sessionId,
        userId,
        expiresAt: { gt: now },
        impersonatedBy: null,
        desktopApiKeyId: null,
      },
      select: { createdAt: true },
    });
    if (!session) return false;
    const age = now.getTime() - session.createdAt.getTime();
    return age >= 0 && age < RECENT_SIGN_IN_MS;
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
    member: AgentMember,
    threadId: string,
    deviceId: string,
  ): Promise<string | null> {
    const { organizationId, userId } = member;
    const device = await this.prisma.agentDevice.findFirst({
      select: { remoteApiKeyId: true },
      where: scopedWhere(organizationId, {
        id: deviceId,
        userId,
        remoteControlAt: { not: null },
        credentialExpiresAt: { gt: new Date() },
        lastSeenAt: { gt: new Date(Date.now() - AGENT_DEVICE_ONLINE_MS) },
      }),
    });
    const keyId = device?.remoteApiKeyId;
    if (!keyId || (member.apiKeyId && member.apiKeyId !== keyId)) return null;
    const scope = await this.access.threads(member, keyId);
    if (!scope) return null;
    const claim = await this.prisma.agentTurnClaim.findFirst({
      select: { turnId: true },
      where: {
        ...runningComputerTurn(organizationId, deviceId, keyId),
        organizationId,
        threadId,
        thread: { is: { AND: [scope], executionDeviceId: deviceId } },
      },
    });
    return claim?.turnId ?? null;
  }
}
