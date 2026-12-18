export enum ModelProvider {
  REPLICATE = 'replicate',
  FAL = 'fal',
  FLIQ = 'fliq',
  CRUN = 'crun',
  OPENROUTER = 'openrouter',
  GENFEED_AI = 'genfeed-ai',
  /** Direct integration (no fal/Replicate intermediary) — e.g. Mureka V9. */
  MUREKA = 'mureka',
  /** Direct integration — HeyGen avatar video, speech and model video. */
  HEYGEN = 'heygen',
  /** Direct integration — ElevenLabs text-to-speech (`elevenlabs/eleven_*`). */
  ELEVENLABS = 'elevenlabs',
  /** Direct integration — Higgsfield Soul, DoP, and Genjutsu. */
  HIGGSFIELD = 'higgsfield',
  GOOGLE = 'google',
  XAI = 'xai',
  BFL = 'bfl',
  RUNWAY = 'runway',
  OPENAI = 'openai',
  /** Direct integration, bring your own key only: no platform key, no credits. */
  VOYAGER = 'voyager',
}

/**
 * Operator-controlled model availability. Persisted values intentionally match
 * the Prisma enum exactly; UI labels title-case these values at the boundary.
 */
export enum ModelLifecycle {
  RECOMMENDED = 'RECOMMENDED',
  AVAILABLE = 'AVAILABLE',
  LEGACY = 'LEGACY',
  RETIRED = 'RETIRED',
}

/** How urgently a model the system pins to an operation needs attention. */
export enum SystemModelPinStatus {
  UPGRADE = 'upgrade',
  REVIEW = 'review',
  UNVERIFIED = 'unverified',
  CURRENT = 'current',
}

export enum ModelCategory {
  TEXT = 'text',
  EMBEDDING = 'embedding',
  IMAGE = 'image',
  IMAGE_EDIT = 'image-edit',
  IMAGE_UPSCALE = 'image-upscale',
  VIDEO = 'video',
  VIDEO_EDIT = 'video-edit',
  VIDEO_UPSCALE = 'video-upscale',
  MUSIC = 'music',
  VOICE = 'voice',
  /** Talking-avatar video (HeyGen Avatar IV / Avatar V). */
  AVATAR = 'avatar',
  /** Photo to textured GLB (angle sheet, then image-to-3D). */
  MODEL_3D = 'model-3d',
}

export enum QualityTier {
  BASIC = 'basic',
  STANDARD = 'standard',
  HIGH = 'high',
  ULTRA = 'ultra',
}

export enum CostTier {
  LOW = 'low',
  MEDIUM = 'medium',
  HIGH = 'high',
}

export enum SpeedTier {
  FAST = 'fast',
  MEDIUM = 'medium',
  SLOW = 'slow',
}

export enum PricingType {
  FLAT = 'flat',
  PER_MEGAPIXEL = 'per-megapixel',
  PER_REQUEST = 'per-request',
  PER_SECOND = 'per-second',
}
