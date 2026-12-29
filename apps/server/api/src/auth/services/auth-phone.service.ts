import { randomBytes, randomInt } from 'node:crypto';
import { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import type { IDesktopSessionCookie } from '@api/auth/better-auth/better-auth.types';
import type {
  CollectPhoneSessionDto,
  ConfirmPhoneSignInDto,
  PhoneSignInRequestDto,
  ScanPhoneSignInDto,
} from '@api/auth/dto/phone-auth.dto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { hashToken, safeEqual, toBase64Url } from '@api/auth/shared/pkce.util';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type {
  IPhoneSignInClaim,
  IPhoneSignInStart,
  IPhoneSignInStatus,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { z } from 'zod';

/** How long the QR code works, and how long the person then has to confirm. */
const STEP_TTL_MS = 2 * 60 * 1000;
const IDENTIFIER_PREFIX = 'phone-sign-in:';
/**
 * The app's own scheme, so a phone without the app opens nothing and no
 * website ever receives the code. The app itself ignores the code when a link
 * opens it and only accepts one its own scanner read: otherwise a link could
 * sign someone in to an account that is not theirs.
 */
const QR_URL_PREFIX = 'genfeed://login#';
const CHOICE_COUNT = 3;
const UNPRINTABLE_PATTERN = /[\p{C}\p{Zl}\p{Zp}]/gu;
const FALLBACK_DEVICE_NAME = 'Phone';

const computerSchema = z.object({ sessionId: z.string(), userId: z.string() });
const phoneSchema = computerSchema.extend({
  choices: z.array(z.number()),
  deviceName: z.string(),
  number: z.number(),
  phoneSecretHash: z.string(),
});
const stateSchema = z.discriminatedUnion('status', [
  computerSchema.extend({ status: z.literal('waiting') }),
  phoneSchema.extend({ status: z.literal('scanned') }),
  phoneSchema.extend({ status: z.literal('approved') }),
  // Taken by the phone; its session is being created.
  phoneSchema.extend({ status: z.literal('collecting') }),
  phoneSchema.extend({ status: z.literal('signedIn') }),
]);

type Computer = z.infer<typeof computerSchema>;
type SignInState = z.infer<typeof stateSchema>;

interface SignInRequest {
  expiresAt: Date;
  id: string;
  state: SignInState;
  /** The stored text: a step only succeeds while it is still the same. */
  value: string;
}

export type PhoneSessionResult =
  | { session: IDesktopSessionCookie }
  | { status: 'waiting' };

const createSecret = () => toBase64Url(randomBytes(32));

/** One answer for unknown, expired, used and cancelled, so none can be told apart. */
const gone = () =>
  new NotFoundException({
    message: 'This code has expired or was already used.',
  });

/** Different two-digit numbers; the first one drawn goes to the phone. */
function drawNumbers(): { choices: number[]; number: number } {
  const drawn = new Set<number>();
  while (drawn.size < CHOICE_COUNT) drawn.add(randomInt(10, 100));
  const [number = 0] = drawn;
  // Sorted, so the position says nothing about which one is right.
  return { choices: [...drawn].sort((a, b) => a - b), number };
}

/**
 * Signs the phone app in from a computer that is already signed in.
 *
 * 1. The computer asks for a code and shows it as a QR code.
 * 2. The first phone to scan it uses the code up and is shown a number.
 * 3. The person picks that number on the computer. A photographed or forwarded
 *    code stops here: the person's own phone shows no number.
 * 4. The phone collects a new session of its own.
 *
 * Each request is one short-lived row in Better Auth's verification table.
 * Every step replaces the exact value it read in one conditional write, so of
 * two simultaneous attempts only one succeeds.
 */
@Traced()
@Injectable()
export class AuthPhoneService {
  constructor(
    private readonly betterAuthService: BetterAuthService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
  ) {}

  async createCode(user: User): Promise<IPhoneSignInStart> {
    const computer = await this.requireComputer(user);
    const now = Date.now();
    // sql-risk-audit: ignore bulk-write-tenant-review -- Global TTL cleanup is restricted to expired phone sign-in codes; the table has no tenant column.
    await this.prisma.verification.deleteMany({
      where: {
        expiresAt: { lte: new Date(now) },
        identifier: { startsWith: IDENTIFIER_PREFIX },
      },
    });

    const code = createSecret();
    const state: SignInState = { ...computer, status: 'waiting' };
    const { expiresAt, id } = await this.prisma.verification.create({
      data: {
        expiresAt: new Date(now + STEP_TTL_MS),
        identifier: `${IDENTIFIER_PREFIX}${hashToken(code)}`,
        value: JSON.stringify(state),
      },
    });
    return {
      expiresAt: expiresAt.toISOString(),
      requestId: id,
      url: `${QR_URL_PREFIX}${code}`,
    };
  }

  async getStatus(
    user: User,
    { requestId }: PhoneSignInRequestDto,
  ): Promise<IPhoneSignInStatus> {
    const { expiresAt, state } = await this.findOwn(user, requestId);
    return {
      expiresAt: expiresAt.toISOString(),
      status: state.status === 'collecting' ? 'approved' : state.status,
      ...(state.status === 'waiting' ? {} : { deviceName: state.deviceName }),
      ...(state.status === 'scanned' ? { choices: state.choices } : {}),
    };
  }

  /** One try: a wrong number ends the request. */
  async confirm(
    user: User,
    { number, requestId }: ConfirmPhoneSignInDto,
  ): Promise<void> {
    const request = await this.findOwn(user, requestId);
    if (request.state.status !== 'scanned') throw gone();
    if (request.state.number !== number) {
      await this.discard(request.id);
      throw new ForbiddenException('That is not the number on the phone.');
    }
    await this.advance(request, { ...request.state, status: 'approved' });
  }

  /**
   * Success means the phone is not signed in: until `signedIn` is written,
   * `collectSession` revokes the session it made when the row is gone.
   */
  async cancel(
    user: User,
    { requestId }: PhoneSignInRequestDto,
  ): Promise<void> {
    let isCancelled = false;
    // Read again whenever the phone moved the request on in between.
    while (!isCancelled) {
      const { id, state, value } = await this.findOwn(user, requestId);
      if (state.status === 'signedIn') {
        throw new ConflictException('The phone is already signed in.');
      }
      // sql-risk-audit: ignore bulk-write-tenant-review -- Deletes one row by id and exact value, already matched to its owner; the table has no tenant column.
      const { count } = await this.prisma.verification.deleteMany({
        where: { id, value },
      });
      isCancelled = count === 1;
    }
  }

  /** Uses the code up for the first phone that presents it. */
  async scan({
    code,
    deviceName,
  }: ScanPhoneSignInDto): Promise<IPhoneSignInClaim> {
    const request = await this.find({
      identifier: `${IDENTIFIER_PREFIX}${hashToken(code)}`,
    });
    if (request.state.status !== 'waiting') throw gone();
    if (!(await this.isLiveComputer(request.state))) throw gone();

    const phoneSecret = createSecret();
    const { choices, number } = drawNumbers();
    await this.advance(
      request,
      {
        ...request.state,
        choices,
        deviceName:
          deviceName.replace(UNPRINTABLE_PATTERN, '').trim().slice(0, 60) ||
          FALLBACK_DEVICE_NAME,
        number,
        phoneSecretHash: hashToken(phoneSecret),
        status: 'scanned',
      },
      new Date(Date.now() + STEP_TTL_MS),
    );
    return {
      number,
      phoneSecret,
      requestId: request.id,
    };
  }

  /** The phone asks until the computer confirmed, then gets its own session. */
  async collectSession(
    { phoneSecret, requestId }: CollectPhoneSessionDto,
    ipAddress: string | undefined,
  ): Promise<PhoneSessionResult> {
    const request = await this.find({ id: requestId });
    const { state } = request;
    if (
      state.status === 'waiting' ||
      state.status === 'collecting' ||
      state.status === 'signedIn' ||
      !safeEqual(state.phoneSecretHash, hashToken(phoneSecret))
    ) {
      throw gone();
    }
    if (state.status === 'scanned') return { status: 'waiting' };

    // Used up before the session exists, so it can never yield two.
    const collecting = await this.advance(request, {
      ...state,
      status: 'collecting',
    });
    let token: string | undefined;
    try {
      // The computer may have been signed out or blocked since it confirmed.
      if (!(await this.isLiveComputer(state))) throw gone();
      const created = await this.betterAuthService.createDesktopSessionCookie(
        state.userId,
        { ipAddress, userAgent: `Genfeed app on ${state.deviceName}` },
      );
      if (!created) {
        throw new ServiceUnavailableException('Phone sign-in is unavailable');
      }
      token = created.token;
      // Fails when the computer cancelled meanwhile. The extra time lets the
      // computer still read the result.
      await this.advance(
        collecting,
        { ...state, status: 'signedIn' },
        new Date(Date.now() + STEP_TTL_MS),
      );
      this.logger.log('Phone signed in from a computer', {
        service: AuthPhoneService.name,
        userId: state.userId,
      });
      return { session: created.cookie };
    } catch (error: unknown) {
      if (token) await this.revoke(token, state.userId);
      await this.discard(request.id);
      throw error;
    }
  }

  /** The phone never received this session, so a failure here opens nothing. */
  private async revoke(token: string, userId: string): Promise<void> {
    try {
      await this.betterAuthService.revokeDesktopSession(token);
    } catch (error: unknown) {
      this.logger.error('Failed to revoke an unused phone session', error, {
        service: AuthPhoneService.name,
        userId,
      });
    }
  }

  /**
   * Only a person's own browser or desktop app session may hand out access. An
   * API key (also behind MCP and the CLI) carries no session at all.
   */
  private async requireComputer(user: User): Promise<Computer> {
    if (user.isApiKey || !user.sessionId || !user.userId) {
      throw new ForbiddenException('Sign in on this computer first.');
    }
    const computer = { sessionId: user.sessionId, userId: user.userId };
    if (!(await this.isLiveComputer(computer))) {
      throw new ForbiddenException('Sign in on this computer first.');
    }
    return computer;
  }

  /**
   * Reads the session row, because a token outlives a sign-out by some
   * minutes. An operator viewing as someone else is refused, and so is the
   * admin CLI: its session names neither a browser nor a desktop key.
   */
  private async isLiveComputer({
    sessionId,
    userId,
  }: Computer): Promise<boolean> {
    const now = new Date();
    const session = await this.prisma.session.findFirst({
      select: { id: true },
      where: {
        expiresAt: { gt: now },
        id: sessionId,
        impersonatedBy: null,
        OR: [{ desktopApiKeyId: { not: null } }, { userAgent: { not: '' } }],
        user: {
          is: {
            isDeleted: false,
            OR: [{ banned: false }, { banExpires: { lte: now } }],
          },
        },
        userId,
      },
    });
    return session !== null;
  }

  private async findOwn(user: User, requestId: string): Promise<SignInRequest> {
    const { sessionId, userId } = await this.requireComputer(user);
    const request = await this.find({ id: requestId });
    if (
      request.state.userId !== userId ||
      request.state.sessionId !== sessionId
    ) {
      throw gone();
    }
    return request;
  }

  private async find(
    key: { id: string } | { identifier: string },
  ): Promise<SignInRequest> {
    const row = await this.prisma.verification.findFirst({
      where: {
        AND: [{ identifier: { startsWith: IDENTIFIER_PREFIX } }, key],
        expiresAt: { gt: new Date() },
      },
    });
    if (!row) throw gone();
    return {
      expiresAt: row.expiresAt,
      id: row.id,
      state: stateSchema.parse(JSON.parse(row.value)),
      value: row.value,
    };
  }

  private async advance(
    { expiresAt, id, value }: SignInRequest,
    state: SignInState,
    nextExpiresAt: Date = expiresAt,
  ): Promise<SignInRequest> {
    const nextValue = JSON.stringify(state);
    // sql-risk-audit: ignore bulk-write-tenant-review -- Compare-and-set of one row by id and exact value; the table has no tenant column.
    const { count } = await this.prisma.verification.updateMany({
      data: { expiresAt: nextExpiresAt, value: nextValue },
      where: { expiresAt: { gt: new Date() }, id, value },
    });
    if (count !== 1) throw gone();
    return { expiresAt: nextExpiresAt, id, state, value: nextValue };
  }

  private async discard(id: string): Promise<void> {
    // sql-risk-audit: ignore bulk-write-tenant-review -- Deletes one row by id, already matched to its owner; a row that is gone is fine.
    await this.prisma.verification.deleteMany({ where: { id } });
  }
}
