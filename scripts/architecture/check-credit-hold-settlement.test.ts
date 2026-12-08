import { describe, expect, it } from 'vitest';
import {
  checkBindReleaseSymmetry,
  checkQuoteGroupAbandonedSettlement,
  formatCreditHoldSettlementReport,
  runCreditHoldSettlementCheck,
} from './check-credit-hold-settlement';

describe('check-credit-hold-settlement', () => {
  it('fails when replaying pre-e120c087f8 GenerationQuoteGroupService.reconcile without abandoned-output failure settlement', () => {
    const preE120c087f8 = `
      export class GenerationQuoteGroupService {
        async reconcile(now = new Date()): Promise<number> {
          const holds = await this.prisma.creditReservation.findMany();
          let count = 0;
          for (const hold of holds) {
            if (hold.expiresAt <= now) {
              await this.expireDispatch(hold.id, hold.organizationId);
            } else {
              await this.settleGroup(hold.id, hold.organizationId);
            }
            count += 1;
          }
          return count;
        }
      }
    `;

    const violations = checkQuoteGroupAbandonedSettlement(
      'apps/server/api/src/collections/credits/services/generation-quote-group.service.ts',
      preE120c087f8,
    );

    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('abandoned_quote_group');
    expect(formatCreditHoldSettlementReport(violations)).toContain(
      'persistAbandonedQuoteGroupFailures',
    );
  });

  it('passes when GenerationQuoteGroupService.reconcile calls persistAbandonedQuoteGroupFailures through a helper', () => {
    const postE120c087f8 = `
      export class GenerationQuoteGroupService {
        async reconcile(now = new Date()): Promise<number> {
          for (const hold of holds) {
            const abandoned = await this.failAbandonedOutputs(hold);
            if (hold.expiresAt <= now) await this.expireDispatch(hold.id, hold.organizationId);
            if (hold.expiresAt > now || abandoned > 0) await this.settleGroup(hold.id, hold.organizationId);
          }
          return 0;
        }

        private async failAbandonedOutputs(hold: unknown): Promise<number> {
          return await persistAbandonedQuoteGroupFailures(this.prisma, hold);
        }
      }
    `;

    expect(
      checkQuoteGroupAbandonedSettlement(
        'apps/server/api/src/collections/credits/services/generation-quote-group.service.ts',
        postE120c087f8,
      ),
    ).toEqual([]);
  });

  it('fails when a generation collection binds output credits without a failure releaseOutput path', () => {
    const preFixMusicService = `
      export class MusicGenerationService {
        async startGeneration(params: any) {
          try {
            await this.generationBilling.bindOutput(request, { credits: 7, ingredientId: params.ingredientId });
            await this.webhooksService.processMediaForIngredient(params.ingredientId);
          } catch (error) {
            await this.handleFailedGeneration(params.ingredientId);
          }
        }
      }
    `;

    const violations = checkBindReleaseSymmetry([
      {
        content: preFixMusicService,
        file: 'apps/server/api/src/collections/musics/services/music-generation.service.ts',
      },
    ]);

    expect(violations).toHaveLength(1);
    expect(violations[0]?.rule).toBe('missing_failure_release');
    expect(formatCreditHoldSettlementReport(violations)).toContain(
      'GenerationBillingService.releaseOutput',
    );
  });

  it('passes on the current repository', () => {
    expect(runCreditHoldSettlementCheck()).toEqual([]);
  });
});
