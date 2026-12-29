import type { LoggerService } from '@libs/logger/logger.service';
import type { ClientService } from '@mcp/services/client.service';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
import type {
  McpAppResult,
  McpCardComposerChoice,
} from '@mcp/shared/interfaces/mcp-app.interface';
import { record, text } from '@mcp/ui/card-urls';

/** Enough to choose from; the list is the account's callable models. */
const MAX_BRIEF_MODELS = 12;

/**
 * The brief card's model chip lists the models the account can call for the
 * brief's format. The brief names none (the router picks), so the chip starts
 * on "Auto model". A failed read leaves the chip off the card; nothing else
 * about the card depends on it.
 */
export async function withBriefModels<T extends McpAppResult>(
  result: T,
  client: Pick<ClientService, 'executeAgentTool'>,
  logger: Pick<LoggerService, 'warn'>,
): Promise<T> {
  const rows: unknown = record(result.structuredContent?.genfeedCards).cards;
  const cards: unknown[] = Array.isArray(rows) ? rows : [];
  const first = record(cards[0]);
  const composer = record(first.composer);
  const format = text(composer.format);
  if (!text(composer.briefId) || !format) return result;
  try {
    const options = await client.executeAgentTool('get_generation_options', {});
    const rows = options.success ? record(options.data).models : undefined;
    const models: McpCardComposerChoice[] = (Array.isArray(rows) ? rows : [])
      .map(record)
      .filter((row) => text(row.type) === format && text(row.key))
      .slice(0, MAX_BRIEF_MODELS)
      .map((row) => ({
        label: text(row.label) || text(row.key),
        value: text(row.key),
      }));
    if (!models.length) return result;
    const next = [
      { ...first, composer: { ...composer, models } },
      ...cards.slice(1),
    ];
    return {
      ...result,
      structuredContent: {
        ...result.structuredContent,
        genfeedCards: {
          ...record(result.structuredContent?.genfeedCards),
          cards: next,
        },
      },
    };
  } catch (error: unknown) {
    logMcpFailure(
      logger,
      'warn',
      'Could not read the models for a brief card',
      error,
    );
    return result;
  }
}
