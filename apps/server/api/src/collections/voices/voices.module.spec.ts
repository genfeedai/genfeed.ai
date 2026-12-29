import { VoiceActionClaimService } from '@api/collections/voices/services/voice-action-claim.service';
import { VoiceGenerationService } from '@api/collections/voices/services/voice-generation.service';
import { VoicesModule } from '@api/collections/voices/voices.module';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';

describe('VoicesModule', () => {
  it('builds voice generation with its own claim service', async () => {
    const module = await Test.createTestingModule({
      providers: Reflect.getMetadata(MODULE_METADATA.PROVIDERS, VoicesModule),
    })
      .useMocker(() => ({}))
      .compile();

    expect(module.get(VoiceGenerationService)).toBeInstanceOf(
      VoiceGenerationService,
    );
    expect(module.get(VoiceActionClaimService)).toBeInstanceOf(
      VoiceActionClaimService,
    );
  });
});
