import { assertPlatformAvailable } from '@api/action-origin/youtube-app-only.policy';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { TargetExecutionState } from '@genfeedai/contracts';
import {
  type ClockTime,
  clockTimeMinutes,
  findNextFreeSlot,
  MAX_NEXT_SLOT_DAYS,
  type NextPostingSlot,
  normalizePostingTimes,
  resolvePostingTimezone,
} from '@genfeedai/contracts/api-types/contracts/credential-posting-times.contract';
import type { Prisma } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

type CredentialRow = {
  brandId: string | null;
  id: string;
  platform: string;
  postingTimes: Prisma.JsonValue;
};

export type CredentialSchedulingContext = {
  occupiedInstants: Date[];
  preferredTimes: ClockTime[];
  /** The brand's own timezone, or null when it has not set one. */
  timezone: string | null;
};

@Traced()
@Injectable()
export class CredentialPostingTimesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    organizationId: string,
    credentialId: string,
  ): Promise<ClockTime[]> {
    const credential = await this.requireCredential(
      organizationId,
      credentialId,
    );
    return normalizePostingTimes(credential.postingTimes);
  }

  async add(
    organizationId: string,
    credentialId: string,
    time: ClockTime,
  ): Promise<ClockTime[]> {
    const credential = await this.requireCredential(
      organizationId,
      credentialId,
    );
    const nextTimes = normalizePostingTimes([
      ...normalizePostingTimes(credential.postingTimes),
      time,
    ]);
    return this.persistTimes(organizationId, credential.id, nextTimes);
  }

  async remove(
    organizationId: string,
    credentialId: string,
    time: ClockTime,
  ): Promise<ClockTime[]> {
    const credential = await this.requireCredential(
      organizationId,
      credentialId,
    );
    const remaining = normalizePostingTimes(credential.postingTimes).filter(
      (entry) => clockTimeMinutes(entry) !== clockTimeMinutes(time),
    );
    return this.persistTimes(organizationId, credential.id, remaining);
  }

  async replace(
    organizationId: string,
    credentialId: string,
    times: ClockTime[],
  ): Promise<ClockTime[]> {
    const credential = await this.requireCredential(
      organizationId,
      credentialId,
    );
    return this.persistTimes(
      organizationId,
      credential.id,
      normalizePostingTimes(times),
    );
  }

  async findNextSlot(
    organizationId: string,
    credentialId: string,
    after?: string,
  ): Promise<NextPostingSlot> {
    const afterDate = after ? new Date(after) : new Date();
    if (Number.isNaN(afterDate.getTime())) {
      throw new BadRequestException('after must be a valid ISO-8601 instant.');
    }

    const { occupiedInstants, preferredTimes, timezone } =
      await this.getSchedulingContext(organizationId, credentialId, afterDate);
    return findNextFreeSlot({
      after: afterDate,
      occupiedInstants,
      preferredTimes,
      timezone: timezone ?? 'UTC',
    });
  }

  /** What an account already has planned, and when its owner likes to post. */
  async getSchedulingContext(
    organizationId: string,
    credentialId: string,
    after: Date,
  ): Promise<CredentialSchedulingContext> {
    const credential = await this.requireCredential(
      organizationId,
      credentialId,
    );
    const [timezone, occupiedInstants] = await Promise.all([
      this.resolveBrandTimezone(organizationId, credential.brandId),
      this.listOccupiedInstants({
        after,
        brandId: credential.brandId,
        credentialId: credential.id,
        organizationId,
      }),
    ]);

    return {
      occupiedInstants,
      preferredTimes: normalizePostingTimes(credential.postingTimes),
      timezone,
    };
  }

  private async requireCredential(
    organizationId: string,
    credentialId: string,
  ): Promise<CredentialRow> {
    const credential = (await this.prisma.credential.findFirst({
      select: {
        brandId: true,
        id: true,
        platform: true,
        postingTimes: true,
      },
      where: scopedWhere(organizationId, { id: credentialId }),
    })) as CredentialRow | null;
    if (!credential) {
      throw new NotFoundException('Credential', credentialId);
    }
    assertPlatformAvailable(credential.platform);
    return credential;
  }

  private async persistTimes(
    organizationId: string,
    credentialId: string,
    times: ClockTime[],
  ): Promise<ClockTime[]> {
    const updated = await this.prisma.credential.updateMany({
      data: {
        postingTimes: times as Prisma.InputJsonValue,
      },
      where: scopedWhere(organizationId, { id: credentialId }),
    });
    if (updated.count !== 1) {
      throw new NotFoundException('Credential', credentialId);
    }
    return times;
  }

  private async resolveBrandTimezone(
    organizationId: string,
    brandId: string | null,
  ): Promise<string | null> {
    if (!brandId) {
      return null;
    }

    const brand = await this.prisma.brand.findFirst({
      select: { agentConfig: true },
      where: scopedWhere(organizationId, { id: brandId }),
    });
    if (!brand?.agentConfig || typeof brand.agentConfig !== 'object') {
      return null;
    }
    if (Array.isArray(brand.agentConfig)) {
      return null;
    }

    const schedule = (brand.agentConfig as Record<string, unknown>).schedule;
    if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)) {
      return null;
    }
    const timezone = (schedule as Record<string, unknown>).timezone;
    return typeof timezone === 'string' && timezone.trim()
      ? resolvePostingTimezone(timezone)
      : null;
  }

  private async listOccupiedInstants(input: {
    after: Date;
    brandId: string | null;
    credentialId: string;
    organizationId: string;
  }): Promise<Date[]> {
    const windowStart = new Date(input.after.getTime() - MILLISECONDS_PER_DAY);
    const windowEnd = new Date(
      input.after.getTime() + MAX_NEXT_SLOT_DAYS * MILLISECONDS_PER_DAY,
    );
    const rows = await this.prisma.post.findMany({
      select: {
        publishedAt: true,
        scheduledDate: true,
      },
      where: scopedWhere(input.organizationId, {
        credentialId: input.credentialId,
        ...(input.brandId ? { brandId: input.brandId } : {}),
        // Paused posts and dated drafts still reserve their time.
        targetExecutionState: {
          notIn: [
            TargetExecutionState.FAILED,
            TargetExecutionState.CANCELLED,
            TargetExecutionState.SKIPPED,
          ],
        },
        OR: [
          { scheduledDate: { gte: windowStart, lte: windowEnd } },
          { publishedAt: { gte: windowStart, lte: windowEnd } },
        ],
      }),
    });

    return rows.flatMap((row) => {
      const instant = row.scheduledDate ?? row.publishedAt;
      return instant ? [instant] : [];
    });
  }
}

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1_000;
