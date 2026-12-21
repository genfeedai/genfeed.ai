import { ArticleGenerationType } from '@api/collections/articles/dto/generate-articles.dto';
import type { ArticleDocument } from '@api/collections/articles/schemas/article.schema';
import { ArticleReviewService } from '@api/collections/articles/services/article-review.service';
import type { ArticleTextGenerationService } from '@api/collections/articles/services/article-text-generation.service';

describe('ArticleReviewService', () => {
  it('generates and parses a bounded review rubric', async () => {
    const textGeneration = {
      generateTextWithModel: vi.fn().mockResolvedValue({
        charge: {
          amount: 3,
          inputTokens: 100,
          modelKey: 'review-model',
          outputTokens: 50,
        },
        output: JSON.stringify({
          issues: [
            {
              category: 'clarity',
              message: 'Tighten the opening',
              recommendation: 'Lead with the result',
              severity: 'high',
            },
          ],
          revisionInstructions: 'Rewrite the opening.',
          score: 82,
          strengths: ['Useful examples'],
          summary: 'Strong draft with a slow opening.',
        }),
      }),
    } as unknown as ArticleTextGenerationService;
    const service = new ArticleReviewService(textGeneration);
    const onBilling = vi.fn();

    const result = await service.reviewExistingArticle(
      {
        brand: 'brand_1',
        category: 'post',
        content: 'Article body',
        label: 'Article title',
        summary: 'Article summary',
      } as unknown as ArticleDocument,
      'org_1',
      { generationModel: 'generation-model', reviewModel: 'review-model' },
      { promptBuilder: {} },
      'clarity',
      onBilling,
    );

    expect(result).toMatchObject({
      revisionInstructions: 'Rewrite the opening.',
      score: 82,
      strengths: ['Useful examples'],
    });
    expect(onBilling).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 3, modelKey: 'review-model' }),
    );
  });
  it('reads a rubric and a revision wrapped in a code fence', async () => {
    const fenced = (value: object) =>
      `\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;
    const textGeneration = {
      generateTextWithModel: vi
        .fn()
        .mockResolvedValueOnce({
          charge: { amount: 1 },
          output: fenced({ score: 82, strengths: ['Useful examples'] }),
        })
        .mockResolvedValueOnce({
          charge: { amount: 1 },
          output: fenced({ content: 'New body', label: 'New title' }),
        }),
    } as unknown as ArticleTextGenerationService;
    const service = new ArticleReviewService(textGeneration);
    const modelConfig = {
      generationModel: 'generation-model',
      reviewModel: 'review-model',
      updateModel: 'update-model',
    };

    const reviewed = await service.reviewExistingArticle(
      {
        category: 'post',
        content: 'Body',
        label: 'Title',
        summary: 'Summary',
      } as unknown as ArticleDocument,
      'org_1',
      modelConfig,
      { promptBuilder: {} },
    );
    const revised = await service.reviseDraft({
      draft: { content: 'Body', label: 'Title', summary: 'Summary' },
      modelConfig,
      organizationId: 'org_1',
      prompt: 'Write it',
      review: reviewed,
      type: ArticleGenerationType.STANDARD,
    });

    expect(reviewed).toMatchObject({
      score: 82,
      strengths: ['Useful examples'],
    });
    expect(revised.updated).toMatchObject({
      content: 'New body',
      label: 'New title',
    });
  });

  it('keeps only title, summary and content when the revision is not valid JSON', async () => {
    const textGeneration = {
      generateTextWithModel: vi.fn().mockResolvedValue({
        charge: { amount: 1 },
        output: 'Here is the revised article, no JSON.',
      }),
    } as unknown as ArticleTextGenerationService;
    const service = new ArticleReviewService(textGeneration);
    // The workflow passes the whole stored draft, slug and tags included.
    const storedDraft = {
      content: 'Body',
      label: 'Title',
      slug: 'title',
      summary: 'Summary',
      tags: ['a'],
    };

    const result = await service.reviseDraft({
      draft: storedDraft,
      modelConfig: {
        generationModel: 'generation-model',
        updateModel: 'update-model',
      },
      organizationId: 'org_1',
      prompt: 'Write it',
      review: {
        issues: [],
        revisionInstructions: '',
        score: 50,
        strengths: [],
        summary: '',
      },
      type: ArticleGenerationType.STANDARD,
    });

    expect(result.updated).toStrictEqual({
      content: 'Body',
      label: 'Title',
      summary: 'Summary',
    });
  });

  it('skips the revision LLM call when a passing review has no high or medium issues', async () => {
    const textGeneration = {
      generateTextWithModel: vi
        .fn()
        .mockRejectedValue(new Error('should not run')),
    } as unknown as ArticleTextGenerationService;
    const service = new ArticleReviewService(textGeneration);
    const storedDraft = {
      content: '<p>Crisp body</p>',
      label: 'Crisp title',
      slug: 'crisp-title',
      summary: 'Crisp summary',
      tags: ['ai'],
    };

    const result = await service.reviseDraft({
      draft: storedDraft,
      modelConfig: {
        generationModel: 'generation-model',
        updateModel: 'update-model',
      },
      organizationId: 'org_1',
      prompt: 'Write it',
      review: {
        issues: [
          {
            category: 'tone',
            message: 'Optional stylistic nit',
            recommendation: 'Consider a punchier closer',
            severity: 'low',
          },
        ],
        revisionInstructions: 'Optional polish only.',
        score: 90,
        strengths: ['Clear structure'],
        summary: 'Ready to publish.',
      },
      type: ArticleGenerationType.STANDARD,
    });

    expect(result).toStrictEqual({
      charge: {
        amount: 0,
        inputTokens: 0,
        modelKey: 'update-model',
        outputTokens: 0,
      },
      updated: {
        content: '<p>Crisp body</p>',
        label: 'Crisp title',
        summary: 'Crisp summary',
      },
    });
  });

  it('still runs the revision LLM when a high-scoring review flags a medium or high issue', async () => {
    const textGeneration = {
      generateTextWithModel: vi.fn().mockResolvedValue({
        charge: {
          amount: 2,
          inputTokens: 120,
          modelKey: 'update-model',
          outputTokens: 80,
        },
        output: JSON.stringify({
          content: '<p>Fixed body</p>',
          label: 'Fixed title',
          summary: 'Fixed summary',
        }),
      }),
    } as unknown as ArticleTextGenerationService;
    const service = new ArticleReviewService(textGeneration);

    const result = await service.reviseDraft({
      draft: {
        content: '<p>Original body</p>',
        label: 'Original title',
        summary: 'Original summary',
      },
      modelConfig: {
        generationModel: 'generation-model',
        updateModel: 'update-model',
      },
      organizationId: 'org_1',
      prompt: 'Write it',
      review: {
        issues: [
          {
            category: 'accuracy',
            message: 'Missing citation',
            recommendation: 'Add the source',
            severity: 'medium',
          },
        ],
        revisionInstructions: 'Add the missing citation.',
        score: 88,
        strengths: ['Strong hook'],
        summary: 'One medium accuracy fix needed.',
      },
      type: ArticleGenerationType.STANDARD,
    });

    expect(result.charge.amount).toBe(2);
    expect(result.updated).toStrictEqual({
      content: '<p>Fixed body</p>',
      label: 'Fixed title',
      summary: 'Fixed summary',
    });
  });
});
