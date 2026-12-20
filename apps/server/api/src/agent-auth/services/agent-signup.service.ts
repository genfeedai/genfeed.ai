import { randomBytes } from 'node:crypto';
import {
  AGENT_SIGNUP_TTL_MS,
  HOUR_MS,
} from '@api/agent-auth/agent-signup.constants';
import { resolveClientNetwork } from '@api/agent-auth/utils/client-network.util';
import { hashToken, toBase64Url } from '@api/auth/shared/pkce.util';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { isPaidStartEnforced } from '@api/collections/credits/services/never-paid-state.util';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { UserSetupService } from '@api/collections/users/services/user-setup.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { generateLabel } from '@api/shared/utils/label/label.util';
import { ApiKeyCategory, ApiKeyScope } from '@genfeedai/contracts';
import {
  AGENT_SIGNUP_API_KEY_KIND,
  AGENT_SIGNUP_FEATURE_FLAG,
} from '@genfeedai/contracts/constants';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { RegisterAgentAuthDto } from '../dto/agent-auth.dto';

const MAX_OPEN_AGENT_SIGNUPS = 100;
const MAX_AGENT_SIGNUPS_PER_NETWORK_PER_HOUR = 5;
const AGENT_SIGNUP_KEY_RATE_LIMIT = 120;

const AGENT_SIGNUP_SCOPES: readonly ApiKeyScope[] = [
  ApiKeyScope.BRANDS_READ,
  ApiKeyScope.POSTS_READ,
  ApiKeyScope.POSTS_DRAFT,
  ApiKeyScope.CREDITS_READ,
];

function signupLimitError(description: string): HttpException {
  return new HttpException(
    { error: 'temporarily_unavailable', error_description: description },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/**
 * Opens a workspace for an AI agent before any person has signed in (#6760).
 * The agent gets a key that can only prepare drafts, and a secret claim token
 * the person uses later to take the workspace over.
 */
@Traced()
@Injectable()
export class AgentSignupService {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly brandsService: BrandsService,
    private readonly platformSettingsService: PlatformSettingsService,
    private readonly prisma: PrismaService,
    private readonly userSetupService: UserSetupService,
  ) {}

  async register(dto: RegisterAgentAuthDto, ipAddress: string | undefined) {
    await this.assertOpen();

    const brandName = dto.brand_name ?? '';
    const claimToken = toBase64Url(randomBytes(32));
    const expiresAt = new Date(Date.now() + AGENT_SIGNUP_TTL_MS);
    const signup = await this.reserveSignup(
      hashToken(claimToken),
      hashToken(resolveClientNetwork(ipAddress)),
      expiresAt,
    );

    const { brand, organization } =
      await this.userSetupService.initializeUserResources(
        signup.userId,
        undefined,
        { name: brandName },
      );
    await runWithTenantContext({ organizationId: organization.id }, async () =>
      this.brandsService.patch(brand.id, {
        description: dto.brand_description,
      }),
    );
    // tenant-scope-ignore: links this registration's own row to the organization it just created; the row had none before
    await this.prisma.agentSignup.update({
      data: { organizationId: organization.id },
      where: { id: signup.id },
    });

    const { plainKey } = await this.apiKeysService.createWithKey({
      allowedBrandIds: [brand.id],
      category: ApiKeyCategory.GENFEEDAI,
      defaultBrandId: brand.id,
      description: 'Drafts only, until a person claims this workspace',
      expiresAt: expiresAt.toISOString(),
      label: 'Agent signup',
      metadata: { agentSignupId: signup.id, kind: AGENT_SIGNUP_API_KEY_KIND },
      organizationId: organization.id,
      rateLimit: AGENT_SIGNUP_KEY_RATE_LIMIT,
      scopes: [...AGENT_SIGNUP_SCOPES],
      userId: signup.userId,
    });

    return {
      brand_id: brand.id,
      claim_token: claimToken,
      claim_token_expires: expiresAt.toISOString(),
      credential: plainKey,
      credential_expires: expiresAt.toISOString(),
      credential_type: 'api_key',
      organization_id: organization.id,
      registration_id: signup.id,
      registration_type: 'anonymous',
      scopes: [...AGENT_SIGNUP_SCOPES],
    };
  }

  /** Only where a first payment exists, and only once an operator opens it. */
  private async assertOpen(): Promise<void> {
    if (isPaidStartEnforced()) {
      const { isResolved, settings } =
        await this.platformSettingsService.getFeatureSettingsState();
      if (isResolved && settings.flags[AGENT_SIGNUP_FEATURE_FLAG]) {
        return;
      }
    }
    throw new BadRequestException({
      error: 'anonymous_not_enabled',
      error_description:
        'Registration without an email is not available. Register with a verified email or a login hint.',
    });
  }

  /**
   * Counts and takes a place under one lock, so simultaneous registrations
   * cannot pass a limit together. The place is taken before the workspace is
   * set up: a setup that fails still counts until its row expires.
   */
  private reserveSignup(
    claimTokenHash: string,
    ipHash: string,
    expiresAt: Date,
  ): Promise<{ id: string; userId: string }> {
    return this.prisma.$transaction(async (tx) => {
      // sql-risk-audit: ignore raw-sql-review -- advisory lock only: no table or tenant data is read, constant key, released at commit
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('agent-signup'))`;

      // tenant-scope-ignore: the limit is per network, counted before any organization exists
      const recentCount = await tx.agentSignup.count({
        where: { createdAt: { gt: new Date(Date.now() - HOUR_MS) }, ipHash },
      });
      if (recentCount >= MAX_AGENT_SIGNUPS_PER_NETWORK_PER_HOUR) {
        throw signupLimitError(
          'Too many workspaces were registered from this network. Try again in an hour.',
        );
      }
      // tenant-scope-ignore: the limit covers the whole platform, counted before any organization exists
      const openCount = await tx.agentSignup.count({
        where: { paidAt: null },
      });
      if (openCount >= MAX_OPEN_AGENT_SIGNUPS) {
        throw signupLimitError(
          'Agent registration is full right now. Try again later, or register with an email.',
        );
      }

      const user = await tx.user.create({
        data: { handle: generateLabel('user') },
        select: { id: true },
      });
      return tx.agentSignup.create({
        data: { claimTokenHash, expiresAt, ipHash, userId: user.id },
        select: { id: true, userId: true },
      });
    });
  }
}
