import type { ClientService } from '@mcp/services/client.service';
import { handleContentTool } from '@mcp/tools/content.tool';
import { toMcpToolErrorResult } from '@mcp/tools/mcp-tool-error';
import { describe, expect, it } from 'vitest';

const client = {
  getArticle: async () => ({
    content: 'Body',
    createdAt: '2026-11-01',
    status: 'draft',
    title: 'One',
    wordCount: 1,
  }),
  searchArticles: async () => [],
} as unknown as ClientService;

async function failureOf(args: Record<string, unknown>) {
  try {
    await handleContentTool(client, 'get_articles', args);
  } catch (error: unknown) {
    return toMcpToolErrorResult(error);
  }
  return null;
}

describe('get_articles caller mistakes', () => {
  it.each([
    [
      { brandId: 'brand-1', query: 'launch' },
      'brandId: brandId applies only when reading one article by articleId',
    ],
    [
      { articleId: 'a1', limit: 5 },
      'limit: category and limit apply only to a query search',
    ],
    [
      { articleId: 'a1', query: 'launch' },
      'articleId: Pass exactly one of articleId',
    ],
    [{}, 'query: Pass exactly one of articleId'],
  ])('tells the agent how to repair %j', async (args, text) => {
    const result = await failureOf(args);

    expect(result?.isError).toBe(true);
    expect(result?.structuredContent.code).toBe('validation_failed');
    expect(result?.content[0].text).toContain(text);
  });

  it('still reads one article with its brand', async () => {
    const result = await handleContentTool(client, 'get_articles', {
      articleId: 'a1',
      brandId: 'brand-1',
    });

    expect(result.content[0].text).toContain('Article: One');
  });
});

describe('article saves carry the brand check', () => {
  const article = {
    brandCheck: {
      checkedRules: ['banned_wording', 'reader_copy'],
      receipt: { appliedPacks: ['core-content'], brandOs: 'none' },
      ruleSetVersion: 'copy-check-1',
      status: 'needs_review',
      violations: [
        {
          detail: 'The article carries drafting notes.',
          offendingText: 'the placeholder [TODO]',
          rule: 'guardrail',
          ruleText:
            'A published article contains reader copy and nothing else.',
        },
      ],
    },
    content: '<p>[TODO]</p>',
    createdAt: '2026-11-01',
    id: 'article-1',
    status: 'draft',
    title: 'One',
    wordCount: 1,
  };
  const saving = {
    createArticleDraft: async () => article,
    updateArticle: async () => article,
  } as unknown as ClientService;

  it.each([
    [
      'create_article_draft',
      { content: '<p>[TODO]</p>', label: 'One', slug: 'one', summary: 'S' },
    ],
    [
      'update_article_draft',
      { articleId: 'article-1', content: '<p>[TODO]</p>' },
    ],
  ])('%s returns the broken rule and where it is', async (name, args) => {
    const result = await handleContentTool(saving, name, args);

    expect(result.structuredContent).toEqual({ data: article });
    expect(result.content[0].text).toContain(
      'Brand check needs review: A published article contains reader copy and nothing else. (the placeholder [TODO])',
    );
  });

  it('says nothing more when the copy passes', async () => {
    const passing = {
      createArticleDraft: async () => ({
        ...article,
        brandCheck: { ...article.brandCheck, status: 'passed', violations: [] },
      }),
    } as unknown as ClientService;

    const result = await handleContentTool(passing, 'create_article_draft', {
      content: '<p>Body</p>',
      label: 'One',
      slug: 'one',
      summary: 'S',
    });

    expect(result.content[0].text).not.toContain('Brand check');
  });
});

describe('publish_article delivery', () => {
  it('delivers and schedules an article to a connected credential when credentialId is provided', async () => {
    const deliverArticle = vi.fn().mockResolvedValue({
      id: 'release-x-1',
      status: 'scheduled',
    });
    const publishArticle = vi.fn();
    const client = {
      deliverArticle,
      publishArticle,
    } as unknown as ClientService;

    const result = await handleContentTool(client, 'publish_article', {
      articleId: 'article-1',
      credentialId: 'cred-x-1',
      mode: 'schedule',
      scheduledDate: '2027-01-15T14:30:00.000Z',
    });

    expect(publishArticle).not.toHaveBeenCalled();
    expect(deliverArticle).toHaveBeenCalledWith('article-1', {
      credentialId: 'cred-x-1',
      mode: 'schedule',
      scheduledDate: '2027-01-15T14:30:00.000Z',
    });
    expect(result.content[0].text).toContain(
      'scheduled for 2027-01-15T14:30:00.000Z',
    );
  });

  it('delivers from the named brand, not the active one', async () => {
    const deliverArticle = vi
      .fn()
      .mockResolvedValue({ id: 'release-1', status: 'draft' });
    const client = { deliverArticle } as unknown as ClientService;

    await handleContentTool(client, 'publish_article', {
      articleId: 'article-1',
      brandId: 'brand-2',
      credentialId: 'cred-1',
      mode: 'draft',
    });

    expect(deliverArticle).toHaveBeenCalledWith('article-1', {
      brandId: 'brand-2',
      credentialId: 'cred-1',
      mode: 'draft',
    });
  });

  it('rejects mode=schedule without scheduledDate', async () => {
    const client = {
      deliverArticle: vi.fn(),
    } as unknown as ClientService;

    await expect(
      handleContentTool(client, 'publish_article', {
        articleId: 'article-1',
        credentialId: 'cred-x-1',
        mode: 'schedule',
      }),
    ).rejects.toThrow('scheduledDate is required');
  });
});
