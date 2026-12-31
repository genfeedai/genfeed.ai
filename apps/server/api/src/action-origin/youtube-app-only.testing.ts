import type { ActionOriginContext } from '@genfeedai/contracts';
import { ActionOrigin } from '@genfeedai/contracts';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';

/** Callers that start outside the Genfeed app and never see YouTube. */
export const OUTSIDE_CALLERS: ReadonlyArray<
  readonly [string, ActionOriginContext]
> = [
  ['MCP', { origin: ActionOrigin.MCP }],
  ['API key', { origin: ActionOrigin.API }],
  ['CLI', { origin: ActionOrigin.CLI }],
  [
    'agent turn started from MCP',
    {
      generationEntry: {
        attribution: GenerationEntryAttribution.SERVER_VERIFIED,
        channel: GenerationEntryChannel.MCP,
      },
      origin: ActionOrigin.AGENT,
    },
  ],
  [
    'agent turn started from a chat app',
    {
      generationEntry: {
        attribution: GenerationEntryAttribution.SERVER_VERIFIED,
        channel: GenerationEntryChannel.CHAT_APP,
      },
      origin: ActionOrigin.AGENT,
    },
  ],
];

/** Callers inside the Genfeed app, who still work with YouTube. */
export const IN_APP_CALLERS: ReadonlyArray<
  readonly [string, ActionOriginContext]
> = [
  ['web UI', { origin: ActionOrigin.UI }],
  [
    'agent turn started in the app',
    {
      generationEntry: {
        attribution: GenerationEntryAttribution.CLIENT_REPORTED,
        channel: GenerationEntryChannel.WEB,
      },
      origin: ActionOrigin.AGENT,
    },
  ],
];

/**
 * SQL that leaves YouTube rows out of a read. A rate or score that skips YouTube
 * tests the platform inside a `CASE` or `FILTER` instead, and keeps the row.
 */
export const YOUTUBE_ROWS_LEFT_OUT =
  /AND lower\(COALESCE\(\([^)]*\)::text, ''\)\) <> 'youtube'/;
