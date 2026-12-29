import { ArticlesModule } from '@api/collections/articles/articles.module';
import { ArticleGenerationActivityService } from '@api/collections/articles/services/article-generation-activity.service';
import { AgentGenerationGatewayModule } from '@api/services/agent-generation-gateway/agent-generation-gateway.module';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';

describe('ArticlesModule', () => {
  it('gives the article route and the agent gateway one record of a run', () => {
    const read = (key: string, target: object): unknown[] =>
      Reflect.getMetadata(key, target) ?? [];

    expect(read(MODULE_METADATA.PROVIDERS, ArticlesModule)).toContain(
      ArticleGenerationActivityService,
    );
    expect(read(MODULE_METADATA.EXPORTS, ArticlesModule)).toContain(
      ArticleGenerationActivityService,
    );
    expect(
      read(MODULE_METADATA.IMPORTS, AgentGenerationGatewayModule),
    ).toContain(ArticlesModule);
  });
});
