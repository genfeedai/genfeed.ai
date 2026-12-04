import type { IngredientStatus } from '@genfeedai/contracts';
import { withPublicMediaUrl } from '@/utils/media-status';
import { get, post } from './client';
import { flattenSingle, type JsonApiDocument } from './json-api';

export interface Video {
  id: string;
  /**
   * Videos are ingredients, so the wire value is the Prisma-backed
   * `IngredientStatus` — SCREAMING_SNAKE, and a finished video is `GENERATED`,
   * not `COMPLETED`.
   *
   * @see packages/contracts/__tests__/enums/prisma-parity.enum.test.ts
   */
  status: IngredientStatus;
  text?: string;
  model: string;
  duration?: number;
  resolution?: string;
  url?: string;
  cdnUrl?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface CreateVideoRequest {
  text: string;
  // Must stay `brandId`: CreateVideoDto extends CreateIngredientDto, and the
  // global ValidationPipe validates with `whitelist: true`, which silently
  // strips any property the DTO does not declare.
  brandId: string;
  model?: string;
  duration?: number;
  resolution?: string;
}

export async function createVideo(
  request: CreateVideoRequest,
  signal?: AbortSignal
): Promise<Video> {
  const response = signal
    ? await post<JsonApiDocument>('/videos', request, { signal })
    : await post<JsonApiDocument>('/videos', request);
  return withPublicMediaUrl(flattenSingle<Video>(response));
}

export async function getVideo(id: string, signal?: AbortSignal): Promise<Video> {
  const response = await get<JsonApiDocument>(`/videos/${id}`, { signal });
  return withPublicMediaUrl(flattenSingle<Video>(response));
}
