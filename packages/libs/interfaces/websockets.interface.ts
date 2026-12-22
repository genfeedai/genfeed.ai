export interface ClientInfo {
  userId: string;
  organizationId?: string;
  socketId: string;
}

export interface VideoProgressEvent {
  path: string;
  progress: number;
  userId: string;
  room?: string;
}

export interface VideoCompleteEvent {
  path: string;
  result: unknown;
  userId: string;
  room?: string;
}

export interface MediaFailedEvent {
  path: string;
  error: unknown;
  userId: string;
  room?: string;
}

/** A recipient's notification inbox gained an item; clients re-read it. */
export interface NotificationInboxUpdateData {
  organizationId: string;
  userIds: string[];
}

export interface IngredientStatusData {
  ingredientId: string;
  status: string;
  userId: string;
  metadata?: unknown;
}

export interface PostStatusData {
  postId: string;
  status: string;
  userId: string;
  metadata?: unknown;
}

export interface TrainingStatusData {
  trainingId: string;
  status: string;
  userId: string;
  progress?: number;
}

export interface FileProcessingData {
  jobId: string;
  type: string;
  status: string;
  progress?: number;
  userId: string;
  ingredientId: string;
}

export interface AssetStatusData {
  assetId: string;
  status: string;
  userId: string;
  metadata?: {
    assetId: string;
    category: string;
    parentId?: string;
    parentType?: string;
  };
  timestamp?: string;
}

export interface ConnectionStatus {
  totalClients: number;
  totalUsers: number;
  users: Array<{
    userId: string;
    connections: number;
  }>;
}

/**
 * Background task update data from Redis channel
 * Matches IBackgroundTaskUpdatePayload from notification-events.interface.ts
 */
export interface BackgroundTaskUpdateData {
  activityId?: string;
  currentPhase?: string;
  estimatedDurationMs?: number;
  error?: string;
  etaConfidence?: 'low' | 'medium' | 'high';
  lastEtaUpdateAt?: string;
  label?: string;
  progress?: number;
  remainingDurationMs?: number;
  resultId?: string;
  resultType?: string;
  room?: string;
  startedAt?: string;
  status: string;
  taskId?: string;
  timestamp: string;
  userId: string;
}
