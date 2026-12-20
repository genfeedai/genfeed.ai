import { OrganizationModuleAccessModule } from '@api/common/organization-modules/organization-module-access.module';
import { RouterModule } from '@api/services/router/router.module';
import { VideoLengthGateService } from '@api/services/router/video-length-gate.service';

describe('RouterModule', () => {
  it('shares the video length gate with the agent and MCP modules', () => {
    expect(Reflect.getMetadata('exports', RouterModule)).toContain(
      VideoLengthGateService,
    );
    expect(Reflect.getMetadata('providers', RouterModule)).toContain(
      VideoLengthGateService,
    );
    expect(Reflect.getMetadata('imports', RouterModule)).toContain(
      OrganizationModuleAccessModule,
    );
  });
});
