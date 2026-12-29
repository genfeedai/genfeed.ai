import { CreditsModule } from '@api/collections/credits/credits.module';
import { SkillChargeService } from '@api/services/skill-executor/skill-charge.service';
import { SkillWorkflowModule } from '@api/services/skill-executor/skill-executor.module';
import { MODULE_METADATA } from '@nestjs/common/constants';

describe('SkillWorkflowModule', () => {
  it('gives its handlers what they need to charge the organization', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, SkillWorkflowModule),
    ).toContain(SkillChargeService);
    expect(
      Reflect.getMetadata(MODULE_METADATA.IMPORTS, SkillWorkflowModule),
    ).toContain(CreditsModule);
  });
});
