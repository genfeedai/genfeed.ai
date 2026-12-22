import { EventCheckoutService } from '@api/events/event-checkout.service';
import { EventFilmDiscountService } from '@api/events/event-film-discount.service';
import { EventsModule } from '@api/events/events.module';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';

describe('EventsModule', () => {
  it('provides the film discount service that checkout depends on', () => {
    const providers = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      EventsModule,
    );

    expect(providers).toContain(EventCheckoutService);
    expect(providers).toContain(EventFilmDiscountService);
  });
});
