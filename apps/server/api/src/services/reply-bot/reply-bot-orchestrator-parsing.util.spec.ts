import { getActionDefinition } from '@genfeedai/actions';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { describe, expect, it } from 'vitest';
import {
  mergeReplyContext,
  numberValue,
  requiredString,
  serializeCandidate,
} from './reply-bot-orchestrator-parsing.util';

const PROVENANCE = {
  nodeId: 'node',
  runId: 'run',
  workflowId: 'workflow',
  workflowVersionId: 'version',
};

function contractFor(actionId: string) {
  const action = getActionDefinition(actionId);
  if (!action) throw new Error(`Missing action ${actionId}`);
  return compileActionContract(actionId, {
    inputSchema: action.inputSchema as Readonly<Record<string, unknown>>,
    outputSchema: action.outputSchema as Readonly<Record<string, unknown>>,
  });
}

describe('reply-bot-orchestrator-parsing.util', () => {
  describe('requiredString', () => {
    it('returns a non-empty string', () => {
      expect(requiredString('hi', 'field')).toBe('hi');
    });

    it('throws for a missing or empty value', () => {
      expect(() => requiredString(undefined, 'botConfigId')).toThrow(
        'Reply bot action requires botConfigId',
      );
      expect(() => requiredString('', 'botConfigId')).toThrow(
        'Reply bot action requires botConfigId',
      );
      expect(() => requiredString(42, 'botConfigId')).toThrow(
        'Reply bot action requires botConfigId',
      );
    });
  });

  describe('numberValue', () => {
    it('returns a finite number as-is', () => {
      expect(numberValue(3)).toBe(3);
    });

    it('defaults to 0 for non-finite or non-number values', () => {
      expect(numberValue(Number.NaN)).toBe(0);
      expect(numberValue('3')).toBe(0);
      expect(numberValue(undefined)).toBe(0);
    });
  });

  describe('mergeReplyContext', () => {
    it('joins both contexts with a blank line', () => {
      expect(mergeReplyContext('bot', 'candidate')).toBe('bot\n\ncandidate');
    });

    it('falls back to undefined when both are empty', () => {
      expect(mergeReplyContext(undefined, undefined)).toBeUndefined();
    });

    it('returns the one present context', () => {
      expect(mergeReplyContext('bot', undefined)).toBe('bot');
      expect(mergeReplyContext(undefined, 'candidate')).toBe('candidate');
    });
  });

  describe('serializeCandidate', () => {
    it('drops the fields a monitor left unset, so fetch-candidates passes its contract', () => {
      const content = serializeCandidate({
        authorId: 'author-1',
        authorUsername: 'reader',
        contentUrl: undefined,
        createdAt: new Date('2026-09-01T10:00:00.000Z'),
        id: 'tweet-1',
        inReplyToId: undefined,
        text: 'hello',
      } as Parameters<typeof serializeCandidate>[0]);

      expect(content.createdAt).toBe('2026-09-01T10:00:00.000Z');
      expect(() =>
        contractFor('reply-bot.bot.fetch-candidates').validateOutput(
          {
            botConfigId: 'bot-1',
            items: [
              {
                botConfigId: 'bot-1',
                content,
                credentialId: 'credential-1',
                organizationId: 'org-1',
              },
            ],
            platform: 'twitter',
            skipped: 0,
          },
          PROVENANCE,
        ),
      ).not.toThrow();
    });
  });
});
