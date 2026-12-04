import { parseBrandPublishPolicy } from '@genfeedai/contracts/api-types/contracts/brand-publish-policy.contract';
import type {
  BrandKitFieldKey,
  IBrandOsRevision,
} from '@genfeedai/contracts/interfaces';
import { readNonEmptyString } from '@genfeedai/utils/data/extract.util';

/**
 * A brand's voice as the approved Brand OS revision states it. Every assembler
 * that describes the voice (the harness brief, the agent context layers) reads
 * it here, so one brand never has two tones.
 */
export interface ApprovedBrandOsVoice {
  audience?: string[];
  bannedPhrases?: string[];
  doNotSoundLike?: string[];
  messagingPillars?: string[];
  sampleOutput?: string;
  style?: string;
  tone?: string;
  values?: string[];
}

function readField(revision: IBrandOsRevision, key: BrandKitFieldKey): unknown {
  return revision.content.fields[key]?.currentValue;
}

function readText(
  revision: IBrandOsRevision,
  key: BrandKitFieldKey,
): string | undefined {
  return readNonEmptyString(readField(revision, key));
}

function readStrings(
  revision: IBrandOsRevision,
  key: BrandKitFieldKey,
): string[] | undefined {
  const value = readField(revision, key);
  if (!Array.isArray(value)) return undefined;
  const items = value.filter(
    (item): item is string => typeof item === 'string' && item.length > 0,
  );
  return items.length > 0 ? items : undefined;
}

export function readApprovedBrandOsVoice(
  revision: IBrandOsRevision,
): ApprovedBrandOsVoice {
  const bannedPhrases = parseBrandPublishPolicy(
    revision.content.policy,
  )?.bannedPhrases;
  return {
    audience: readStrings(revision, 'voiceAudience'),
    bannedPhrases:
      bannedPhrases && bannedPhrases.length > 0 ? bannedPhrases : undefined,
    doNotSoundLike: readStrings(revision, 'voiceDoNotSoundLike'),
    messagingPillars: readStrings(revision, 'voiceMessagingPillars'),
    sampleOutput: readText(revision, 'voiceSampleOutput'),
    style: readText(revision, 'voiceStyle'),
    tone: readText(revision, 'voiceTone'),
    values: readStrings(revision, 'voiceValues'),
  };
}
