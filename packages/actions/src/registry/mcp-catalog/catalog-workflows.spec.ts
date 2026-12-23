import { YOUTUBE_APP_ONLY_MESSAGE } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import { toMcpTool } from '../../adapters/to-mcp-tool';
import { McpToolInputError } from '../mcp-tool-input-error';
import { getToolByName } from '../tool-registry';
import {
  assertListedCatalogWorkflow,
  MCP_INSTALLABLE_WORKFLOWS,
  MCP_RUNNABLE_WORKFLOWS,
} from './catalog-workflows';

/** The shape Prisma gives a saved workflow: `c` and 24 characters. */
const SAVED_ID = `cworkflow${'1'.padStart(16, '0')}`;

interface Choice {
  const?: string;
  description: string;
  pattern?: string;
}

function choices(action: string, field: string): Choice[] {
  const tool = getToolByName('manage_workflow');
  if (!tool) throw new Error('manage_workflow is not registered');
  const input = toMcpTool(tool).inputSchema.properties.input as {
    anyOf: Array<{
      properties: Record<string, { anyOf: Choice[] }>;
      title: string;
    }>;
  };
  const option = input.anyOf.find(({ title }) => title === action);
  if (!option) throw new Error(`manage_workflow has no ${action}`);
  return option.properties[field].anyOf;
}

const listed = (options: Choice[]): Record<string, string> =>
  Object.fromEntries(
    options.flatMap((option) =>
      option.const ? [[option.const, option.description]] : [],
    ),
  );

describe('catalog workflows manage_workflow can start', () => {
  it('lists each one with what it does', () => {
    const run = choices('execute', 'workflowId');
    expect(listed(run)).toEqual(MCP_RUNNABLE_WORKFLOWS);
    expect(listed(run)['daily-trends-digest']).toContain('email');
    expect(SAVED_ID).toMatch(new RegExp(run[0].pattern ?? '(?!)'));
    expect(listed(choices('install', 'canonicalId'))).toEqual(
      MCP_INSTALLABLE_WORKFLOWS,
    );
  });

  it.each([
    ['execute_workflow', { workflowId: 'daily-trends-digest' }],
    ['execute_workflow', { workflowId: SAVED_ID }],
    ['execute_workflow', { workflowId: 'a'.repeat(24) }],
    ['install_system_workflow', { canonicalId: 'daily-trends-digest' }],
    ['create_post', { workflowId: 'anything' }],
  ])('%s accepts %j', (name, args) => {
    expect(() => assertListedCatalogWorkflow(name, args)).not.toThrow();
  });

  it.each([
    ['execute_workflow', { workflowId: 'clipper-analyze' }],
    ['execute_workflow', { workflowId: 'toString' }],
    ['execute_workflow', { workflowId: `${SAVED_ID}\n` }],
    ['install_system_workflow', { canonicalId: 'clipper-analyze' }],
  ])('%s refuses %j, which no definition lists', (name, args) => {
    expect(() => assertListedCatalogWorkflow(name, args)).toThrow(
      McpToolInputError,
    );
  });

  it('keeps the YouTube sync in the Genfeed app', () => {
    expect(() =>
      assertListedCatalogWorkflow('install_system_workflow', {
        canonicalId: 'youtube-analytics-sync',
      }),
    ).toThrow(YOUTUBE_APP_ONLY_MESSAGE);
  });
});
