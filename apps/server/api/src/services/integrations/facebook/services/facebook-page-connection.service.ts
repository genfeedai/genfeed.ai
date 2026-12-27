import type { CredentialDocument } from '@api/collections/credentials/schemas/credential.schema';
import {
  CredentialsService,
  extractReconnectCredentialIdFromWarmupSignals,
  type PendingOAuthCredential,
} from '@api/collections/credentials/services/credentials.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { FacebookService } from '@api/services/integrations/facebook/services/facebook.service';
import { FacebookInboxService } from '@api/services/integrations/facebook/services/facebook-inbox.service';
import {
  CredentialPlatform,
  FacebookOAuthVerifyErrorCode,
} from '@genfeedai/contracts';
import type {
  FacebookSignInConnection,
  FacebookSignInProfile,
  IFacebookManagedPage,
  IFacebookPageCandidate,
} from '@genfeedai/contracts/interfaces/integrations/facebook.interface';
import { resolveAdsCapability } from '@genfeedai/helpers';
import { EXTERNAL_CONNECTION_FAILED_STATE } from '@genfeedai/helpers/integrations/external-connection-request.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';

/**
 * Who an ads-only login belongs to. Its `externalId` stays empty, and a name is
 * not an identity: two people can share one.
 */
const FACEBOOK_PERSON_ID_SIGNAL = 'facebookPersonId';

/**
 * A Facebook credential is one Page: the Page is the channel posts, comments
 * and messages belong to. This service settles a connection that holds a user
 * token onto the Pages the account manages.
 */
@Traced()
@Injectable()
export class FacebookPageConnectionService {
  constructor(
    private readonly credentialsService: CredentialsService,
    private readonly facebookService: FacebookService,
    private readonly facebookInboxService: FacebookInboxService,
    private readonly loggerService: LoggerService,
  ) {}

  async listPagesOrExplain(
    accessToken: string,
  ): Promise<IFacebookManagedPage[]> {
    try {
      return await this.facebookService.listManagedPages(accessToken);
    } catch (error: unknown) {
      this.loggerService.error('Facebook Page listing failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      throw new BadGatewayException(
        'Facebook could not list your Pages. Please try connecting again.',
      );
    }
  }

  /**
   * Settle a sign-in for which Facebook returned no Page.
   *
   * Reconnecting a Page this way changes nothing on it: the Page keeps its
   * name, picture and token, and the person is told it was not shared. Any
   * other sign-in is kept only when it can read ads, bound to no Page (see
   * `isAdsOnlyConnection`), so nothing offers it for posts or messages.
   */
  async settleWithoutPage(
    credential: PendingOAuthCredential,
    profile: FacebookSignInProfile,
    connection: FacebookSignInConnection,
  ): Promise<CredentialDocument> {
    const { organizationId } = credential;
    if (!organizationId) {
      throw new BadRequestException('This connection has no organization.');
    }
    const named = await this.findReconnectedCredential(credential, profile);

    // An older ads-only login was stored under the person's own id.
    if (named?.externalId && named.externalId !== profile.id) {
      return this.refuseWithoutPage(
        credential,
        FacebookOAuthVerifyErrorCode.PAGE_NOT_SHARED_ON_RECONNECT,
        `Facebook did not share ${named.externalName ?? 'this Page'} this time, so nothing was changed. Connect again with a Facebook account that manages the Page and select it during sign-in.`,
      );
    }

    // `unknown` stays usable: Facebook did not say which permissions it gave.
    const canReadAds =
      resolveAdsCapability({
        grantedScopes: connection.grantedScopes ?? [],
        grantedScopesCapturedAt: connection.grantedScopesCapturedAt,
        platform: CredentialPlatform.FACEBOOK,
      }) !== 'reconnect';
    if (!canReadAds) {
      return this.refuseWithoutPage(
        credential,
        FacebookOAuthVerifyErrorCode.PAGE_NOT_SHARED,
        'Facebook did not share a Page. Connect again with a Facebook account that manages a Page and select that Page during sign-in.',
      );
    }

    // Another member's ads login is theirs to renew, unless Facebook says the
    // person who signed in is the same.
    const existing =
      named?.userId === credential.userId || named?.externalId === profile.id
        ? named
        : null;
    const settledId = existing?.id ?? credential.id;
    await this.credentialsService.mergeWarmupSignals(
      settledId,
      organizationId,
      { [FACEBOOK_PERSON_ID_SIGNAL]: profile.id },
    );
    const settled = await this.credentialsService.connectWithoutAccount(
      settledId,
      organizationId,
      profile,
      { ...connection },
    );
    if (settled.id !== credential.id) {
      await this.credentialsService.remove(credential.id);
    }
    return settled;
  }

  /**
   * The connection this sign-in renews. Reconnecting a live one starts on a
   * new pending row that names it; a lapsed one is its own pending row. A
   * person who signs in again without a Page renews their own ads login
   * instead of adding a second one.
   */
  private async findReconnectedCredential(
    credential: PendingOAuthCredential,
    profile: FacebookSignInProfile,
  ): Promise<CredentialDocument | null> {
    if (credential.externalId || credential.externalName) {
      return credential;
    }
    const { brandId, organizationId, userId } = credential;
    const account = {
      brandId,
      isDeleted: false,
      organizationId,
      platform: CredentialPlatform.FACEBOOK,
    };
    const reconnectId = extractReconnectCredentialIdFromWarmupSignals(
      credential.warmupSignals,
    );
    if (reconnectId) {
      return this.credentialsService.findOne({ ...account, id: reconnectId });
    }
    return (
      (await this.credentialsService.findOne({
        ...account,
        externalId: profile.id,
      })) ??
      (await this.credentialsService.findOne({
        ...account,
        externalId: null,
        userId,
        warmupSignals: {
          equals: profile.id,
          path: [FACEBOOK_PERSON_ID_SIGNAL],
        },
      }))
    );
  }

  /** End the sign-in, so nothing keeps waiting for it, and say why. */
  private async refuseWithoutPage(
    credential: PendingOAuthCredential,
    code: FacebookOAuthVerifyErrorCode,
    detail: string,
  ): Promise<never> {
    await this.credentialsService.patchAll(
      { id: credential.id, isConnected: false },
      { oauthState: EXTERNAL_CONNECTION_FAILED_STATE },
    );
    throw new BadRequestException({
      code,
      detail,
      title: 'No Facebook Page was shared',
    });
  }

  /**
   * A pending credential holds a token and was never settled onto a Page.
   * Anything else must reconnect, so this cannot repoint a live channel onto
   * another Page of the same Facebook account.
   */
  async requirePendingCredential(
    organizationId: string,
    credentialId: string,
  ): Promise<CredentialDocument> {
    const credential = await this.credentialsService.findOne({
      id: credentialId,
      organizationId,
      platform: CredentialPlatform.FACEBOOK,
    });

    if (!credential || credential.isDeleted) {
      throw new NotFoundException('Facebook credential', credentialId);
    }
    if (credential.isConnected || credential.externalId) {
      throw new BadRequestException(
        'This credential is already connected to a Page. Disconnect and reconnect to choose a different one.',
      );
    }
    if (!credential.accessToken) {
      throw new BadRequestException(
        'Facebook is not connected. Connect again.',
      );
    }
    return credential;
  }

  /**
   * The Pages a pending connection can choose from. Pages another live
   * credential of the brand already holds stay listed (choosing one is a
   * deliberate reconnect), but are flagged.
   */
  async listCandidates(
    organizationId: string,
    credentialId: string,
  ): Promise<IFacebookPageCandidate[]> {
    const credential = await this.requirePendingCredential(
      organizationId,
      credentialId,
    );
    const pages = await this.listPagesOrExplain(
      EncryptionUtil.decrypt(credential.accessToken as string),
    );
    const held = credential.brandId
      ? await this.credentialsService.findConnectedAccounts(
          organizationId,
          credential.brandId,
          CredentialPlatform.FACEBOOK,
        )
      : [];
    const heldIds = new Set(
      held
        .filter((account) => account.id !== credential.id)
        .map((account) => account.externalId),
    );
    return pages.map((page) => ({
      ...page,
      isAlreadyConnected: heldIds.has(page.id),
    }));
  }

  /**
   * Settle a pending connection onto the chosen Pages. Names are read again
   * from Facebook, never trusted from the caller.
   */
  async connectChosen(
    organizationId: string,
    credentialId: string,
    pageIds: readonly string[],
  ): Promise<CredentialDocument[]> {
    const credential = await this.requirePendingCredential(
      organizationId,
      credentialId,
    );
    const authorized = await this.listPagesOrExplain(
      EncryptionUtil.decrypt(credential.accessToken as string),
    );
    const byId = new Map(authorized.map((page) => [page.id, page]));
    const chosen = pageIds.flatMap((id) => {
      const page = byId.get(id);
      return page ? [page] : [];
    });

    if (chosen.length !== pageIds.length) {
      throw new BadRequestException(
        'A selected Page is not available to this Facebook account. Reconnect and try again.',
      );
    }

    return this.connectPages(credential, chosen);
  }

  /**
   * The first Page takes this credential and each further one becomes its own
   * credential on the brand, carrying a copy of the one Facebook grant so each
   * can be disconnected on its own.
   */
  async connectPages(
    credential: CredentialDocument,
    pages: readonly IFacebookManagedPage[],
  ): Promise<CredentialDocument[]> {
    const [first, ...others] = pages;
    if (!first) {
      return [];
    }
    const { brandId, organizationId, userId } = credential;
    if (!organizationId) {
      throw new BadRequestException('This connection has no organization.');
    }
    if (others.length > 0 && (!brandId || !userId)) {
      throw new BadRequestException(
        'This connection is missing its brand or owner, so it can connect only one Page. Choose one, or reconnect from the brand.',
      );
    }

    const connected = [
      await this.credentialsService.connectAccount(
        credential.id,
        organizationId,
        toProfile(first),
      ),
    ];

    await this.subscribeToPageWebhooks(connected);

    if (!brandId || !userId) {
      return connected;
    }

    const accessToken = EncryptionUtil.decrypt(
      credential.accessToken as string,
    );
    for (const page of others) {
      let siblingId: string | undefined;
      try {
        const sibling = await this.credentialsService.createPendingForBrand(
          { id: brandId, organizationId },
          userId,
          CredentialPlatform.FACEBOOK,
        );
        siblingId = sibling.id;
        connected.push(
          await this.credentialsService.connectAccount(
            siblingId,
            organizationId,
            toProfile(page),
            {
              accessToken,
              accessTokenExpiry: credential.accessTokenExpiry ?? null,
              grantedScopes: credential.grantedScopes ?? [],
              grantedScopesCapturedAt:
                credential.grantedScopesCapturedAt ?? null,
            },
          ),
        );
      } catch (error: unknown) {
        this.loggerService.warn(
          'Facebook could not connect an additional Page',
          { error: error instanceof Error ? error.message : String(error) },
        );
        if (siblingId) {
          await this.credentialsService
            .patch(siblingId, { accessToken: null, isDeleted: true })
            .catch(() => undefined);
        }
      }
    }

    await this.subscribeToPageWebhooks(connected.slice(1));

    return connected;
  }

  /**
   * Subscribe each connected Page to the feed webhook. A failure never undoes
   * the connection: the Messages sync repeats the subscription, and a grant
   * without `pages_manage_metadata` is told to reconnect there.
   */
  private async subscribeToPageWebhooks(
    credentials: readonly CredentialDocument[],
  ): Promise<void> {
    for (const credential of credentials) {
      if (!credential.organizationId || !credential.brandId) {
        continue;
      }
      try {
        await this.facebookInboxService.ensureWebhookSubscription(
          credential.organizationId,
          credential.brandId,
          credential.id,
        );
      } catch (error: unknown) {
        this.loggerService.warn('Facebook Page webhook subscription failed', {
          credentialId: credential.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
}

function toProfile(page: IFacebookManagedPage) {
  return {
    avatarUrl: page.picture,
    // A Page has a public name but Genfeed does not request its @handle.
    handle: undefined,
    id: page.id,
    name: page.name,
  };
}
