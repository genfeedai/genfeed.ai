import { TimeoutInterceptor } from '@api/interceptors/timeout.interceptor';
import { AdsGatewayWriteController } from '@api/services/ads-gateway/ads-gateway-write.controller';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, map, timer } from 'rxjs';

describe('the time a Meta draft gets', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('answers after a slow last upload instead of being cut off', async () => {
    const answer = firstValueFrom(
      new TimeoutInterceptor(new Reflector()).intercept(
        {
          getHandler: () => AdsGatewayWriteController.prototype.createMetaDraft,
        } as unknown as ExecutionContext,
        { handle: () => timer(120_000).pipe(map(() => 'partial')) },
      ),
    );
    const settled = expect(answer).resolves.toBe('partial');
    await vi.advanceTimersByTimeAsync(120_000);
    await settled;
  });
});
