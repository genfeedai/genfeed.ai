import { IngredientsModule } from '@api/collections/ingredients/ingredients.module';
import { McpApprovalsModule } from '@api/collections/mcp-approvals/mcp-approvals.module';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('McpApprovalsModule', () => {
  it('imports the ingredients module that source-video edit quoting reads from', () => {
    const imports =
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, McpApprovalsModule) ?? [];

    expect(imports).toContain(IngredientsModule);
  });
});
