import { randomBytes } from 'node:crypto';
import { hashToken } from '@api/auth/shared/pkce.util';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type {
  BotAccountOwner,
  BotChatConversation,
  BotChatIdentity,
  BotLinkChallenge,
  BotLinkClaimResult,
  LinkedAccountBrand,
  ResolvedBotAccountLink,
} from '@api/services/bot-account-links/interfaces/bot-account-link.interface';
import { CacheService } from '@api/services/cache/cache.service';
import { DiscordBotApiService } from '@api/services/integrations/discord/services/discord-bot-api.service';
import { SLACK_CHAT_SCOPES } from '@api/services/integrations/slack/services/slack.service';
import { SlackBotApiService } from '@api/services/integrations/slack/services/slack-bot-api.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  CredentialPlatform,
  fromPrismaCredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { X_MENTIONS_FEATURE_FLAG } from '@genfeedai/contracts/constants';
import type {
  IBotAccountLinkCandidate,
  IBotAccountLinkChallenge,
  IBotAccountLinkOverview,
  IBotAccountLinkStart,
} from '@genfeedai/contracts/interfaces';
import type { Prisma } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  PreconditionFailedException,
  ServiceUnavailableException,
} from '@nestjs/common';

const CHALLENGE_TTL_SECONDS = 10 * 60;
const REMOTE_LABEL_MAX_LENGTH = 120;
/** What each chat app needs before a person can be sent to it. */
const START_SETTINGS = new Map([
  [
    CredentialPlatform.TELEGRAM,
    [
      'TELEGRAM_BOT_TOKEN',
      'TELEGRAM_BOT_USERNAME',
      'TELEGRAM_WEBHOOK_SECRET',
    ] as const,
  ],
  [
    CredentialPlatform.WHATSAPP,
    [
      'GENFEEDAI_WEBHOOKS_URL',
      'WHATSAPP_TWILIO_ACCOUNT_SID',
      'WHATSAPP_TWILIO_AUTH_TOKEN',
      'WHATSAPP_TWILIO_PHONE_NUMBER',
    ] as const,
  ],
  [
    CredentialPlatform.DISCORD,
    [
      'DISCORD_BOT_TOKEN',
      'DISCORD_CLIENT_ID',
      'DISCORD_CLIENT_SECRET',
      'DISCORD_PUBLIC_KEY',
      'GENFEEDAI_APP_URL',
    ] as const,
  ],
  [
    CredentialPlatform.SLACK,
    [
      'GENFEEDAI_APP_URL',
      'SLACK_CLIENT_ID',
      'SLACK_CLIENT_SECRET',
      'SLACK_SIGNING_SECRET',
    ] as const,
  ],
  [
    CredentialPlatform.FACEBOOK,
    [
      'FACEBOOK_APP_SECRET',
      'MESSENGER_PAGE_ACCESS_TOKEN',
      'MESSENGER_PAGE_ID',
    ] as const,
  ],
]);
const LEADING_AT_SIGN_PATTERN = /^@/;
const NON_DIGITS_PATTERN = /\D/g;
const TRAILING_SLASHES_PATTERN = /\/+$/;

const CONNECTED_ELSEWHERE_MESSAGE =
  'This chat account is already connected to another Genfeed account or workspace. Send /unlink in the chat first.';
const X_CONNECTED_ELSEWHERE_MESSAGE =
  'This X account is already connected to another Genfeed account or workspace. Disconnect it there first.';

function challengeKey(code: string): string {
  return `bot-account-link:challenge:${hashToken(code)}`;
}

function claimKey(code: string): string {
  return `bot-account-link:claim:${hashToken(code)}`;
}

function prismaPlatform(platform: CredentialPlatform) {
  const value = toPrismaCredentialPlatform(platform);
  if (!value) {
    throw new Error(`${platform} accounts cannot be linked`);
  }
  return value;
}

function senderOf(
  identity: BotChatIdentity,
): NonNullable<BotLinkChallenge['sender']> {
  return {
    remoteLabel:
      identity.remoteLabel?.trim().slice(0, REMOTE_LABEL_MAX_LENGTH) ||
      undefined,
    remoteUserId: identity.remoteUserId,
  };
}

/**
 * Connects the person writing in a chat app to their Genfeed account, for every
 * chat app alike. A one-time code ties the two together: the chat side proves
 * who is writing (its webhook is signed), the Genfeed side is a signed-in
 * person who sees that chat account's name and confirms it. Nothing is linked
 * until they do.
 *
 * A signed-in request reads and writes only the workspace it is in. Whether a
 * chat account is held somewhere else is settled on the chat side, where the
 * chat account itself is the actor, and by the one-live-link unique index.
 */
@Traced()
@Injectable()
export class BotAccountLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brandAccess: BrandAccessService,
    private readonly cacheService: CacheService,
    private readonly configService: ConfigService,
    private readonly discordApi: DiscordBotApiService,
    private readonly platformSettings: PlatformSettingsService,
    private readonly slackApi: SlackBotApiService,
  ) {}

  /**
   * The account a chat identity acts for, or null. A link stops resolving the
   * moment it is revoked or its person leaves the organization. Failures throw:
   * an outage must not read as "not connected".
   */
  async resolve(
    platform: CredentialPlatform,
    remoteUserId: string,
  ): Promise<ResolvedBotAccountLink | null> {
    const link = await this.findLiveLink({ platform, remoteUserId });
    if (!link) {
      return null;
    }
    const owner = { organizationId: link.organizationId, userId: link.userId };
    const member = await this.findActiveMember(owner, this.prisma);
    if (!member) {
      return null;
    }
    const brandId = await this.findActingBrand(owner, [
      link.activeBrandId,
      member.currentBrandId,
    ]);
    return brandId
      ? {
          ...owner,
          brandId,
          linkId: link.id,
          threadId: link.activeThreadId ?? undefined,
        }
      : null;
  }

  /**
   * What the chat works on from now on: the conversation it continues, and the
   * brand picked in it. A conversation belongs to one brand, so picking a brand
   * always leaves the current one.
   */
  async setConversation(
    link: Pick<ResolvedBotAccountLink, 'linkId' | 'organizationId' | 'userId'>,
    conversation: BotChatConversation,
  ): Promise<void> {
    await this.prisma.botAccountLink.updateMany({
      data: {
        activeThreadId: conversation.threadId,
        ...(conversation.brandId
          ? { activeBrandId: conversation.brandId }
          : {}),
      },
      where: {
        id: link.linkId,
        isDeleted: false,
        organizationId: link.organizationId,
        revokedAt: null,
        userId: link.userId,
      },
    });
  }

  /** The brands a linked person may work in, oldest first. */
  async listBrands(owner: BotAccountOwner): Promise<LinkedAccountBrand[]> {
    // sql-risk-audit: ignore unbounded-read -- One workspace's brands, only those this person may open; a cap would hide a brand they can pick.
    return this.prisma.brand.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, label: true },
      where: {
        AND: [await this.brandAccess.predicate(owner)],
        isDeleted: false,
        organizationId: owner.organizationId,
      },
    });
  }

  /** A link for a signed-in person to open in the chat app, or scan. */
  async startFromWeb(
    platform: CredentialPlatform,
    issuer: BotAccountOwner,
  ): Promise<IBotAccountLinkStart> {
    if (!this.startablePlatforms().includes(platform)) {
      throw new ServiceUnavailableException(
        'This chat app is not set up on this deployment',
      );
    }
    const { code, expiresAt } = await this.issue({ issuer, platform });
    return { code, expiresAt, url: this.chatUrl(platform, code) };
  }

  /** Opens the chat app with the code ready to send. */
  private chatUrl(platform: CredentialPlatform, code: string): string {
    if (platform === CredentialPlatform.DISCORD) {
      // Discord names the person who approves, and adds the app to their account.
      const query = new URLSearchParams({
        client_id: String(this.configService.get('DISCORD_CLIENT_ID')),
        integration_type: '1',
        prompt: 'consent',
        redirect_uri: this.approvalRedirectUri(),
        response_type: 'code',
        scope: 'identify applications.commands',
        state: code,
      });
      return `https://discord.com/oauth2/authorize?${query.toString()}`;
    }
    if (platform === CredentialPlatform.SLACK) {
      // Sign in with Slack names the person and their workspace.
      const query = new URLSearchParams({
        client_id: String(this.configService.get('SLACK_CLIENT_ID')),
        redirect_uri: this.approvalRedirectUri(),
        response_type: 'code',
        scope: 'openid profile',
        state: code,
      });
      return `https://slack.com/openid/connect/authorize?${query.toString()}`;
    }
    if (platform === CredentialPlatform.WHATSAPP) {
      const number = String(
        this.configService.get('WHATSAPP_TWILIO_PHONE_NUMBER'),
      ).replace(NON_DIGITS_PATTERN, '');
      return `https://wa.me/${number}?text=${encodeURIComponent(`/link ${code}`)}`;
    }
    if (platform === CredentialPlatform.FACEBOOK) {
      return `https://m.me/${this.configService.get('MESSENGER_PAGE_ID')}?ref=${code}`;
    }
    const username = String(
      this.configService.get('TELEGRAM_BOT_USERNAME'),
    ).replace(LEADING_AT_SIGN_PATTERN, '');
    return `https://t.me/${username}?start=${code}`;
  }

  /** A link for the chat to show its sender, who confirms it signed in. */
  async startFromChat(
    identity: BotChatIdentity,
  ): Promise<IBotAccountLinkStart> {
    await this.findWorkingLink(identity);
    const { code, expiresAt } = await this.issue({
      platform: identity.platform,
      sender: senderOf(identity),
    });
    return { code, expiresAt, url: `${this.appUrl()}/oauth/chat?code=${code}` };
  }

  /**
   * Discord or Slack sent the person back from approving the app. The chat
   * app itself names the account, and only the person who started the link
   * can answer it, so a page opened with someone else's approval links
   * nothing. This runs in the person's own workspace, so a chat account
   * linked in another one is refused when they confirm, as for X.
   */
  async claimFromApproval(
    code: string,
    authorizationCode: string,
    actor: BotAccountOwner,
  ): Promise<void> {
    const challenge = this.assertReadable(await this.readPending(code), actor);
    if (!challenge.issuer || challenge.sender) {
      throw new NotFoundException('Link');
    }
    const identity = await this.readApprovingAccount(
      challenge.platform,
      authorizationCode,
    );
    const isAnswered = await this.answer(code, challenge, identity);
    if (!isAnswered) {
      throw new NotFoundException('Link');
    }
  }

  private async readApprovingAccount(
    platform: CredentialPlatform,
    authorizationCode: string,
  ): Promise<BotChatIdentity> {
    if (platform === CredentialPlatform.DISCORD) {
      const user = await this.discordApi.readAuthorizingUser(
        authorizationCode,
        this.approvalRedirectUri(),
      );
      return {
        platform,
        remoteLabel: user.globalName || user.username,
        remoteUserId: user.id,
      };
    }
    if (platform === CredentialPlatform.SLACK) {
      const user = await this.slackApi.readAuthorizingUser(
        authorizationCode,
        this.approvalRedirectUri(),
      );
      return {
        platform,
        ...(user.name ? { remoteLabel: user.name } : {}),
        // A Slack user id is only unique in its workspace.
        remoteUserId: `${user.teamId}:${user.userId}`,
      };
    }
    throw new NotFoundException('Link');
  }

  /** The chat answered a code from Genfeed. Only its first answer counts. */
  async claimFromChat(
    code: string,
    identity: BotChatIdentity,
  ): Promise<BotLinkClaimResult> {
    const challenge = await this.readPending(code);
    if (
      !challenge?.issuer ||
      challenge.sender ||
      challenge.platform !== identity.platform
    ) {
      return { status: 'expired' };
    }
    const link = await this.findWorkingLink(identity);
    if (
      link &&
      (link.userId !== challenge.issuer.userId ||
        link.organizationId !== challenge.issuer.organizationId)
    ) {
      return { status: 'connected-elsewhere' };
    }
    if (!(await this.answer(code, challenge, identity))) {
      return { status: 'expired' };
    }
    return {
      organizationLabel: await this.organizationLabel(
        challenge.issuer.organizationId,
      ),
      status: 'claimed',
    };
  }

  /** What a code is waiting for, as the signed-in person may see it. */
  async readChallenge(
    code: string,
    actor: BotAccountOwner,
  ): Promise<IBotAccountLinkChallenge> {
    const challenge = this.assertReadable(await this.readPending(code), actor);
    return {
      expiresAt: challenge.expiresAt,
      organizationLabel: await this.organizationLabel(actor.organizationId),
      platform: challenge.platform,
      sender: challenge.sender
        ? {
            label:
              challenge.sender.remoteLabel ?? challenge.sender.remoteUserId,
          }
        : null,
    };
  }

  /** The signed-in person accepts the chat account they were shown. */
  async confirm(code: string, actor: BotAccountOwner): Promise<void> {
    const pending = this.assertReadable(await this.readPending(code), actor);
    if (!pending.sender) {
      throw new ConflictException('No chat account has opened this link yet');
    }
    if (pending.platform === CredentialPlatform.SLACK) {
      await this.assertSlackChatConnected(
        pending.sender.remoteUserId,
        actor.organizationId,
      );
    }
    const challenge = await this.cacheService.getdel<BotLinkChallenge>(
      challengeKey(code),
    );
    if (!challenge?.sender) {
      throw new NotFoundException('Link');
    }
    await this.replaceLink(
      { platform: challenge.platform, ...challenge.sender },
      actor,
    );
  }

  /**
   * Slack sends the chat only to an installation granted the chat scopes, and
   * answers go out through the person's own organization's connection. A link
   * without one would stay silent, so it waits, with the code still usable,
   * until a brand of the organization connects the workspace again.
   */
  private async assertSlackChatConnected(
    remoteUserId: string,
    organizationId: string,
  ): Promise<void> {
    const [teamId = ''] = remoteUserId.split(':');
    const connection = await this.prisma.credential.findFirst({
      select: { id: true },
      where: {
        accessToken: { not: null },
        externalId: teamId,
        grantedScopes: { hasEvery: [...SLACK_CHAT_SCOPES] },
        isConnected: true,
        isDeleted: false,
        organizationId,
        platform: 'SLACK',
      },
    });
    if (!connection) {
      throw new PreconditionFailedException(
        'Reconnect Slack from one of your brands in this Slack workspace, so Genfeed can chat with you there. Then confirm again.',
      );
    }
  }

  /**
   * Connects an X account the person already signed in to for this workspace.
   * That sign-in is the proof: X itself named the account, and only the person
   * who started a connection can finish it. The browser names a connection,
   * never an X account.
   */
  async connectXAccount(
    credentialId: string,
    owner: BotAccountOwner,
  ): Promise<void> {
    const account = (await this.findOwnXAccounts(owner)).find(
      ({ id }) => id === credentialId,
    );
    if (!account) {
      throw new NotFoundException('Credential', credentialId);
    }
    await this.replaceLink(account.identity, owner);
  }

  /** The chat accounts that act for the person in this workspace. */
  async list(owner: BotAccountOwner): Promise<IBotAccountLinkOverview> {
    // sql-risk-audit: ignore unbounded-read -- One person's live links in one workspace, each confirmed by hand; a cap would hide a link they need to disconnect.
    const links = await this.prisma.botAccountLink.findMany({
      orderBy: { verifiedAt: 'desc' },
      select: {
        id: true,
        organization: { select: { label: true } },
        platform: true,
        remoteLabel: true,
        remoteUserId: true,
        verifiedAt: true,
      },
      where: {
        isDeleted: false,
        organizationId: owner.organizationId,
        revokedAt: null,
        userId: owner.userId,
      },
    });
    return {
      connectableAccounts: await this.connectableAccounts(owner, links),
      links: links.flatMap((link) => {
        const platform = fromPrismaCredentialPlatform(link.platform);
        return platform
          ? [
              {
                id: link.id,
                organizationLabel: link.organization.label,
                platform,
                remoteLabel: link.remoteLabel,
                verifiedAt: link.verifiedAt.toISOString(),
              },
            ]
          : [];
      }),
      startablePlatforms: this.startablePlatforms(),
    };
  }

  /** The person disconnects one of their own chat accounts in Genfeed. */
  async unlink(linkId: string, owner: BotAccountOwner): Promise<void> {
    const isRevoked = await this.revoke(
      {
        id: linkId,
        organizationId: owner.organizationId,
        userId: owner.userId,
      },
      this.prisma,
    );
    if (!isRevoked) {
      throw new NotFoundException('Link', linkId);
    }
  }

  /** The person disconnects from inside the chat. False when nothing was linked. */
  unlinkFromChat(
    identity: Pick<BotChatIdentity, 'platform' | 'remoteUserId'>,
  ): Promise<boolean> {
    return this.revoke(
      {
        platform: prismaPlatform(identity.platform),
        remoteUserId: identity.remoteUserId,
      },
      this.prisma,
    );
  }

  private async connectableAccounts(
    owner: BotAccountOwner,
    links: { platform: string; remoteUserId: string }[],
  ): Promise<IBotAccountLinkCandidate[]> {
    const linkedXAccounts = new Set(
      links
        .filter(
          ({ platform }) =>
            fromPrismaCredentialPlatform(platform) ===
            CredentialPlatform.TWITTER,
        )
        .map(({ remoteUserId }) => remoteUserId),
    );
    const accounts = (await this.findOwnXAccounts(owner)).filter(
      ({ identity }) => !linkedXAccounts.has(identity.remoteUserId),
    );
    if (accounts.length === 0) {
      return [];
    }
    const organizationLabel = await this.organizationLabel(
      owner.organizationId,
    );
    return accounts.map(({ id, identity }) => ({
      id,
      organizationLabel,
      platform: identity.platform,
      remoteLabel: identity.remoteLabel ?? null,
    }));
  }

  /**
   * The X accounts this person signed in to for this workspace, each once even
   * when several brands use it. None while X mentions are switched off.
   */
  private async findOwnXAccounts(
    owner: BotAccountOwner,
  ): Promise<{ id: string; identity: BotChatIdentity }[]> {
    const { settings } = await this.platformSettings.getFeatureSettingsState();
    if (!settings.flags[X_MENTIONS_FEATURE_FLAG]) {
      return [];
    }
    // sql-risk-audit: ignore unbounded-read -- One person's own live X connections in one workspace, each signed in to by hand; a cap would hide an account they may connect.
    const credentials = await this.prisma.credential.findMany({
      orderBy: { createdAt: 'asc' },
      select: { externalHandle: true, externalId: true, id: true },
      where: {
        externalId: { not: null },
        isConnected: true,
        isDeleted: false,
        organizationId: owner.organizationId,
        platform: prismaPlatform(CredentialPlatform.TWITTER),
        userId: owner.userId,
      },
    });
    const accounts = new Map<
      string,
      { id: string; identity: BotChatIdentity }
    >();
    for (const { externalHandle, externalId, id } of credentials) {
      if (!externalId || accounts.has(externalId)) continue;
      const handle = externalHandle
        ?.trim()
        .replace(LEADING_AT_SIGN_PATTERN, '');
      accounts.set(externalId, {
        id,
        identity: {
          platform: CredentialPlatform.TWITTER,
          remoteLabel: handle ? `@${handle}` : undefined,
          remoteUserId: externalId,
        },
      });
    }
    return [...accounts.values()];
  }

  private appUrl(): string {
    return String(this.configService.get('GENFEEDAI_APP_URL')).replace(
      TRAILING_SLASHES_PATTERN,
      '',
    );
  }

  /** The page Discord and Slack send the person back to; it must match exactly. */
  private approvalRedirectUri(): string {
    return `${this.appUrl()}/oauth/chat`;
  }

  private startablePlatforms(): CredentialPlatform[] {
    return [...START_SETTINGS]
      .filter(([, keys]) =>
        keys.every((key) => Boolean(this.configService.get(key))),
      )
      .map(([platform]) => platform);
  }

  private async issue(
    challenge: Omit<BotLinkChallenge, 'expiresAt'>,
  ): Promise<{ code: string; expiresAt: string }> {
    // Hex: a Telegram start parameter allows it and no chat markup rewrites it.
    const code = randomBytes(24).toString('hex');
    const expiresAt = new Date(
      Date.now() + CHALLENGE_TTL_SECONDS * 1000,
    ).toISOString();
    await this.store(code, { ...challenge, expiresAt });
    return { code, expiresAt };
  }

  /** Answering a code never extends it: the time left is the time stored. */
  private async store(
    code: string,
    challenge: BotLinkChallenge,
  ): Promise<void> {
    const secondsLeft = Math.ceil(
      (Date.parse(challenge.expiresAt) - Date.now()) / 1000,
    );
    const isStored = await this.cacheService.set(
      challengeKey(code),
      challenge,
      { ttl: Math.max(secondsLeft, 1) },
    );
    if (!isStored) {
      throw this.unavailable();
    }
  }

  private async readPending(code: string): Promise<BotLinkChallenge | null> {
    const challenge = await this.cacheService.get<BotLinkChallenge>(
      challengeKey(code),
    );
    return challenge && Date.parse(challenge.expiresAt) > Date.now()
      ? challenge
      : null;
  }

  /** Names the chat account a code was opened from. Only the first one counts. */
  private async answer(
    code: string,
    challenge: BotLinkChallenge,
    identity: BotChatIdentity,
  ): Promise<boolean> {
    const claim = await this.cacheService.claimOnce(
      claimKey(code),
      CHALLENGE_TTL_SECONDS,
    );
    if (claim === 'unavailable') {
      throw this.unavailable();
    }
    if (claim === 'duplicate') {
      return false;
    }
    await this.store(code, { ...challenge, sender: senderOf(identity) });
    return true;
  }

  /** A code from Genfeed answers only its issuer, in the workspace it is for. */
  private assertReadable(
    challenge: BotLinkChallenge | null,
    actor: BotAccountOwner,
  ): BotLinkChallenge {
    if (
      !challenge ||
      (challenge.issuer &&
        (challenge.issuer.userId !== actor.userId ||
          challenge.issuer.organizationId !== actor.organizationId))
    ) {
      throw new NotFoundException('Link');
    }
    return challenge;
  }

  private async replaceLink(
    identity: BotChatIdentity,
    owner: BotAccountOwner,
  ): Promise<void> {
    const platform = prismaPlatform(identity.platform);
    try {
      await this.prisma.$transaction(async (tx) => {
        if (!(await this.findActiveMember(owner, tx))) {
          throw new ForbiddenException(
            'You are not an active member of this workspace',
          );
        }
        // Only their own link here gives way; any other one fails the create.
        await this.revoke(
          {
            organizationId: owner.organizationId,
            platform,
            remoteUserId: identity.remoteUserId,
            userId: owner.userId,
          },
          tx,
        );
        await tx.botAccountLink.create({
          data: {
            organizationId: owner.organizationId,
            platform,
            remoteLabel: identity.remoteLabel,
            remoteUserId: identity.remoteUserId,
            userId: owner.userId,
          },
        });
      });
    } catch (error: unknown) {
      // One live link per chat account: someone, or another workspace, has it.
      if ((error as { code?: unknown } | null)?.code === 'P2002') {
        throw new ConflictException(
          identity.platform === CredentialPlatform.TWITTER
            ? X_CONNECTED_ELSEWHERE_MESSAGE
            : CONNECTED_ELSEWHERE_MESSAGE,
        );
      }
      throw error;
    }
  }

  /**
   * The link a chat account acts through. One whose person left its
   * organization is released, so it no longer holds the chat account. Chat side
   * only: the link may belong to any organization.
   */
  private async findWorkingLink(
    identity: Pick<BotChatIdentity, 'platform' | 'remoteUserId'>,
  ): Promise<BotAccountOwner | null> {
    const link = await this.findLiveLink(identity);
    if (!link || (await this.findActiveMember(link, this.prisma))) {
      return link;
    }
    await this.revoke(
      { id: link.id, organizationId: link.organizationId },
      this.prisma,
    );
    return null;
  }

  private findLiveLink(
    identity: Pick<BotChatIdentity, 'platform' | 'remoteUserId'>,
  ) {
    // tenant-scope-ignore: the verified chat identity is what names the organization; at most one live link exists per identity
    return this.prisma.botAccountLink.findFirst({
      select: {
        activeBrandId: true,
        activeThreadId: true,
        id: true,
        organizationId: true,
        userId: true,
      },
      where: {
        isDeleted: false,
        platform: prismaPlatform(identity.platform),
        remoteUserId: identity.remoteUserId,
        revokedAt: null,
      },
    });
  }

  private findActiveMember(
    owner: BotAccountOwner,
    tx: Prisma.TransactionClient,
  ) {
    return tx.member.findFirst({
      select: { currentBrandId: true },
      where: {
        isActive: true,
        isDeleted: false,
        organization: { is: { isDeleted: false } },
        organizationId: owner.organizationId,
        user: { is: { isDeleted: false } },
        userId: owner.userId,
      },
    });
  }

  /** The first preferred brand the person can reach, else any they can reach. */
  private async findActingBrand(
    owner: BotAccountOwner,
    preferredBrandIds: readonly (string | null)[],
  ): Promise<string | null> {
    let reachable: Prisma.BrandWhereInput;
    try {
      reachable = await this.brandAccess.predicate(owner);
    } catch (error: unknown) {
      if (error instanceof ForbiddenException) {
        return null;
      }
      throw error;
    }
    const findBrand = (where: Prisma.BrandWhereInput) =>
      this.prisma.brand.findFirst({
        orderBy: { createdAt: 'asc' },
        select: { id: true },
        where: {
          AND: [reachable, where],
          isDeleted: false,
          organizationId: owner.organizationId,
        },
      });
    for (const id of preferredBrandIds) {
      const preferred = id ? await findBrand({ id }) : null;
      if (preferred) {
        return preferred.id;
      }
    }
    return (await findBrand({}))?.id ?? null;
  }

  private async revoke(
    where: Prisma.BotAccountLinkWhereInput,
    tx: Prisma.TransactionClient,
  ): Promise<boolean> {
    // tenant-scope-ignore: callers name the organization, except the verified chat identity disconnecting itself, whose one link may be in any
    const { count } = await tx.botAccountLink.updateMany({
      data: {
        isDeleted: true,
        revision: { increment: 1 },
        revokedAt: new Date(),
      },
      where: { ...where, isDeleted: false, revokedAt: null },
    });
    return count > 0;
  }

  private async organizationLabel(organizationId: string): Promise<string> {
    const organization = await this.prisma.organization.findFirst({
      select: { label: true },
      where: { id: organizationId, isDeleted: false },
    });
    if (!organization) {
      throw new NotFoundException('Organization', organizationId);
    }
    return organization.label;
  }

  private unavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException(
      'Chat connections are unavailable right now',
    );
  }
}
