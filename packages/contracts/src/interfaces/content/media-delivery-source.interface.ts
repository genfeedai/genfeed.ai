export interface MediaDeliverySource {
  id: string;
  organizationId: string | null;
  userId: string | null;
  brandId: string | null;
  metadataId: string | null;
  s3Key: string | null;
  thumbnailKey?: string | null;
  category: string;
  scope: string;
  version: number;
  generationCompletedAt: Date | null;
  fileSize: number | null;
  mimeType: string | null;
  isPublic: boolean;
  /** Ingredient lifecycle status, used to distinguish in-flight media (PENDING) from broken keys (FAILED). */
  status?: string | null;
  /** Set once the retention sweep deleted the stored file; the key stays on the row. */
  storageExpiredAt?: Date | null;
}
