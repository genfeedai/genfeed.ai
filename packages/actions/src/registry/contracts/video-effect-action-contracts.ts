import { ORBIT_BLOCKOUT_MOVES } from '@genfeedai/contracts/constants';
import type { ActionContractSchemas } from './action-contract.interface';
import {
  arraySchema,
  closedObjectSchema,
  enumSchema,
  JSON_DOCUMENT_SCHEMA,
  NUMBER_SCHEMA,
  STRING_SCHEMA,
} from './schema-builders';

/** A Library asset id, a URL, or a media value from an earlier node. */
const MEDIA_VALUE_SCHEMA = { anyOf: [STRING_SCHEMA, JSON_DOCUMENT_SCHEMA] };

/** Every effect returns the new Library video, like the sound overlay. */
const VIDEO_EFFECT_OUTPUT = closedObjectSchema({
  id: STRING_SCHEMA,
  status: STRING_SCHEMA,
  videoUrl: STRING_SCHEMA,
});

const VIDEO_EFFECT_CONTRACTS: Readonly<Record<string, ActionContractSchemas>> =
  {
    'effect-label-composite': {
      inputSchema: closedObjectSchema({
        brandId: STRING_SCHEMA,
        label: MEDIA_VALUE_SCHEMA,
        marker: MEDIA_VALUE_SCHEMA,
        shape: enumSchema(['box', 'can'] as const),
        video: MEDIA_VALUE_SCHEMA,
      }),
      outputSchema: VIDEO_EFFECT_OUTPUT,
    },
    'effect-split-screen': {
      inputSchema: closedObjectSchema({
        audioFrom: enumSchema(['first', 'none', 'second'] as const),
        brandId: STRING_SCHEMA,
        height: NUMBER_SCHEMA,
        layout: enumSchema(['horizontal', 'vertical'] as const),
        videos: arraySchema(MEDIA_VALUE_SCHEMA),
        width: NUMBER_SCHEMA,
      }),
      outputSchema: VIDEO_EFFECT_OUTPUT,
    },
    'effect-text-overlay': {
      inputSchema: closedObjectSchema({
        brandId: STRING_SCHEMA,
        fontSize: NUMBER_SCHEMA,
        position: enumSchema(['bottom', 'center', 'top'] as const),
        text: STRING_SCHEMA,
        textColor: STRING_SCHEMA,
        video: JSON_DOCUMENT_SCHEMA,
      }),
      outputSchema: VIDEO_EFFECT_OUTPUT,
    },
    orbitBlockout: {
      inputSchema: closedObjectSchema({
        brandId: STRING_SCHEMA,
        // A workflow select hands its choice on as text.
        characters: { anyOf: [NUMBER_SCHEMA, STRING_SCHEMA] },
        duration: NUMBER_SCHEMA,
        height: NUMBER_SCHEMA,
        move: enumSchema(ORBIT_BLOCKOUT_MOVES),
        width: NUMBER_SCHEMA,
      }),
      outputSchema: VIDEO_EFFECT_OUTPUT,
    },
    'process-trim': {
      inputSchema: closedObjectSchema({
        brandId: STRING_SCHEMA,
        endTime: NUMBER_SCHEMA,
        // A workflow input can hand its number on as text.
        startTime: { anyOf: [NUMBER_SCHEMA, STRING_SCHEMA] },
        video: MEDIA_VALUE_SCHEMA,
      }),
      outputSchema: VIDEO_EFFECT_OUTPUT,
    },
  };

export function getVideoEffectActionContract(
  id: string,
): ActionContractSchemas | undefined {
  return VIDEO_EFFECT_CONTRACTS[id];
}
