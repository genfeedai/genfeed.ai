import { McpToolInputError } from '@genfeedai/actions';
import { PERSONA_HANDLE_PATTERN } from '@genfeedai/contracts';
import {
  ARTICLE_DELIVERY_MODES,
  type ArticleDeliveryMode,
  LIBRARY_BULK_MOVE_LIMIT,
  MAX_CHARACTER_REFERENCES,
} from '@genfeedai/contracts/constants';
import type {
  CharacterUsage,
  ILibraryAssetMoveResult,
  LibraryAssetMoveRefusalReason,
  SimilarCharacter,
} from '@genfeedai/contracts/interfaces';
import type { ClientService } from '@mcp/services/client.service';
import type { ArticleResponse } from '@mcp/shared/interfaces/article.interface';
import type {
  CharacterCheckResponse,
  CharacterPictureScope,
  CharacterPicturesResponse,
} from '@mcp/shared/interfaces/character.interface';
import { MOVE_REFUSAL_TEXT } from '@mcp/shared/utils/asset-move-text.util';
import { formatListResult } from '@mcp/shared/utils/format-list-result.util';
import {
  CONTENT_CAMPAIGN_TOOL_NAMES,
  handleContentCampaignTool,
} from '@mcp/tools/content-campaign.tool';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const CONTENT_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  ...CONTENT_CAMPAIGN_TOOL_NAMES,
  'create_article_draft',
  'update_article_draft',
  'get_article_preview',
  'publish_article',
  'get_articles',
  'edit_published_post',
  'delete_post',
  'delete_asset',
  'save_character',
  'add_character_pictures',
  'reorder_character_pictures',
  'remove_character_picture',
  'check_character',
  'merge_characters',
  'delete_character',
  'move_library_assets',
]);

function requireArticleString(
  args: Record<string, unknown>,
  key: string,
  maxLength: number,
): string {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength)
    throw new McpToolInputError(
      `${key} must be a nonempty string of at most ${maxLength} characters`,
      key,
    );
  return value;
}

function readAssetIds(args: Record<string, unknown>, limit: number): string[] {
  const value = args.assetIds;
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > limit ||
    !value.every(
      (id): id is string =>
        typeof id === 'string' && id.trim().length > 0 && id.length <= 160,
    )
  ) {
    throw new McpToolInputError(
      `assetIds must list 1 to ${limit} Library asset ids from get_assets`,
      'assetIds',
    );
  }
  return [...new Set(value)];
}

/**
 * Counts per outcome; the ids stay in the structured result, so the agent can
 * name each asset without the text exposing them.
 */
function describeMove(result: ILibraryAssetMoveResult): string {
  const total = result.moved.length + result.refused.length;
  const lines = [
    `Moved ${result.moved.length} of ${total} ${total === 1 ? 'asset' : 'assets'} to the target brand. Read back: the moved assets are in that brand and its organization.`,
  ];
  const untagged = result.moved.filter(
    (asset) => asset.droppedTagIds.length > 0,
  ).length;
  const unfiled = result.moved.filter(
    (asset) => asset.folderId === null,
  ).length;
  const uncast = result.moved.filter(
    (asset) => asset.isCharacterCleared,
  ).length;
  if (untagged > 0)
    lines.push(`${untagged} lost tags the target brand cannot see.`);
  if (unfiled > 0) lines.push(`${unfiled} are in no folder now.`);
  if (uncast > 0)
    lines.push(`${uncast} no longer name a character of the old organization.`);
  const refusedByReason = new Map<LibraryAssetMoveRefusalReason, number>();
  for (const refusal of result.refused) {
    refusedByReason.set(
      refusal.reason,
      (refusedByReason.get(refusal.reason) ?? 0) + 1,
    );
  }
  for (const [reason, count] of refusedByReason) {
    lines.push(`Not moved: ${count} ${MOVE_REFUSAL_TEXT[reason]}.`);
  }
  return lines.join('\n');
}

function readCharacterScope(
  args: Record<string, unknown>,
): CharacterPictureScope {
  const brandId = readOptionalBrandId(args);
  return {
    ...(brandId ? { brandId } : {}),
    characterId: requireArticleString(args, 'characterId', 160),
  };
}

/** Nothing is saved: the person decides whether this is somebody new. */
function similarCharactersResult(
  label: string,
  similar: readonly SimilarCharacter[],
) {
  const lines = similar.map(
    ({ canAddPictures, handle, id, label: name, referenceIngredientIds }) =>
      `- ${name}${handle ? ` (@${handle})` : ''}, id ${id}, ${countOf(referenceIngredientIds.length, 'picture')}${canAddPictures ? '' : ', pictures can only be added by its creator, or by an owner or admin when it is shared'}`,
  );
  return {
    structuredContent: { data: { isSaved: false, similar } },
    content: [
      {
        type: 'text' as const,
        text: [
          `Nothing was saved: ${label} reads like a character the brand already has.`,
          ...lines,
          'Ask the person whether this is the same person. If it is, add the picture to that character with upload_media(action=add_pictures). Only when they say it is somebody else, repeat this call with isDifferentPerson true.',
        ].join('\n'),
      },
    ],
  };
}

function countOf(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function describeUsage(usage: CharacterUsage): string[] {
  return [
    `${countOf(usage.pictureCount, 'picture')}, ${countOf(usage.mediaCount, 'Library asset')} made with it, ${countOf(usage.postCount, 'post')} (${usage.scheduledPostCount} scheduled), ${countOf(usage.trainingCount, 'training')}, ${countOf(usage.connectedAccountCount, 'connected account')}.`,
    usage.isAutopilotEnabled ? 'Its autopilot is on.' : '',
    usage.hasVoice ? 'It has a voice.' : '',
    usage.grantedOrganizationNames.length > 0
      ? `Shared with ${usage.grantedOrganizationNames.join(', ')}.`
      : '',
  ].filter(Boolean);
}

function describeCharacter({ merge, usage }: CharacterCheckResponse): string {
  if (!merge) {
    return `What uses this character: ${describeUsage(usage).join(' ')}`;
  }
  const leftOut = merge.leftOutIngredientIds.length;
  return [
    `The character that stays: ${describeUsage(usage).join(' ')}`,
    `The duplicate, which moves over: ${describeUsage(merge.usage).join(' ')}`,
    `After the merge it has ${countOf(merge.referenceIngredientIds.length, 'picture')}.`,
    leftOut > 0
      ? `${countOf(leftOut, 'picture')} of the duplicate will not fit and will only stay in the Library.`
      : '',
    merge.addedBrandNames === null
      ? 'It becomes available to every brand.'
      : merge.addedBrandNames.length > 0
        ? `It becomes available to ${merge.addedBrandNames.join(', ')} too.`
        : '',
    merge.isVoiceMoving ? 'It takes over the voice of the duplicate.' : '',
    merge.isAutopilotStopping
      ? 'The autopilot of the duplicate stops; turn it on for the one that stays if it should go on.'
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function characterPicturesResult(
  change: string,
  pictures: CharacterPicturesResponse,
) {
  const count = pictures.pictureAssetIds.length;
  return {
    structuredContent: { data: pictures },
    content: [
      {
        type: 'text' as const,
        text: `${change} The character now has ${count} ${count === 1 ? 'picture' : 'pictures'}; the first is the primary.`,
      },
    ],
  };
}

function invalidSlug(): McpToolInputError {
  return new McpToolInputError(
    'slug must be lowercase letters and digits separated by single hyphens, for example my-article',
    'slug',
  );
}

function readOptionalBrandId(
  args: Record<string, unknown>,
): string | undefined {
  return args.brandId === undefined
    ? undefined
    : requireArticleString(args, 'brandId', 160);
}

function readHttpsUrl(args: Record<string, unknown>, key: string) {
  const value = requireArticleString(args, key, 2048);
  let protocol: string;
  try {
    protocol = new URL(value).protocol;
  } catch {
    throw new McpToolInputError(`${key} must be an absolute HTTPS URL`, key);
  }
  if (protocol !== 'https:') {
    throw new McpToolInputError(`${key} must use HTTPS`, key);
  }
  return value;
}

const PUBLISH_WEEKDAYS_UTC = new Set([2, 4]);
const ISO_DATE_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T/;

function readPublishedAt(args: Record<string, unknown>): string {
  const value = requireArticleString(args, 'publishedAt', 64);
  const date = new Date(value);
  if (
    Number.isNaN(date.getTime()) ||
    !ISO_DATE_TIME_PATTERN.test(value) ||
    !PUBLISH_WEEKDAYS_UTC.has(date.getUTCDay())
  ) {
    throw new McpToolInputError(
      'publishedAt must be an ISO 8601 timestamp that falls on a Tuesday or Thursday (UTC), for example 2026-11-17T08:00:00.000Z',
      'publishedAt',
    );
  }
  return date.toISOString();
}

/** One line on what the brand check found, so a caller sees it without reading the data. */
function describeBrandCheck(article: ArticleResponse): string {
  const check = article.brandCheck;
  if (!check || check.status === 'passed') return '';
  const broken = check.violations
    .map((violation) => `${violation.ruleText} (${violation.offendingText})`)
    .join('; ');
  return ` Brand check needs review: ${broken}. Fix the text and save again.`;
}

export async function handleContentTool(
  client: ClientService,
  name: string,
  args: Record<string, unknown>,
) {
  switch (name) {
    case 'manage_campaign':
      return handleContentCampaignTool(client, name, args);
    case 'create_article_draft': {
      const label = requireArticleString(args, 'label', 200);
      const slug = requireArticleString(args, 'slug', 160);
      if (!SLUG_PATTERN.test(slug)) throw invalidSlug();
      const summary = requireArticleString(args, 'summary', 500);
      const content = requireArticleString(args, 'content', 250000);
      const coverImageUrl =
        args.coverImageUrl === undefined
          ? undefined
          : readHttpsUrl(args, 'coverImageUrl');
      const brandId = readOptionalBrandId(args);
      const article = await client.createArticleDraft({
        label,
        slug,
        summary,
        content,
        ...(coverImageUrl ? { coverImageUrl } : {}),
        ...(brandId ? { brandId } : {}),
      });
      return {
        structuredContent: { data: article },
        content: [
          {
            type: 'text' as const,
            text: `Reviewed article saved as a draft. Get a preview before requesting publication.${describeBrandCheck(article)}`,
          },
        ],
      };
    }
    case 'update_article_draft': {
      const articleId = requireArticleString(args, 'articleId', 160);
      const brandId = readOptionalBrandId(args);
      const label =
        args.label === undefined
          ? undefined
          : requireArticleString(args, 'label', 200);
      const slug =
        args.slug === undefined
          ? undefined
          : requireArticleString(args, 'slug', 160);
      if (slug !== undefined && !SLUG_PATTERN.test(slug)) throw invalidSlug();
      const summary =
        args.summary === undefined
          ? undefined
          : requireArticleString(args, 'summary', 500);
      const content =
        args.content === undefined
          ? undefined
          : requireArticleString(args, 'content', 250000);
      const coverImageUrl =
        args.coverImageUrl === undefined
          ? undefined
          : readHttpsUrl(args, 'coverImageUrl');
      const publishedAt =
        args.publishedAt === undefined ? undefined : readPublishedAt(args);
      if (
        label === undefined &&
        slug === undefined &&
        summary === undefined &&
        content === undefined &&
        coverImageUrl === undefined &&
        publishedAt === undefined
      ) {
        throw new McpToolInputError(
          'Pass at least one of label, slug, summary, content, coverImageUrl or publishedAt to change',
          'label',
        );
      }
      const article = await client.updateArticle({
        articleId,
        ...(brandId ? { brandId } : {}),
        ...(label === undefined ? {} : { label }),
        ...(slug === undefined ? {} : { slug }),
        ...(summary === undefined ? {} : { summary }),
        ...(content === undefined ? {} : { content }),
        ...(coverImageUrl === undefined ? {} : { coverImageUrl }),
        ...(publishedAt === undefined ? {} : { publishedAt }),
      });
      return {
        structuredContent: { data: article },
        content: [
          {
            type: 'text' as const,
            text: `Article updated (status ${article.status}). It was not published; get a preview before requesting publication.${describeBrandCheck(article)}`,
          },
        ],
      };
    }
    case 'get_article_preview': {
      const articleId = requireArticleString(args, 'articleId', 160);
      const preview = await client.getArticlePreview(
        articleId,
        readOptionalBrandId(args),
      );
      return {
        structuredContent: { data: preview },
        content: [
          {
            type: 'text' as const,
            text: `Private article preview (expires in ${preview.expiresInSeconds} seconds). [Open preview](${preview.url})`,
          },
        ],
      };
    }
    case 'publish_article': {
      const articleId = requireArticleString(args, 'articleId', 160);
      const credentialId =
        args.credentialId === undefined
          ? undefined
          : requireArticleString(args, 'credentialId', 160);
      const rawMode =
        args.mode === undefined
          ? undefined
          : requireArticleString(args, 'mode', 32);
      if (
        rawMode !== undefined &&
        !(ARTICLE_DELIVERY_MODES as readonly string[]).includes(rawMode)
      ) {
        throw new McpToolInputError(
          `mode must be one of: ${ARTICLE_DELIVERY_MODES.join(', ')}`,
          'mode',
        );
      }
      const mode = rawMode as ArticleDeliveryMode | undefined;
      const scheduledDate =
        args.scheduledDate === undefined
          ? undefined
          : requireArticleString(args, 'scheduledDate', 64);

      if (credentialId) {
        if (mode === 'schedule' && !scheduledDate) {
          throw new McpToolInputError(
            'scheduledDate is required when mode is schedule',
            'scheduledDate',
          );
        }
        const brandId = readOptionalBrandId(args);
        const release = await client.deliverArticle(articleId, {
          credentialId,
          ...(brandId ? { brandId } : {}),
          ...(mode ? { mode } : {}),
          ...(scheduledDate ? { scheduledDate } : {}),
        });
        const actionLabel =
          mode === 'schedule'
            ? `scheduled for ${scheduledDate}`
            : mode === 'draft'
              ? 'saved as a provider draft'
              : 'queued for delivery';
        return {
          structuredContent: { data: release },
          content: [
            {
              type: 'text' as const,
              text: `Article delivery ${actionLabel} (release ${release.id}, status ${release.status}).`,
            },
          ],
        };
      }

      if (mode !== undefined || scheduledDate !== undefined) {
        throw new McpToolInputError(
          'mode and scheduledDate require credentialId to deliver or schedule an article to a connected account',
          'credentialId',
        );
      }

      const article = await client.publishArticle(
        articleId,
        readOptionalBrandId(args),
      );
      return {
        structuredContent: { data: article },
        content: [
          {
            type: 'text' as const,
            text: `Article publication status: ${article.status}.`,
          },
        ],
      };
    }
    case 'edit_published_post': {
      const postId = requireArticleString(args, 'postId', 160);
      const brandId = readOptionalBrandId(args);
      const description =
        args.description === undefined
          ? undefined
          : requireArticleString(args, 'description', 100_000);
      const label =
        args.label === undefined
          ? undefined
          : requireArticleString(args, 'label', 300);
      if (description === undefined && label === undefined) {
        throw new McpToolInputError(
          'Pass at least one of description or label to edit',
          'description',
        );
      }
      if (args.localOnly !== undefined && typeof args.localOnly !== 'boolean') {
        throw new McpToolInputError(
          'localOnly must be true or false',
          'localOnly',
        );
      }
      const edited = await client.content.editPost({
        ...(brandId ? { brandId } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(label !== undefined ? { label } : {}),
        ...(args.localOnly === true ? { localOnly: true } : {}),
        postId,
      });
      const kind = edited.draftUrl ? 'Draft' : 'Published post';
      const whereLine = edited.editedOnPlatform
        ? `${kind} edited on ${edited.platform} and updated in Genfeed.`
        : `${kind} updated in Genfeed only (localOnly: true). The copy on ${edited.platform} was not changed by Genfeed.`;
      const urlLine = edited.draftUrl
        ? ` It is a draft there, not published. Draft link: ${edited.draftUrl}`
        : edited.publishedUrl
          ? ` URL: ${edited.publishedUrl}`
          : '';
      return {
        structuredContent: { data: edited },
        content: [
          {
            type: 'text' as const,
            text: `${whereLine}${urlLine}`,
          },
        ],
      };
    }
    case 'delete_post': {
      const postId = requireArticleString(args, 'postId', 160);
      const brandId = readOptionalBrandId(args);
      for (const flag of ['deleteMedia', 'deleteOnPlatform']) {
        if (args[flag] !== undefined && typeof args[flag] !== 'boolean') {
          throw new McpToolInputError(`${flag} must be true or false`, flag);
        }
      }
      const removal = await client.deletePost({
        ...(brandId ? { brandId } : {}),
        ...(args.deleteMedia === true ? { deleteMedia: true } : {}),
        ...(args.deleteOnPlatform === true ? { deleteOnPlatform: true } : {}),
        postId,
      });
      const media = removal.media;
      const mediaLine =
        media.deleted.length > 0 || media.kept.length > 0
          ? ` Library media deleted: ${media.deleted.length}; kept: ${media.kept.length}${
              media.kept.length > 0
                ? ` (${media.kept.map((kept) => `${kept.id}: ${kept.reason}`).join(', ')})`
                : ''
            }.`
          : '';
      return {
        structuredContent: { data: removal },
        content: [
          {
            type: 'text' as const,
            text:
              `Post ${removal.postId} (was ${removal.previousStatus}) is deleted from Genfeed.` +
              mediaLine +
              (removal.deletedOnPlatform
                ? ` It is also deleted on ${removal.platform ?? 'the social network'}.`
                : removal.previousStatus === 'public' || removal.publishedUrl
                  ? ' It was not deleted on the social network: the owner removes that copy there, or repeat with deleteOnPlatform true where the platform supports it (X, Mastodon, Facebook Pages).'
                  : removal.draftUrl
                    ? ` It was never published there, but the draft is still on ${removal.platform ?? 'the social network'}: the owner deletes it there. Draft link: ${removal.draftUrl}`
                    : '') +
              (removal.verified.postGone && removal.verified.mediaGone
                ? ' Read back: the post and its deleted media are gone.'
                : ' Read back FAILED: the post or its media still resolves. Do not report it deleted; check with get_content(action=posts) and get_assets.'),
          },
        ],
      };
    }
    case 'delete_asset': {
      const assetId = requireArticleString(args, 'assetId', 160);
      const removal = await client.deleteAsset(assetId);
      return {
        structuredContent: { data: removal },
        content: [
          {
            type: 'text' as const,
            text: removal.verified
              ? `Library asset ${assetId} is deleted. Read back: it no longer resolves.`
              : `Library asset ${assetId} was deleted but still resolves on read-back. Do not report it deleted; check with get_assets.`,
          },
        ],
      };
    }
    case 'save_character': {
      const assetId = requireArticleString(args, 'assetId', 160);
      const handle = requireArticleString(args, 'handle', 32);
      if (!PERSONA_HANDLE_PATTERN.test(handle)) {
        throw new McpToolInputError(
          'handle must be 2 to 32 lowercase letters, digits, hyphens or underscores, for example vincent',
          'handle',
        );
      }
      const label = requireArticleString(args, 'label', 120).trim();
      const brandId = readOptionalBrandId(args);
      if (args.isDifferentPerson !== true) {
        const similar = await client.content.findSimilarCharacters({
          ...(brandId ? { brandId } : {}),
          handle,
          label,
        });
        if (similar.length > 0) {
          return similarCharactersResult(label, similar);
        }
      }
      const character = await client.saveCharacter({
        assetId,
        ...(brandId ? { brandId } : {}),
        handle,
        label,
      });
      return {
        structuredContent: { data: character },
        content: [
          {
            type: 'text' as const,
            text: `Saved character ${character.label} (@${character.handle}) from Library image ${assetId}. It is listed under References and usable as @${character.handle}. Read back with get_assets type character.`,
          },
        ],
      };
    }
    case 'add_character_pictures':
      return characterPicturesResult(
        'Pictures added; any the character already had were skipped.',
        await client.content.addCharacterPictures({
          ...readCharacterScope(args),
          assetIds: readAssetIds(args, MAX_CHARACTER_REFERENCES),
        }),
      );
    case 'reorder_character_pictures':
      return characterPicturesResult(
        'Pictures reordered.',
        await client.content.reorderCharacterPictures({
          ...readCharacterScope(args),
          assetIds: readAssetIds(args, MAX_CHARACTER_REFERENCES),
        }),
      );
    case 'remove_character_picture':
      return characterPicturesResult(
        'Picture removed from the character; the image is still in the Library.',
        await client.content.removeCharacterPicture({
          ...readCharacterScope(args),
          assetId: requireArticleString(args, 'assetId', 160),
        }),
      );
    case 'check_character': {
      const duplicateId =
        args.duplicateId === undefined
          ? undefined
          : requireArticleString(args, 'duplicateId', 160);
      const check = await client.content.checkCharacter({
        ...readCharacterScope(args),
        ...(duplicateId ? { duplicateId } : {}),
      });
      return {
        structuredContent: { data: check },
        content: [{ type: 'text' as const, text: describeCharacter(check) }],
      };
    }
    case 'merge_characters':
      return characterPicturesResult(
        'Characters merged; the duplicate is gone and its @handle leads to the one that stayed.',
        await client.content.mergeCharacters({
          ...readCharacterScope(args),
          duplicateId: requireArticleString(args, 'duplicateId', 160),
        }),
      );
    case 'delete_character': {
      const deleted = await client.content.deleteCharacter(
        readCharacterScope(args),
      );
      return {
        structuredContent: { data: deleted },
        content: [
          {
            type: 'text' as const,
            text: 'Character deleted. Its pictures are still in the Library.',
          },
        ],
      };
    }
    case 'move_library_assets': {
      const assetIds = readAssetIds(args, LIBRARY_BULK_MOVE_LIMIT);
      const targetBrandId = requireArticleString(args, 'targetBrandId', 160);
      const result = await client.content.moveAssets({
        assetIds,
        targetBrandId,
      });
      return {
        structuredContent: { data: result },
        content: [{ type: 'text' as const, text: describeMove(result) }],
      };
    }
    case 'get_articles': {
      const articleId =
        typeof args?.articleId === 'string' ? args.articleId.trim() : '';
      const query = typeof args?.query === 'string' ? args.query.trim() : '';
      const hasArticleId = Object.hasOwn(args, 'articleId');
      const hasQuery = Object.hasOwn(args, 'query');
      if (
        hasArticleId === hasQuery ||
        (hasArticleId && !articleId) ||
        (hasQuery && !query)
      ) {
        throw new McpToolInputError(
          'Pass exactly one of articleId or query: articleId reads one article, query searches published articles',
          hasArticleId ? 'articleId' : 'query',
        );
      }
      if (articleId) {
        if (args.category !== undefined || args.limit !== undefined) {
          throw new McpToolInputError(
            'category and limit apply only to a query search; drop them when reading one article by articleId',
            args.category !== undefined ? 'category' : 'limit',
          );
        }
        const article = await client.getArticle(
          articleId,
          readOptionalBrandId(args),
        );
        return {
          structuredContent: { data: article },
          content: [
            {
              text: `Article: ${article.title}\n\nStatus: ${article.status}\nWord Count: ${article.wordCount}\nCreated: ${article.createdAt}\n\nContent Preview:\n${article.content?.substring(0, 500)}...`,
              type: 'text' as const,
            },
          ],
        };
      }
      if (args.brandId !== undefined) {
        throw new McpToolInputError(
          'brandId applies only when reading one article by articleId. A query search covers the whole organization: drop brandId.',
          'brandId',
        );
      }
      const articles = await client.searchArticles({
        category: args.category as string | undefined,
        limit: args.limit as number | undefined,
        query,
      });

      return {
        structuredContent: { data: articles },
        content: [
          {
            text: formatListResult(
              articles,
              'articles',
              ` matching "${query}"`,
            ),
            type: 'text' as const,
          },
        ],
      };
    }
    default:
      throw new Error(`Unknown content tool: ${name}`);
  }
}
