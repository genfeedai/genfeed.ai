import type { ContentTextCharge } from '@api/collections/content-intelligence/interfaces/content-text-charge.interface';
import { createContentTextLedger } from '@api/collections/content-intelligence/services/content-text-charge.fixture';
import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { ActivitySource } from '@genfeedai/contracts';
import { LLM_DEFAULTS } from '@genfeedai/contracts/constants';

const CHARGE: ContentTextCharge = {
  brandId: 'brand',
  credits: 3,
  description: 'Content generation',
  organizationId: 'org',
  source: ActivitySource.POST_GENERATION,
  userId: 'user',
  workloadId: 'request-1',
  workloadType: 'content-intelligence-generate',
};

const perText = (texts: string[]) => texts.length;

describe('ContentTextChargeService', () => {
  it('charges one amount for the finished result', async () => {
    const ledger = createContentTextLedger();

    const texts = await ledger.contentTextCharge.run(
      CHARGE,
      async () => ['a', 'b', 'c'],
      perText,
    );

    expect(texts).toEqual(['a', 'b', 'c']);
    expect(ledger.charges).toEqual([3]);
    expect(ledger.balance()).toBe(97);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('charges only for what was written when fewer texts come back', async () => {
    const ledger = createContentTextLedger();

    await ledger.contentTextCharge.run(CHARGE, async () => ['a'], perText);

    expect(ledger.balance()).toBe(99);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('never charges more than it held', async () => {
    const ledger = createContentTextLedger();

    await ledger.contentTextCharge.run(
      CHARGE,
      async () => ['a', 'b', 'c', 'd', 'e'],
      perText,
    );

    expect(ledger.balance()).toBe(97);
  });

  it('gives everything back when the result costs nothing', async () => {
    const ledger = createContentTextLedger();

    await ledger.contentTextCharge.run(CHARGE, async () => [], perText);

    expect(ledger.charges).toEqual([]);
    expect(ledger.balance()).toBe(100);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('gives everything back when writing fails', async () => {
    const ledger = createContentTextLedger();

    await expect(
      ledger.contentTextCharge.run(
        CHARGE,
        async () => {
          throw new Error('Provider unavailable');
        },
        perText,
      ),
    ).rejects.toThrow('Provider unavailable');

    expect(ledger.balance()).toBe(100);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('refuses before writing when the balance is too low', async () => {
    const ledger = createContentTextLedger({ balance: 2 });
    const written: string[] = [];

    await expect(
      ledger.contentTextCharge.run(
        CHARGE,
        async () => {
          written.push('a');
          return written;
        },
        perText,
      ),
    ).rejects.toBeInstanceOf(InsufficientCreditsException);

    expect(written).toEqual([]);
    expect(ledger.balance()).toBe(2);
  });

  it('is free on the own key of the organization, even with no balance', async () => {
    const ledger = createContentTextLedger({
      balance: 0,
      ownKeyModels: ['anthropic/claude-own'],
    });

    const texts = await ledger.contentTextCharge.run(
      { ...CHARGE, model: 'anthropic/claude-own' },
      async (model) => [model],
      perText,
    );

    expect(texts).toEqual(['anthropic/claude-own']);
    expect(ledger.charges).toEqual([]);
  });

  it('writes with the model the price was checked for', async () => {
    const ledger = createContentTextLedger();

    const texts = await ledger.contentTextCharge.run(
      CHARGE,
      async (model) => [model],
      perText,
    );

    expect(texts).toEqual([LLM_DEFAULTS.contentWriting]);
  });

  it('charges once when the same work runs again', async () => {
    const ledger = createContentTextLedger();
    const run = () =>
      ledger.contentTextCharge.run(CHARGE, async () => ['a', 'b'], perText);

    await run();
    await run();

    expect(ledger.balance()).toBe(98);
  });
});
