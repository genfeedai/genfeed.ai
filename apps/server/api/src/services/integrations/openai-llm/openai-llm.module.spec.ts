import { MembersModule } from '@api/collections/members/members.module';
import { MembersService } from '@api/collections/members/services/members.service';
import { OpenAiOAuthController } from '@api/services/integrations/openai-llm/controllers/openai-oauth.controller';
import { OpenAiLlmModule } from '@api/services/integrations/openai-llm/openai-llm.module';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';

const metadata = (module: object, key: string): unknown[] =>
  Reflect.getMetadata(key, module) ?? [];

describe('OpenAiLlmModule', () => {
  // Nest builds a guard named in @UseGuards inside the module of its
  // controller, so the membership lookup has to be reachable from here.
  it('gives the roles guard of its controller the membership lookup', () => {
    expect(metadata(OpenAiLlmModule, MODULE_METADATA.CONTROLLERS)).toContain(
      OpenAiOAuthController,
    );
    expect(metadata(OpenAiLlmModule, MODULE_METADATA.IMPORTS)).toContain(
      MembersModule,
    );
    expect(metadata(MembersModule, MODULE_METADATA.EXPORTS)).toContain(
      MembersService,
    );
  });
});
