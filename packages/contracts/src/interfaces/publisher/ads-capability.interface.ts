import type {
  DirectMessageCapability,
  DirectMessageCapabilityInput,
} from './direct-message-capability.interface';

/**
 * Whether a connected account's stored grant lets Genfeed read its ad
 * accounts. Same three verdicts as `DirectMessageCapability`.
 */
export type AdsCapability = DirectMessageCapability;

export type AdsCapabilityInput = DirectMessageCapabilityInput;
