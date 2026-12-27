import { GENERATION_CANCELLED_BY_USER } from '@api/collections/ingredients/constants/generation-cancellation.constants';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { transitionIngredientStatus } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { WebhookGenerationSettlementService } from '@api/endpoints/webhooks/services/webhook-generation-settlement.service';
import { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import {
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';

export type Row = Record<string, unknown> & { id: string };
type Fields = Record<string, unknown>;

export const ORG = 'org-1';
export const USER = 'user-1';
export const BRAND = 'brand-1';
export const INGREDIENT = 'ingredient-1';
export const METADATA = 'metadata-1';
export const EXTERNAL_ID = 'provider-job-1';

/** Suspends the caller before a shared-state operation; the model schedules it. */
export type WorldHooks = {
  observed?: (value: unknown) => void;
  step?: (label: string) => Promise<void>;
  /** Replays a status write that does not check the status it replaces. */
  isStatusWriteUnchecked?: boolean;
};

function matches(row: Fields, where: Fields): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) return true;
    if (key === 'OR') {
      return (expected as Fields[]).some((option) => matches(row, option));
    }
    const actual = row[key] ?? null;
    if (expected !== null && typeof expected === 'object') {
      return actual !== (expected as { not: unknown }).not;
    }
    return actual === expected;
  });
}

const find = (table: Map<string, Row>, where: Fields): Row | null => {
  const row = [...table.values()].find((candidate) =>
    matches(candidate, { isDeleted: false, ...where }),
  );
  return row ? { ...row } : null;
};

const patchRow = (table: Map<string, Row>, id: string, data: Fields): Row => {
  const row = table.get(id);
  if (!row) throw new Error(`No row ${id}`);
  const next = { ...row, ...data };
  table.set(id, next);
  return { ...next };
};

const patchRows = (
  table: Map<string, Row>,
  where: Fields,
  data: Fields,
): { modifiedCount: number } => {
  const rows = [...table.values()].filter((row) => matches(row, where));
  for (const row of rows) patchRow(table, row.id, data);
  return { modifiedCount: rows.length };
};

/**
 * The real webhooks service over one generation: its rows, its credit hold and
 * everything it hands to the user or to another service. Only the edges are
 * fakes, and they keep what they are given so a test can read the outcome.
 */
export function createWebhookWorld(hooks: WorldHooks = {}) {
  const step = hooks.step ?? (async () => undefined);
  const observed = hooks.observed ?? (() => undefined);

  const ingredients = new Map<string, Row>();
  const metadata = new Map<string, Row>();
  const assets = new Map<string, Row>();
  /** Stored files by record id. */
  const files = new Map<string, Fields>();
  /** What the user is told over the websocket. */
  const events: Fields[] = [];
  const activities: Fields[] = [];
  /** Work handed to other services. */
  const handedOver: Fields[] = [];
  const costs: Fields[] = [];
  const operatorAlerts: Fields[] = [];
  const invalidated: string[] = [];
  /** Faults a test switches on. */
  const faults = {
    billing: false,
    database: false,
    thumbnail: false,
    upload: false,
  };
  const context = {
    owner: undefined as unknown,
    storyboard: null as unknown,
  };
  const logger = createMockLogger();

  const credits = {
    charges: 0,
    hold: 'reserved' as 'released' | 'reserved' | 'settled',
    isFailureRecorded: false,
  };
  /**
   * The hold rules of `GenerationBillingService`: a reserved hold settles once,
   * an output that lands after its hold ended is charged directly and once
   * (#5886), and a release only gives back a hold that is still reserved.
   */
  const billing = {
    recordProviderFailure: async () => {
      credits.isFailureRecorded = true;
    },
    releaseOutput: async () => {
      await step('release the hold');
      if (faults.billing) throw new Error('Billing is down');
      if (credits.hold === 'reserved') credits.hold = 'released';
    },
    settleOutput: async () => {
      await step('settle the hold');
      if (faults.billing) throw new Error('Billing is down');
      if (credits.hold === 'reserved') credits.hold = 'settled';
      if (ingredients.get(INGREDIENT)?.status === IngredientStatus.GENERATED) {
        credits.charges = 1;
      }
    },
  };

  const readIngredient = async (where: Fields) => {
    const row = find(ingredients, where);
    observed(row && [row.status, row.generationError]);
    return row;
  };
  const ingredientsService = {
    // The populated read only builds the operator alert; it decides nothing.
    findOne: async (where: Fields, populate?: unknown[]) => {
      if (populate) return find(ingredients, where);
      await step('read the generation');
      return readIngredient(where);
    },
    findOneSelect: async (where: Fields) => {
      await step('read the generation');
      return readIngredient(where);
    },
    patchAll: async ({ status, ...where }: Fields, data: Fields) => {
      await step(`write ${String(data.status ?? 'the failure reason')}`);
      const result = patchRows(
        ingredients,
        hooks.isStatusWriteUnchecked ? where : { ...where, status },
        data,
      );
      observed(result.modifiedCount);
      return result;
    },
  };
  const metadataService = {
    findOne: async (where: Fields) => find(metadata, where),
    findOneSelect: async (where: Fields) => {
      if (faults.database) throw new Error('Database is down');
      return find(metadata, where);
    },
    patch: async (id: string, data: Fields) => patchRow(metadata, id, data),
  };

  const store = (id: string, file: Fields) => {
    if (faults.upload) throw new Error('Upload failed');
    files.set(id, file);
  };

  const service = new WebhooksService(
    {
      updateFailureActivity: async (activity: Fields) =>
        activities.push({ outcome: 'failure', ...activity }),
      updateSuccessActivity: async (activity: Fields) =>
        activities.push({ outcome: 'success', ...activity }),
    } as never,
    {
      findOne: async (where: Fields) => find(assets, where),
      patch: async (id: string, data: Fields) => patchRow(assets, id, data),
      patchAll: async (where: Fields, data: Fields) =>
        patchRows(assets, where, data),
    } as never,
    {
      triggerAutoMergeIfReady: ({ id }: Row) =>
        handedOver.push({ id, to: 'auto-merge' }),
    } as never,
    {
      del: async (key: string) => invalidated.push(key),
      invalidateByTags: async (tags: string[]) => invalidated.push(...tags),
    } as never,
    { ingredientsEndpoint: 'https://cdn.example.com' } as never,
    {
      generateThumbnail: async (_url: string, id: string) => {
        if (faults.thumbnail) throw new Error('No frame');
        return { thumbnailUrl: `https://cdn.example.com/thumbs/${id}` };
      },
      resizeImageFromUrl: async (url: string, size: Fields) => ({
        resizedFrom: url,
        ...size,
      }),
      uploadToS3: async (id: string, folder: string, source: Fields) =>
        store(id, { folder, ...source }),
    } as never,
    new WebhookGenerationSettlementService(
      billing as never,
      {
        recordGenerationCost: async (cost: Fields) => costs.push(cost),
      } as never,
      logger,
    ),
    ingredientsService as never,
    logger,
    {
      uploadAndUpdateMetadata: async (
        id: string,
        category: string,
        url: string,
        metadataId: string,
      ) => {
        await step('upload the output');
        store(id, { category, url });
        patchRow(metadata, metadataId, { size: 1_024 });
        return { s3Key: `ingredients/${id}` };
      },
    } as never,
    {
      lookupMetadataAndIngredient: async (externalId: string) => {
        const found = find(metadata, { externalId });
        if (!found) throw new Error('Metadata not found');
        return {
          ingredient: find(ingredients, { metadataId: found.id }),
          metadata: found,
        };
      },
    } as never,
    metadataService as never,
    {
      dispatch: async (alert: { messages: Array<{ message: Fields }> }) =>
        operatorAlerts.push(alert.messages[0].message.payload as Fields),
    } as never,
    {
      authorizeProcessingUrl: async (_org: string, _id: string, url: string) =>
        url,
      findNotificationOwner: async () => context.owner,
      findStoryboardContext: async () => context.storyboard,
      notifyBotGatewayFailureIfNeeded: (id: string, reason: string) =>
        handedOver.push({ id, reason, to: 'bot failure' }),
      notifyBotGatewayIfNeeded: (id: string, category: string) =>
        handedOver.push({ category, id, to: 'bot' }),
      triggerAutoEvaluationIfEnabled: ({ id }: Row) =>
        handedOver.push({ id, to: 'evaluation' }),
    } as never,
    {
      publishAssetStatus: async (
        id: string,
        status: string,
        userId: string,
        details: Fields,
      ) => events.push({ id, status, userId, ...details }),
      publishMediaFailed: async (
        path: string,
        error: string,
        userId: string,
        room: string,
      ) => events.push({ error, path, room, status: 'failed', userId }),
      publishVideoComplete: async (
        path: string,
        result: Fields,
        userId: string,
        room: string,
      ) => events.push({ path, room, userId, ...result }),
    } as never,
  );

  /** Adds the generation and its metadata; returns nothing, read it back. */
  function seedGeneration(fields: Fields = {}, metadataFields: Fields = {}) {
    metadata.set(METADATA, {
      extension: MetadataExtension.PNG,
      externalId: EXTERNAL_ID,
      id: METADATA,
      isDeleted: false,
      ...metadataFields,
    });
    ingredients.set(INGREDIENT, {
      brandId: BRAND,
      category: IngredientCategory.IMAGE,
      generationError: null,
      id: INGREDIENT,
      isDeleted: false,
      metadataId: METADATA,
      organizationId: ORG,
      status: IngredientStatus.PROCESSING,
      userId: USER,
      ...fields,
    });
  }

  const generation = () => {
    const row = ingredients.get(INGREDIENT);
    if (!row) throw new Error('The generation is gone');
    return row;
  };

  /** Fails a generation that is still PROCESSING, as its other writers do. */
  const abandon = (generationError: string) =>
    transitionIngredientStatus(
      ingredientsService as unknown as Pick<IngredientsService, 'patchAll'>,
      {
        data: { generationError },
        from: IngredientStatus.PROCESSING,
        id: INGREDIENT,
        organizationId: ORG,
        to: IngredientStatus.FAILED,
      },
    );

  return {
    activities,
    assets,
    billing,
    cancelByUser: () => abandon(GENERATION_CANCELLED_BY_USER),
    context,
    costs,
    credits,
    events,
    faults,
    files,
    generation,
    handedOver,
    ingredients,
    invalidated,
    metadata,
    operatorAlerts,
    seedGeneration,
    service,
    timeOut: () => abandon(INGREDIENT_PROCESSING_TIMEOUT_ERROR),
  };
}

export type WebhookWorld = ReturnType<typeof createWebhookWorld>;
