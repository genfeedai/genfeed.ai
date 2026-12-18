import { testId } from '@genfeedai/helpers/testing/test-id.helper';
import { describe, expect, it } from 'vitest';
import {
  extractAgentConversationId,
  extractRunId,
  truncateBreadcrumbLabel,
} from './app-protected-layout.breadcrumb';

const conversationId = testId('conversation');

describe('extractAgentConversationId', () => {
  it('reads brand-scoped agent conversation ids', () => {
    expect(
      extractAgentConversationId(`/default/default/agent/${conversationId}`),
    ).toBe(conversationId);
  });

  it('reads org-scoped agent conversation ids', () => {
    expect(
      extractAgentConversationId(`/default/~/agent/${conversationId}`),
    ).toBe(conversationId);
  });

  it('reads no id from the retired /full path', () => {
    expect(
      extractAgentConversationId(`/default/~/agent/${conversationId}/full`),
    ).toBeNull();
  });

  it('ignores the threads list', () => {
    expect(extractAgentConversationId('/default/~/agent/threads')).toBeNull();
  });

  it('ignores new / journey segments', () => {
    expect(extractAgentConversationId('/default/default/agent/new')).toBeNull();
    expect(
      extractAgentConversationId('/default/default/agent/journey'),
    ).toBeNull();
  });
});

describe('extractRunId', () => {
  it('reads the run id of a storyboard detail route', () => {
    expect(extractRunId('/default/default/storyboard/run-1')).toBe('run-1');
  });

  it('reads the run id of an automation run detail route', () => {
    expect(extractRunId('/default/default/automation/runs/run-1')).toBe(
      'run-1',
    );
  });

  it('ignores the run lists', () => {
    expect(extractRunId('/default/default/automation/runs')).toBeNull();
    expect(extractRunId('/default/default/storyboard')).toBeNull();
    expect(extractRunId('/default/default/agent/run-1')).toBeNull();
    expect(extractRunId(null)).toBeNull();
  });
});

describe('truncateBreadcrumbLabel', () => {
  it('keeps short labels intact', () => {
    expect(truncateBreadcrumbLabel('Boxer under armour')).toBe(
      'Boxer under armour',
    );
  });

  it('cuts long labels to 25 characters with an ellipsis', () => {
    expect(
      truncateBreadcrumbLabel(
        'image a image of a boxer with under armour black apparel',
      ),
    ).toBe('image a image of a boxer …');
  });
});
