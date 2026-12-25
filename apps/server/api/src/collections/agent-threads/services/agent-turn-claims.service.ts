import type {
  AgentLocalTurnStart,
  AgentTurnClaimHandle,
} from '@api/collections/agent-threads/interfaces/agent-turn-claim.interface';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { AgentThreadStatus } from '@genfeedai/contracts';
import {
  AGENT_DEVICE_REMOVED_CODE,
  AGENT_THREAD_ON_OTHER_COMPUTER_CODE,
  AGENT_TURN_CLAIM_RENEW_MS,
  AGENT_TURN_CLAIM_TTL_MS,
} from '@genfeedai/contracts/constants';
import type { IAgentLocalTurnState } from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

const NEVER = new Date(0);
/** As long as a saved reply may be. Text past it waits for the saved reply. */
const MAX_LIVE_TEXT = 200_000;
/** What a turn leaves on the row for the one after it: nothing. */
const NO_LIVE_VIEW = {
  apiKeyId: null,
  liveSequence: 0,
  liveText: '',
  stopRequestedAt: null,
};
const HOSTED_POLL_MS = 1_000;
/** Longer than any local turn may run, so a cloud turn outwaits one. */
const HOSTED_WAIT_MS = 20 * 60_000;

/**
 * Which one turn a thread runs, and on which computer (#14336).
 *
 * Every change of holder is one conditional update that either wins or does
 * nothing, and raises the fence. A computer that slept past its expiry can
 * renew while nobody else took the thread; after that its fence is old and
 * nothing it sends changes the thread. The claim row is always written before
 * the thread row, so two writers never wait for each other.
 */
@Traced()
@Injectable()
export class AgentTurnClaimsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Starts a turn on a computer, registering it on first use, and makes that
   * computer the thread's owner.
   * Refused while another turn runs. Another computer that owns the thread
   * keeps it unless the member chose to continue here.
   */
  async startLocal(
    input: AgentLocalTurnStart,
  ): Promise<AgentTurnClaimHandle & { deviceId: string }> {
    const { organizationId, threadId, turnId, userId } = input;
    const deviceId = await this.registerDevice(input);
    return this.prisma.$transaction(async (tx) => {
      const claim = await this.take(tx, {
        apiKeyId: input.apiKeyId,
        deviceId,
        organizationId,
        threadId,
        turnId,
      });
      if (!claim) {
        throw new ConflictException(
          'This conversation is already running a turn. Wait for it to finish or stop it first.',
        );
      }
      const owned = await tx.agentThread.updateMany({
        data: { executionDeviceId: deviceId },
        where: scopedWhere(organizationId, {
          id: threadId,
          ...(input.isContinuedHere
            ? {}
            : {
                OR: [
                  { executionDeviceId: null },
                  { executionDeviceId: deviceId },
                  { executionDevice: { isDeleted: true } },
                ],
              }),
          status: { not: AgentThreadStatus.ARCHIVED },
          userId,
        }),
      });
      if (owned.count === 0) {
        throw new ConflictException({
          code: AGENT_THREAD_ON_OTHER_COMPUTER_CODE,
          message:
            'This conversation runs on another computer. Continue it there, or choose to continue here.',
        });
      }
      await this.startCommand(tx, claim);
      return { ...claim, deviceId };
    });
  }

  /**
   * Ties the turn to the message it answers, when the member sent that from
   * another client. One they stopped meanwhile must not start. The row is
   * written before it is read, so Stop either comes first or waits and finds
   * the turn running.
   */
  private async startCommand(
    tx: Pick<Prisma.TransactionClient, 'agentDeviceCommand'>,
    { organizationId, threadId, turnId }: AgentTurnClaimHandle,
  ): Promise<void> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- One row, named by its unique thread and turn with its organization.
    await tx.agentDeviceCommand.updateMany({
      data: { expiresAt: this.expiry(), message: '', status: 'held' },
      where: { organizationId, status: 'taken', threadId, turnId },
    });
    const command = await tx.agentDeviceCommand.findFirst({
      select: { status: true },
      where: { organizationId, threadId, turnId },
    });
    if (command && command.status === 'refused') {
      throw new ConflictException(
        'This message was stopped before it started.',
      );
    }
  }

  /** The member's own row for this installation. A removed one stays removed. */
  private async registerDevice(input: AgentLocalTurnStart): Promise<string> {
    const { deviceName, installKey, organizationId, userId } = input;
    await this.prisma.agentDevice.createMany({
      data: [{ installKey, name: deviceName, organizationId, userId }],
      skipDuplicates: true,
    });
    const [device] = await this.prisma.agentDevice.updateManyAndReturn({
      data: { lastSeenAt: new Date() },
      select: { id: true },
      where: scopedWhere(organizationId, { installKey, userId }),
    });
    if (!device) {
      throw new ForbiddenException({
        code: AGENT_DEVICE_REMOVED_CODE,
        message: 'This computer was removed from Genfeed.',
      });
    }
    return device.id;
  }

  /**
   * Settles the message a turn answers: it is on its way, or it ended before
   * it did anything and goes back to the member.
   */
  async settleCommand(
    { organizationId, threadId, turnId }: AgentTurnClaimHandle,
    status: 'refused' | 'started',
  ): Promise<void> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- One row, named by its unique thread and turn with its organization.
    await this.prisma.agentDeviceCommand.updateMany({
      data: status === 'refused' ? { refusal: 'failed', status } : { status },
      where: { organizationId, status: 'held', threadId, turnId },
    });
  }

  async assertOwner(
    threadId: string,
    organizationId: string,
    userId: string,
  ): Promise<void> {
    const thread = await this.prisma.agentThread.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { id: threadId, userId }),
    });
    if (!thread) throw new NotFoundException('Thread', threadId);
  }

  /** Keeps a turn's hold, and says whether the member asked it to stop. */
  async renew(claim: AgentTurnClaimHandle): Promise<IAgentLocalTurnState> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- One row, named by its primary key with its organization.
    const [renewed] = await this.prisma.agentTurnClaim.updateManyAndReturn({
      data: { expiresAt: this.expiry() },
      select: { stopRequestedAt: true },
      where: { ...claim, organizationId: claim.organizationId },
    });
    return {
      isHeld: Boolean(renewed),
      isStopRequested: Boolean(renewed?.stopRequestedAt),
    };
  }

  /**
   * Takes one batch of a running turn's text and renews its hold. `added` says
   * where the text goes in the reply so far; it is null for a batch that was
   * already taken and for a turn that lost its hold, which publish nothing.
   */
  async recordLive(
    claim: AgentTurnClaimHandle,
    batch: { sequence: number; text: string },
  ): Promise<
    IAgentLocalTurnState & { added: { offset: number; text: string } | null }
  > {
    const row = await this.prisma.agentTurnClaim.findFirst({
      select: { liveSequence: true, liveText: true },
      where: { ...claim, organizationId: claim.organizationId },
    });
    if (!row || batch.sequence <= row.liveSequence) {
      return { ...(await this.renew(claim)), added: null };
    }
    const offset = row.liveText.length;
    const text = batch.text.slice(0, MAX_LIVE_TEXT - offset);
    // sql-risk-audit: ignore bulk-write-tenant-review -- One row, named by its primary key with its organization.
    const [taken] = await this.prisma.agentTurnClaim.updateManyAndReturn({
      data: {
        expiresAt: this.expiry(),
        liveSequence: batch.sequence,
        liveText: row.liveText + text,
      },
      select: { stopRequestedAt: true },
      where: {
        ...claim,
        liveSequence: row.liveSequence,
        organizationId: claim.organizationId,
      },
    });
    return taken
      ? {
          added: { offset, text },
          isHeld: true,
          isStopRequested: Boolean(taken.stopRequestedAt),
        }
      : { ...(await this.renew(claim)), added: null };
  }

  /**
   * Asks the computer running a turn to stop it. `ended` means the computer had
   * gone quiet, so its hold ended here and it cannot pick the turn up again.
   * `idle` means the turn was already over.
   */
  async requestStop(turn: {
    organizationId: string;
    threadId: string;
    turnId: string;
  }): Promise<'asked' | 'ended' | 'idle'> {
    const { organizationId, threadId, turnId } = turn;
    // A message that has not started a turn yet never will.
    // sql-risk-audit: ignore bulk-write-tenant-review -- One row, named by its unique thread and turn with its organization.
    await this.prisma.agentDeviceCommand.updateMany({
      data: { message: '', refusal: 'stopped', status: 'refused' },
      where: {
        organizationId,
        status: { in: ['waiting', 'taken'] },
        threadId,
        turnId,
      },
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- One row, named by its primary key with its organization.
    const asked = await this.prisma.agentTurnClaim.updateMany({
      data: { stopRequestedAt: new Date() },
      where: {
        deviceId: { not: null },
        expiresAt: { gt: new Date() },
        organizationId,
        threadId,
        turnId,
      },
    });
    if (asked.count === 1) return 'asked';
    // sql-risk-audit: ignore bulk-write-tenant-review -- One row, named by its primary key with its organization.
    const ended = await this.prisma.agentTurnClaim.updateMany({
      data: {
        ...NO_LIVE_VIEW,
        deviceId: null,
        expiresAt: NEVER,
        fence: { increment: 1 },
        turnId: null,
      },
      where: {
        deviceId: { not: null },
        expiresAt: { lte: new Date() },
        organizationId,
        threadId,
        turnId,
      },
    });
    return ended.count === 1 ? 'ended' : 'idle';
  }

  /** Ends a local turn that has nothing to save. */
  async releaseLocal(
    claim: AgentTurnClaimHandle,
  ): Promise<{ hadLiveView: boolean; isReleased: boolean }> {
    const row = await this.prisma.agentTurnClaim.findFirst({
      select: { liveSequence: true },
      where: { ...claim, organizationId: claim.organizationId },
    });
    const isReleased = await this.release(claim);
    if (isReleased) await this.settleCommand(claim, 'refused');
    return {
      hadLiveView: Boolean(row && row.liveSequence > 0),
      isReleased,
    };
  }

  async release(claim: AgentTurnClaimHandle): Promise<boolean> {
    return this.end(this.prisma, claim);
  }

  /**
   * Ends a local turn and applies what it changes on the thread, together. A
   * turn that lost its hold changes nothing and gets null.
   */
  async finishLocal(
    claim: AgentTurnClaimHandle,
    data: Prisma.AgentThreadUncheckedUpdateManyInput,
  ): Promise<boolean> {
    await this.settleCommand(claim, 'started');
    return this.prisma.$transaction(async (tx) => {
      if (!(await this.end(tx, claim))) return false;
      await tx.agentThread.updateMany({
        data,
        where: scopedWhere(claim.organizationId, { id: claim.threadId }),
      });
      return true;
    });
  }

  /** Gives the thread to the cloud. A turn still running locally loses its hold. */
  async moveToCloud(threadId: string, organizationId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      // sql-risk-audit: ignore bulk-write-tenant-review -- One row, named by its primary key with its organization.
      await tx.agentTurnClaim.updateMany({
        data: {
          ...NO_LIVE_VIEW,
          deviceId: null,
          expiresAt: NEVER,
          fence: { increment: 1 },
          turnId: null,
        },
        where: { deviceId: { not: null }, organizationId, threadId },
      });
      await tx.agentThread.updateMany({
        data: { executionDeviceId: null },
        where: scopedWhere(organizationId, { id: threadId }),
      });
    });
  }

  /** Refuses a cloud turn while a computer runs one in the thread. */
  async assertNotRunningLocally(
    threadId: string,
    organizationId: string,
  ): Promise<void> {
    const running = await this.prisma.agentTurnClaim.findFirst({
      select: { threadId: true },
      where: {
        deviceId: { not: null },
        expiresAt: { gt: new Date() },
        organizationId,
        threadId,
        turnId: { not: null },
      },
    });
    if (running) {
      throw new ConflictException(
        'This conversation is running on a computer. Wait for the reply or stop it first.',
      );
    }
  }

  /**
   * Runs a cloud turn once the thread is free, and holds the thread while it
   * runs. Cloud turns of one thread already queue in their process; this also
   * keeps them apart from other processes and from local turns.
   */
  async runHosted<T>(
    input: { organizationId: string; threadId: string; turnId: string },
    task: () => Promise<T>,
  ): Promise<T> {
    const deadline = Date.now() + HOSTED_WAIT_MS;
    let claim = await this.startHosted(input);
    while (!claim) {
      if (Date.now() > deadline) {
        throw new ConflictException(
          'This conversation stayed busy for too long. Send the message again.',
        );
      }
      await new Promise((resolve) => setTimeout(resolve, HOSTED_POLL_MS));
      claim = await this.startHosted(input);
    }
    const held = claim;
    // A missed renewal is made up by the next one, well inside the hold.
    const timer = setInterval(
      () => void this.renew(held).catch(() => undefined),
      AGENT_TURN_CLAIM_RENEW_MS,
    );
    try {
      return await task();
    } finally {
      clearInterval(timer);
      // An unreleased hold runs out by itself; the turn's result must not fail.
      await this.release(held).catch(() => undefined);
    }
  }

  /** Takes the thread for a cloud turn, or null while another turn holds it. */
  startHosted(input: {
    organizationId: string;
    threadId: string;
    turnId: string;
  }): Promise<AgentTurnClaimHandle | null> {
    return this.take(this.prisma, { ...input, deviceId: null });
  }

  private async take(
    db: Pick<Prisma.TransactionClient, 'agentTurnClaim'>,
    input: {
      apiKeyId?: string;
      deviceId: string | null;
      organizationId: string;
      threadId: string;
      turnId: string;
    },
  ): Promise<AgentTurnClaimHandle | null> {
    const { deviceId, organizationId, threadId, turnId } = input;
    await db.agentTurnClaim.createMany({
      data: [{ expiresAt: NEVER, organizationId, threadId }],
      skipDuplicates: true,
    });
    // sql-risk-audit: ignore bulk-write-tenant-review -- One row, named by its primary key with its organization.
    const [taken] = await db.agentTurnClaim.updateManyAndReturn({
      data: {
        ...NO_LIVE_VIEW,
        apiKeyId: input.apiKeyId ?? null,
        deviceId,
        expiresAt: this.expiry(),
        fence: { increment: 1 },
        turnId,
      },
      select: { fence: true },
      where: {
        OR: [
          { turnId: null },
          { expiresAt: { lt: new Date() } },
          // The same turn asking again, after a lost response or a retry.
          { deviceId, turnId },
        ],
        organizationId,
        threadId,
      },
    });
    return taken
      ? { fence: taken.fence, organizationId, threadId, turnId }
      : null;
  }

  private async end(
    db: Pick<Prisma.TransactionClient, 'agentTurnClaim'>,
    claim: AgentTurnClaimHandle,
  ): Promise<boolean> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- One row, named by its primary key with its organization.
    const ended = await db.agentTurnClaim.updateMany({
      data: {
        ...NO_LIVE_VIEW,
        deviceId: null,
        expiresAt: NEVER,
        turnId: null,
      },
      where: { ...claim, organizationId: claim.organizationId },
    });
    return ended.count === 1;
  }

  private expiry(): Date {
    return new Date(Date.now() + AGENT_TURN_CLAIM_TTL_MS);
  }
}
