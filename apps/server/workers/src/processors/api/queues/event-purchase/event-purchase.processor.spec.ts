import type { EventPurchaseJobData } from '@genfeedai/contracts/queue';
import { safeFetch } from '@libs/security/destination-guard';
import { EventPurchaseProcessor } from '@workers/processors/api/queues/event-purchase/event-purchase.processor';
import type { Job } from 'bullmq';
import { expect, it, vi } from 'vitest';

vi.mock('@libs/security/destination-guard', () => ({ safeFetch: vi.fn() }));

const job = {
  data: { orderId: 'order', checkoutId: 'checkout', amountCents: 499 },
} as Job<EventPurchaseJobData>;

function fixture(granted: boolean, token = 'secret', isDeleted = false) {
  const requests: { url: string; init: RequestInit }[] = [];
  vi.mocked(safeFetch).mockImplementation(async (url, init = {}) => {
    requests.push({ url: String(url), init });
    return new Response(null, { status: requests.length === 1 ? 503 : 200 });
  });
  const config: Record<string, string> = {
    META_CAPI_ACCESS_TOKEN: token,
    META_CAPI_PIXEL_ID: '123',
    META_CAPI_TEST_EVENT_CODE: 'TEST1',
  };
  const processor = new EventPurchaseProcessor(
    {
      eventOrderCheckout: {
        findFirst: async () => ({
          order: {
            id: 'order',
            isDeleted,
            currency: 'usd',
            email: 'a@example.org',
            locale: 'en',
            slug: 'christmas',
          },
          filmTier: null,
          paidAt: new Date(1700000000000),
          metaConsent: { granted },
        }),
      },
    } as never,
    { get: (key: string) => config[key] } as never,
    { debug: vi.fn() } as never,
  );
  return { processor, requests };
}

it('skips deleted orders and missing consent or configuration', async () => {
  const denied = fixture(false);
  await denied.processor.process(job);
  expect(denied.requests).toEqual([]);
  const disabled = fixture(true, '');
  await disabled.processor.process(job);
  expect(disabled.requests).toEqual([]);
  const deleted = fixture(true, 'secret', true);
  await deleted.processor.process(job);
  expect(deleted.requests).toEqual([]);
});

it('fails the job for retry and replays the same event without placing secrets in URLs or payloads', async () => {
  const { processor, requests } = fixture(true);
  await expect(processor.process(job)).rejects.toThrow('HTTP 503');
  await processor.process(job);
  expect(requests.map(({ init }) => init.body)).toEqual([
    requests[0].init.body,
    requests[0].init.body,
  ]);
  const { url, init } = requests[0];
  expect(url).toMatch(/^https:\/\/graph\.facebook\.com\/v[\d.]+\/123\/events$/);
  expect(init.method).toBe('POST');
  expect(init.headers).toMatchObject({ Authorization: 'Bearer secret' });
  expect(init.body).not.toContain('secret');
  expect(JSON.parse(String(init.body))).toMatchObject({
    test_event_code: 'TEST1',
    data: [
      {
        event_id: 'event-purchase-order',
        event_source_url: 'https://genfeed.ai/christmas',
      },
    ],
  });
});
