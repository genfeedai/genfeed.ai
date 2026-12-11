import { ModelCategory } from '@genfeedai/contracts';
import { z } from 'zod';

export const BEATAPI_MODELS_URL = 'https://api.beatapi.io/v1/media/models';

export interface BeatApiCatalogEntry {
  category: ModelCategory.VIDEO;
  /** BeatAPI model id; the registry key is `beatapi/<id>`. */
  endpoint: string;
  inputSchema: Record<string, unknown>;
  label: string;
  requiresTopup: boolean;
  sourceUrl: string;
}

const listedModel = z.object({
  availability: z.string().optional(),
  id: z.string().min(1),
  input_schema: z.record(z.string(), z.unknown()).optional(),
  media_type: z.string(),
  name: z.string().min(1),
  requires_topup: z.boolean().optional(),
});

/**
 * The video models BeatAPI lists as available. BeatAPI's image and audio
 * models are left out because the platform's BeatAPI adapter runs video only:
 * a draft for one could be approved but never run.
 */
export function parseBeatApiCatalog(payload: unknown): BeatApiCatalogEntry[] {
  const list = z
    .object({ data: z.object({ data: z.array(z.unknown()) }) })
    .safeParse(payload);
  if (!list.success) return [];
  const entries: BeatApiCatalogEntry[] = [];
  for (const item of list.data.data.data) {
    const parsed = listedModel.safeParse(item);
    if (!parsed.success) continue;
    const model = parsed.data;
    if (model.media_type !== 'video' || model.availability !== 'available')
      continue;
    entries.push({
      category: ModelCategory.VIDEO,
      endpoint: model.id,
      inputSchema: model.input_schema ?? {},
      label: model.name,
      requiresTopup: model.requires_topup ?? false,
      sourceUrl: `${BEATAPI_MODELS_URL}#${model.id}`,
    });
  }
  return entries;
}
