import { ArticleFilterUtil } from '@api/helpers/utils/article-filter/article-filter.util';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { traced } from '@libs/tracing/traced';

const TRAILING_SLASH_PATTERN = /\/$/;
const REVALIDATE_TIMEOUT_MS = 5000;

/**
 * Asks the website to rebuild a creator's public pages now, instead of when
 * their 5-minute cache runs out: the profile (which lists the article) and
 * each article page named, so an old and a new slug both refresh.
 *
 * Nothing to do for an article with no public page, or where the website
 * address or the shared token is not configured (self-hosted, local). Never
 * throws: a website that does not answer must not fail the article write.
 */
export const revalidatePublicArticlePages = traced(
  'revalidatePublicArticlePages',
  async (
    deps: {
      configService?: Pick<ConfigService, 'get'>;
      logger: Pick<LoggerService, 'debug' | 'warn'>;
      resolvePublicHandle: (
        articleId: string,
        organizationId: string,
      ) => Promise<string | null>;
      source: string;
    },
    input: {
      articleId: string;
      organizationId: string;
      /** The article as it was and as it is now: pages refresh if either is public. */
      versions: { slug?: string | null; status?: unknown }[];
    },
  ): Promise<void> => {
    const { configService, logger, resolvePublicHandle, source } = deps;
    if (
      !input.versions.some((version) =>
        ArticleFilterUtil.isPublicArticleStatus(version.status),
      )
    ) {
      return;
    }
    const baseUrl = configService?.get('GENFEEDAI_PUBLIC_URL');
    const token = configService?.get('GENFEEDAI_REVALIDATE_TOKEN');
    if (!baseUrl || !token) {
      return;
    }

    try {
      const handle = await resolvePublicHandle(
        input.articleId,
        input.organizationId,
      );
      if (!handle) {
        return;
      }
      const articleSlugs = [
        ...new Set(
          input.versions
            .map((version) => version.slug)
            .filter((slug): slug is string => Boolean(slug)),
        ),
      ];
      const response = await fetch(
        `${baseUrl.replace(TRAILING_SLASH_PATTERN, '')}/api/revalidate`,
        {
          body: JSON.stringify({ articleSlugs, handle }),
          headers: {
            'content-type': 'application/json',
            'x-revalidate-token': token,
          },
          method: 'POST',
          signal: AbortSignal.timeout(REVALIDATE_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        logger.warn(
          `${source} website revalidation answered ${response.status}`,
          {
            articleId: input.articleId,
            handle,
          },
        );
        return;
      }
      logger.debug(`${source} revalidated public article pages`, {
        articleId: input.articleId,
        handle,
      });
    } catch (error: unknown) {
      logger.warn(`${source} website revalidation failed`, {
        articleId: input.articleId,
        error,
      });
    }
  },
);
