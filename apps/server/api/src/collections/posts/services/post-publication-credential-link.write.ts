import {
  extensionPublicationAnalyticsError,
  extensionPublicationAuthorMatchesCredential,
  extensionPublicationCaptureAnalyticsAvailability,
  extensionPublicationObservedAuthor,
} from '@api/collections/posts/services/post-publication-capture.util';
import { upsertComment } from '@api/collections/social-inbox/services/comments/upsert-comment';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  SocialMessageDirection,
  SocialMessageOrigin,
  TargetExecutionState,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import type { ExtensionPublicationAuthor } from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import type {
  LinkExternalPublicationCredentialInput,
  LinkExternalPublicationCredentialResult,
  PublicationInsightsScope,
} from '@genfeedai/contracts/interfaces/content/publication-insights.interface';
import { Prisma } from '@genfeedai/prisma';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';

function isMissingPublicationCredentialError(value: Prisma.JsonValue): boolean {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.hasOwn(value, 'code') &&
    value.code === 'EXTENSION_CAPTURE_MISSING_CREDENTIAL'
  );
}

export async function linkExternalPublicationCredentialWrite(
  prisma: PrismaService,
  input: LinkExternalPublicationCredentialInput,
  scope: PublicationInsightsScope,
): Promise<LinkExternalPublicationCredentialResult> {
  if (
    !scope.organizationId?.trim() ||
    !scope.userId?.trim() ||
    !scope.brandId?.trim() ||
    input.brandId !== scope.brandId
  )
    throw new ForbiddenException(
      'Publication linking requires its authenticated organization, user and matching brand',
    );
  return prisma.$transaction(async (tx) => {
    const brand = await tx.brand.findFirst({
      where: scopedWhere(scope.organizationId, {
        id: scope.brandId,
        isDeleted: false,
      }),
      select: { id: true },
    });
    if (!brand)
      throw new ForbiddenException(
        'Publication brand is unavailable in this organization',
      );
    const where = scopedWhere(scope.organizationId, {
      id: input.postId,
      brandId: scope.brandId,
      isDeleted: false,
      source: 'extension',
      targetExecutionState: TargetExecutionState.PUBLISHED,
      targetSettings: { path: ['extensionCapture', 'version'], equals: 1 },
    });
    const post = await tx.post.findFirst({ where, select: { platform: true } });
    if (!post) return linkCapturedReply(tx, input, scope);
    const key = JSON.stringify([
      'extension-publication',
      scope.organizationId,
      scope.brandId,
      post.platform,
    ]);
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))::text`;
    // Read again under the same capture lock before checking or changing linkage.
    const current = await tx.post.findFirst({ where });
    if (!current) throw new NotFoundException('Post', input.postId);
    const author = extensionPublicationObservedAuthor(current.targetSettings);
    if (!author)
      throw new BadRequestException(
        'This recording has no verified observed author to link',
      );
    const credential = await requireAuthorCredential(
      tx,
      input,
      scope,
      current,
      author,
    );
    const analyticsAvailability =
      extensionPublicationCaptureAnalyticsAvailability({
        ...current,
        credentialId: credential.id,
      });
    const recoveryAllowed =
      current.credentialId === null ||
      isMissingPublicationCredentialError(current.analyticsCollectionError);
    if (current.credentialId === credential.id && !recoveryAllowed)
      return {
        postId: current.id,
        credentialId: credential.id,
        analyticsAvailability,
      };
    await tx.post.update({
      where: scopedWhere(scope.organizationId, {
        id: current.id,
        brandId: scope.brandId,
        isDeleted: false,
      }),
      data: {
        credentialId: credential.id,
        isAnalyticsEnabled: analyticsAvailability === 'eligible',
        ...(analyticsAvailability === 'eligible'
          ? { analyticsNextCollectAt: new Date() }
          : {}),
        analyticsCollectionError:
          extensionPublicationAnalyticsError(analyticsAvailability) ??
          Prisma.DbNull,
      },
    });
    return {
      postId: current.id,
      credentialId: credential.id,
      analyticsAvailability,
    };
  });
}

/** The connected account that wrote the publication, never another one. */
async function requireAuthorCredential(
  tx: Prisma.TransactionClient,
  input: LinkExternalPublicationCredentialInput,
  scope: PublicationInsightsScope,
  publication: { credentialId: string | null; platform: string | null },
  author: ExtensionPublicationAuthor,
): Promise<{ id: string }> {
  const platform = toPrismaCredentialPlatform(publication.platform);
  if (!platform)
    throw new BadRequestException('Unsupported publication platform');
  const credential = await tx.credential.findFirst({
    where: scopedWhere(scope.organizationId, {
      id: input.credentialId,
      brandId: scope.brandId,
      platform,
      isDeleted: false,
      isConnected: true,
    }),
    select: {
      id: true,
      externalId: true,
      externalHandle: true,
      username: true,
    },
  });
  if (
    !credential ||
    !extensionPublicationAuthorMatchesCredential(author, credential)
  )
    throw new ForbiddenException(
      'The selected account does not match this publication author',
    );
  if (publication.credentialId && publication.credentialId !== credential.id)
    throw new ConflictException(
      'This publication is already linked to another account; reconnect that account',
    );
  return credential;
}

/**
 * Links a captured reply, which is a comment. The account proves the brand wrote
 * it, so an observed one becomes the brand's own.
 */
async function linkCapturedReply(
  tx: Prisma.TransactionClient,
  input: LinkExternalPublicationCredentialInput,
  scope: PublicationInsightsScope,
): Promise<LinkExternalPublicationCredentialResult> {
  const reply = await tx.socialMessage.findFirst({
    select: {
      body: true,
      credentialId: true,
      externalMessageId: true,
      id: true,
      metadata: true,
      origin: true,
      platform: true,
    },
    where: scopedWhere(scope.organizationId, {
      brandId: scope.brandId,
      id: input.postId,
      metadata: { equals: 1, path: ['extensionCapture', 'version'] },
    }),
  });
  if (!reply?.externalMessageId)
    throw new NotFoundException('Post', input.postId);
  const author = extensionPublicationObservedAuthor(reply.metadata);
  if (!author)
    throw new BadRequestException(
      'This recording has no verified observed author to link',
    );
  const credential = await requireAuthorCredential(
    tx,
    input,
    scope,
    reply,
    author,
  );
  await upsertComment(tx, {
    body: reply.body,
    brandId: scope.brandId,
    credentialId: credential.id,
    direction: SocialMessageDirection.OUTBOUND,
    externalMessageId: reply.externalMessageId,
    organizationId: scope.organizationId,
    origin:
      reply.origin === 'NATIVE'
        ? SocialMessageOrigin.NATIVE
        : SocialMessageOrigin.EXTENSION,
    platform: reply.platform,
    userId: scope.userId,
  });
  return {
    analyticsAvailability: extensionPublicationCaptureAnalyticsAvailability({
      credentialId: credential.id,
      externalId: reply.externalMessageId,
      platform: reply.platform,
      source: 'extension',
      targetSettings: reply.metadata,
    }),
    credentialId: credential.id,
    postId: reply.id,
  };
}
