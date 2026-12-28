import { CacheClientService } from '@api/services/cache/cache-client.service';
import { Test } from '@nestjs/testing';
import { ProviderCreditAlerts } from './provider-credit-alerts.service';

it('sends the original stream start to the atomic recovery decision', async () => {
  const commands: unknown[][] = [];
  const module = await Test.createTestingModule({
    providers: [
      ProviderCreditAlerts,
      {
        provide: CacheClientService,
        useValue: {
          isReady: true,
          instance: {
            eval: async (...args: unknown[]) => {
              commands.push(args);
            },
          },
        },
      },
    ],
  })
    .useMocker(() => ({}))
    .compile();
  try {
    const startedAt = Date.now() - 60000;
    await module.get(ProviderCreditAlerts).recovered('anthropic', startedAt);
    expect(commands[0]).toContain(new Date(startedAt).toISOString());
  } finally {
    await module.close();
  }
});
