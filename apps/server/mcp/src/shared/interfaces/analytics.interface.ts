/** One measurement of a published video. A metric nobody reported is absent. */
export interface VideoPerformance {
  id: string;
  contentType?: string | null;
  postId?: string | null;
  platform?: string | null;
  measuredAt?: string | null;
  views?: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  engagementRate?: number | null;
}
