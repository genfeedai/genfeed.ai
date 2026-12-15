import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import { MusicGenerationCreditsService } from '@api/collections/musics/services/music-generation-credits.service';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { generationQuoteIdentityHash } from '@api/helpers/utils/credits/approved-generation-quote.util';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { IReserveCreditsInput } from '@genfeedai/contracts/interfaces/billing';
import { ConflictException, HttpStatus } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const MODEL = 'test/music-model';
const ORGANIZATION_ID = 'org-1';

describe('MusicGenerationCreditsService', () => {
  const creditsUtilsService = {
    checkOrganizationCreditsAvailable: vi.fn(),
    getOrganizationCreditsBalance: vi.fn(),
    reserveCredits: vi.fn(),
  };
  const generationBilling = { bindOutput: vi.fn(), releaseOutput: vi.fn() };
  const modelsService = { findOne: vi.fn() };
  const modelDocument = {
    cost: 10,
    key: MODEL,
    provider: 'replicate',
  } as unknown as ModelDocument;
  const modelCreditQuote = testModelCreditQuote(modelsService as never);

  let service: MusicGenerationCreditsService;

  const deferredRequest = (creditsConfig: Record<string, unknown> = {}) => ({
    body: {},
    creditsConfig: { deferred: true, ...creditsConfig } as Record<
      string,
      unknown
    >,
    user: { userId: 'user-1' },
  });

  const ensure = (request: unknown, outputs = 2) =>
    service.ensureDeferredCredits({
      duration: 30,
      model: MODEL,
      modelDocument,
      organizationId: ORGANIZATION_ID,
      outputs,
      request: request as never,
    });

  beforeEach(() => {
    vi.clearAllMocks();
    modelsService.findOne.mockResolvedValue(modelDocument);
    creditsUtilsService.checkOrganizationCreditsAvailable.mockResolvedValue(
      true,
    );
    creditsUtilsService.getOrganizationCreditsBalance.mockResolvedValue(3);
    creditsUtilsService.reserveCredits.mockImplementation(
      async (input: IReserveCreditsInput) => ({
        amount: input.amount,
        id: 'reservation-1',
        metadata: input.metadata,
        status: 'RESERVED',
      }),
    );
    service = new MusicGenerationCreditsService(
      creditsUtilsService as never,
      generationBilling as never,
      modelCreditQuote,
    );
  });

  it('reserves the resolved model price for every output', async () => {
    const request = deferredRequest();

    await ensure(request);

    expect(request.creditsConfig).toMatchObject({
      amount: 20,
      deferred: false,
      modelKey: MODEL,
      modelQuote: { credits: 20 },
      reservationId: 'reservation-1',
    });
    expect(creditsUtilsService.reserveCredits).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 20, organizationId: ORGANIZATION_ID }),
    );
  });

  it('leaves a request the guard already priced untouched', async () => {
    const request = { creditsConfig: { amount: 5, deferred: false } };

    await ensure(request);

    expect(request.creditsConfig).toEqual({ amount: 5, deferred: false });
    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
  });

  it('refuses a balance below the price and reserves nothing', async () => {
    creditsUtilsService.checkOrganizationCreditsAvailable.mockResolvedValue(
      false,
    );
    const request = deferredRequest();

    const error = await ensure(request).catch((caught: unknown) => caught);

    expect((error as BusinessLogicException).getStatus()).toBe(
      HttpStatus.PAYMENT_REQUIRED,
    );
    expect((error as Error).message).toContain('20 required, 3 available');
    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
    expect(request.creditsConfig.deferred).toBe(true);
  });

  it('never refuses a free model for an empty balance', async () => {
    modelsService.findOne.mockResolvedValue({
      ...modelDocument,
      cost: 0,
      isFree: true,
    });
    creditsUtilsService.checkOrganizationCreditsAvailable.mockResolvedValue(
      false,
    );
    const request = deferredRequest();

    await ensure(request);

    expect(request.creditsConfig).toMatchObject({ amount: 0, deferred: false });
  });

  it('reports a balance spent between the check and the hold as 402', async () => {
    creditsUtilsService.reserveCredits.mockRejectedValue(
      new BusinessLogicException(
        'Insufficient credits',
        {},
        'INSUFFICIENT_CREDITS',
      ),
    );

    await expect(ensure(deferredRequest())).rejects.toMatchObject({
      status: HttpStatus.PAYMENT_REQUIRED,
    });
  });

  it('asks for a fresh quote when the approved price changed', async () => {
    const snapshot = await modelCreditQuote.quoteSnapshotByKey(MODEL, {
      duration: 30,
      organizationId: ORGANIZATION_ID,
      outputs: 2,
      provider: 'replicate',
      requests: 2,
    });
    modelsService.findOne.mockResolvedValue({ ...modelDocument, cost: 11 });
    const request = deferredRequest({
      approvedGenerationQuote: {
        billingMode: 'credits',
        maximumCredits: snapshot.credits,
        model: MODEL,
        pricingHash: generationQuoteIdentityHash(snapshot),
        provider: snapshot.provider,
        quantities: snapshot.quantities,
        unitCredits: snapshot.credits,
      },
    });

    await expect(ensure(request)).rejects.toBeInstanceOf(ConflictException);
    expect(creditsUtilsService.reserveCredits).not.toHaveBeenCalled();
  });

  it('binds each output to an equal share of the hold', async () => {
    const request = { creditsConfig: { amount: 20 } };

    await service.bindOutput(request as never, 'music-1', 2);

    expect(generationBilling.bindOutput).toHaveBeenCalledWith(request, {
      credits: 10,
      ingredientId: 'music-1',
    });
  });

  it('releases a failed output for its organization', async () => {
    await service.releaseOutput('music-1', ORGANIZATION_ID);

    expect(generationBilling.releaseOutput).toHaveBeenCalledWith(
      'music-1',
      ORGANIZATION_ID,
    );
  });
});
