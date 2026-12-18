import { CURATED_ACTION_CATALOG, type McpToolOutput } from '@genfeedai/actions';
import { MCP_TOOL_CAP } from '@genfeedai/mcp-kit';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { describe, expect, it } from 'vitest';

/** The real catalog: every connection lists every tool, so there is nothing to select. */

const MIN_DESCRIPTION_LENGTH = 80;
const logger = createMockLogger();

function build(
  role: 'user' | 'admin' | 'superadmin',
  accessMode: 'standard' | 'claude' | 'admin' = 'standard',
) {
  return new ToolRegistryService(
    {} as unknown as ClientService,
    logger,
    role,
    undefined,
    accessMode,
  );
}

const names = (tools: McpToolOutput[]): string[] =>
  tools.map((tool) => tool.name).sort();

const known = new Set<string>(CURATED_ACTION_CATALOG.map(({ name }) => name));

function referencedTools(description: string) {
  // Action names and fields also use snake_case. Explicit calls must resolve
  // even when a typo means the name has never appeared in the catalog.
  const refs = new Set(
    (description.match(/\b[a-z][a-z0-9_]*_[a-z0-9_]+\b/g) ?? []).filter(
      (word) => known.has(word),
    ),
  );
  for (const [, name] of description.matchAll(
    /\b(?:call|invoke|poll|run)\s+`?([a-z][a-z0-9_]*_[a-z0-9_]+)\b/gi,
  ))
    refs.add(name);
  return refs;
}

it('checks unknown calls while allowing action and parameter names', () => {
  expect([
    ...referencedTools(
      'Use plan_video with video_sfx. Then call get_nonexistent_scan_status.',
    ),
  ]).toEqual(['get_nonexistent_scan_status']);
});

describe('ToolRegistryService real catalog listing', () => {
  it.each(['standard', 'claude', 'admin'] as const)(
    'describes costs and references only available tools on %s',
    (mode) => {
      for (const role of ['user', 'admin', 'superadmin'] as const) {
        const tools = build(role, mode).getTools();
        const available = new Set(names(tools));
        for (const { name, description } of tools) {
          const label = `${mode}/${role}/${name}`;
          expect(description.trim().length, label).toBeGreaterThanOrEqual(
            MIN_DESCRIPTION_LENGTH,
          );
          for (const word of referencedTools(description))
            expect(available, label).toContain(word);
          expect.soft(description, label).toMatch(/Costs? |Variable cost: /);
        }
      }
    },
  );

  it('lists the same 30 tools to every role on the standard endpoint, inside the cap', () => {
    const user = names(build('user').getTools());
    expect(user).toHaveLength(30);
    expect(user.length).toBeLessThanOrEqual(MCP_TOOL_CAP);
    expect(names(build('superadmin').getTools())).toEqual(user);
  });

  it.each(['standard', 'claude'] as const)(
    'offers weekly hook evidence on the %s connection',
    (mode) => {
      const tool = build('user', mode)
        .getTools()
        .find((t) => t.name === 'get_insights');
      expect(tool?.inputSchema.properties.input).toMatchObject({
        anyOf: expect.arrayContaining([
          expect.objectContaining({
            properties: expect.objectContaining({
              metric: expect.objectContaining({
                enum: expect.arrayContaining(['hooks', 'daily_brief']),
              }),
              minOutlierTier: expect.objectContaining({
                enum: ['outlier', 'breakout'],
              }),
            }),
          }),
        ]),
      });
    },
  );
  it('exposes selection and video sound controls on the merged transform action', () => {
    const tool = build('user')
      .getTools()
      .find(({ name }) => name === 'generate_media');
    expect(tool?.description).toContain('Three.js');
    expect(tool?.inputSchema.properties.input).toMatchObject({
      anyOf: expect.arrayContaining([
        expect.objectContaining({
          properties: expect.objectContaining({
            operation: expect.objectContaining({
              enum: expect.arrayContaining([
                'segment_image',
                'segment_video',
                'video_sfx',
              ]),
            }),
            pointPrompts: expect.objectContaining({ type: 'array' }),
            boxPrompts: expect.objectContaining({ type: 'array' }),
            applyMask: expect.objectContaining({ type: 'boolean' }),
            soundDuration: expect.objectContaining({ maximum: 600 }),
          }),
        }),
      ]),
    });
  });
  it('advertises media selection in the public skill creation schema', () => {
    const tool = build('user')
      .getTools()
      .find(({ name }) => name === 'manage_skill');
    expect(tool?.inputSchema.properties.input).toMatchObject({
      anyOf: expect.arrayContaining([
        expect.objectContaining({
          required: ['name', 'slug', 'description', 'instructions'],
          properties: expect.objectContaining({
            modalities: expect.objectContaining({
              type: 'array',
              items: {
                type: 'string',
                enum: expect.arrayContaining(['image', 'video', 'text']),
              },
            }),
          }),
        }),
      ]),
    });
  });
  it('lists the merged tools and none of the retired names', () => {
    const listed = names(build('user').getTools());
    expect(listed).toEqual(
      expect.arrayContaining([
        'check_channel',
        'find_tools',
        'get_content',
        'get_insights',
        'run_video_project',
        'upload_media',
      ]),
    );
    for (const name of [
      'get_scheduler_capabilities',
      'validate_scheduler_target',
      'request_media_upload',
      'complete_media_upload',
      'create_clipper_project_from_youtube',
    ])
      expect(listed).not.toContain(name);
  });

  it('keeps the admin-only tools off the standard endpoint', () => {
    const listed = names(build('superadmin').getTools());
    expect(listed).not.toContain('resolve_approval');
    expect(listed).not.toContain('create_brand_from_url');
  });
});
