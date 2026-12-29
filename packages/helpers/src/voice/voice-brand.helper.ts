export interface BrandedVoice {
  brandId?: string | null;
  voiceSource?: string;
}

/** An imported voice without a brand serves every brand of the organization. */
export function isSharedVoice(voice: BrandedVoice): boolean {
  return voice.voiceSource === 'imported' && !voice.brandId;
}

/** A saved voice this brand can use: its own, or a shared one. */
export function isVoiceOfBrand(
  voice: BrandedVoice,
  brandId: string | undefined,
): boolean {
  return isSharedVoice(voice) || voice.brandId === brandId;
}
