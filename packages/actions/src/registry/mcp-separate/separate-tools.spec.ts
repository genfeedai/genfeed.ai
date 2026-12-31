import { describe, expect, it } from 'vitest';
import { toMcpTools } from '../../adapters/to-mcp-tool';
import type { McpWorkflowToolSource } from '../../interfaces/mcp-separate-tool.interface';
import { canStartPublishing } from '../curated-action-catalog';
import {
  getMcpCatalogOperations,
  MCP_CATALOG_TOOL_NAMES,
  resolveMcpCatalogCall,
} from '../mcp-catalog-calls';
import { getToolsForSurface } from '../tool-registry';
import { SEPARATE_EXCLUDED_OPERATIONS } from './operation-names';
import { SEPARATE_DESCRIPTIONS } from './separate-descriptions';
import { rewriteSeparateToolReferences } from './separate-references';
import {
  canRunCatalogWorkflows,
  separateToolExecutes,
  toSeparateMcpTools,
  toSeparateWorkflowTools,
  toStandardMcpCall,
  toStandardWorkflowCall,
} from './separate-tools';
import { MCP_SPLIT_TOOLS } from './split-operations';

const standard = toMcpTools(getToolsForSurface('mcp')).filter(
  (tool) => tool.requiredRole === 'user',
);
const tools = toSeparateMcpTools(standard);
const byName = new Map(tools.map((tool) => [tool.name, tool]));

const workflow = (
  overrides: Partial<McpWorkflowToolSource> = {},
): McpWorkflowToolSource => ({
  description: 'Makes a thumbnail',
  effect: 'internal',
  id: 'make-thumbnail',
  inputs: [
    { key: 'topic', label: 'Topic', required: true, type: 'text' },
    {
      defaultValue: 'bold',
      key: 'style',
      label: 'Style',
      required: true,
      type: 'text',
    },
  ],
  isDestructive: false,
  isOpenWorld: false,
  name: 'Make thumbnail',
  variations: 3,
  ...overrides,
});

function withoutEnums(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutEnums);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'enum')
      .map(([key, item]) => [key, withoutEnums(item)]),
  );
}

describe('separate tools', () => {
  it('lists every operation of the standard endpoint but the generic ones', () => {
    const operations = standard.flatMap((tool) => {
      const merged = getMcpCatalogOperations(tool.name);
      return merged.length > 0
        ? merged.map(({ executionName }) => executionName)
        : [tool.name];
    });
    const listed = new Set(tools.map(({ name }) => separateToolExecutes(name)));
    expect(operations.filter((name) => !listed.has(name)).sort()).toEqual(
      [...SEPARATE_EXCLUDED_OPERATIONS].sort(),
    );
  });

  it('gives every tool its own name, description and all three hints', () => {
    expect(byName.size).toBe(tools.length);
    for (const { annotations, description, name } of tools) {
      expect(name).toMatch(/^[a-z][a-z0-9_]{2,63}$/);
      expect(description.length, name).toBeGreaterThan(20);
      expect(annotations, name).toEqual(
        expect.objectContaining({
          destructiveHint: expect.any(Boolean),
          openWorldHint: expect.any(Boolean),
          readOnlyHint: expect.any(Boolean),
        }),
      );
      if (annotations.readOnlyHint) {
        expect(annotations.destructiveHint, name).toBe(false);
      }
    }
  });

  it('lists no merged tool, picker or price', () => {
    for (const { description, inputSchema, name } of tools) {
      expect(MCP_CATALOG_TOOL_NAMES).not.toContain(name);
      const spec = MCP_SPLIT_TOOLS.find(({ operations }) =>
        operations.some((operation) => operation.name === name),
      );
      if (spec) expect(inputSchema.properties).not.toHaveProperty(spec.picker);
      const text = JSON.stringify([description, withoutEnums(inputSchema)]);
      expect(rewriteSeparateToolReferences(text), name).toBe(text);
      expect(text, name).not.toMatch(/\$\d|\bpay \b|buy credits|top.?up/i);
      expect(text, name).not.toMatch(/every action except|\(action=/i);
    }
  });

  it('describes every tool in plain words', () => {
    for (const { description, inputSchema, name } of tools) {
      expect(description, name).not.toMatch(
        /\b(?:canonical|dispatch|BYOK|LLM|gateway|corpus|catalog row|holds use|threaded|persist\w*|idempoten\w*)\b/i,
      );
      expect(JSON.stringify([description, inputSchema]), name).not.toMatch(
        /\b(the|a|an) (the|a|an)\b|tools tools?\b/i,
      );
    }
  });

  it('names no argument for a run_ tool that the run_ tools do not take', () => {
    const [runTool] = toSeparateWorkflowTools([workflow()]);
    const taken = Object.keys(runTool?.inputSchema.properties ?? {});
    expect(taken).not.toContain('workflowId');
    for (const { description, inputSchema, name } of tools) {
      const sentences = JSON.stringify([description, inputSchema])
        .split(/(?<=\.)\s/)
        .filter((sentence) => /\brun_ tools?\b/.test(sentence));
      for (const sentence of sentences)
        expect(sentence, name).not.toContain('workflowId');
    }
  });

  it('says which run_ tool makes a workflow it finds', () => {
    const description = byName.get('get_workflow_templates')?.description;
    const [runTool] = toSeparateWorkflowTools([
      workflow({ id: 'image-to-video' }),
    ]);
    expect(description).toContain(`image-to-video is ${runTool?.name}`);
    expect(description).toContain('Read-only.');
  });

  it('has the person agree to a brief in the chat, not on the card', () => {
    const brief = byName.get('show_creative_brief')?.description;
    expect(brief).toContain('The person agrees in the chat');
    expect(brief).not.toMatch(/arrow|button|press/i);
  });

  it('does not take a yes to a brief as approval of the shots', () => {
    expect(byName.get('show_creative_brief')?.description).toContain(
      'A yes to the brief does not approve shots: a video of more than one clip needs a shot plan first, with create_storyboard_video',
    );
  });

  it('keeps the effect and the price after a plain description', () => {
    const executed = new Map(
      tools.map((tool) => [separateToolExecutes(tool.name), tool]),
    );
    for (const operation of Object.keys(SEPARATE_DESCRIPTIONS))
      expect(executed.get(operation)?.description, operation).toMatch(
        /(?:Read-only|Adds data|Changes existing data)\./,
      );
    expect(byName.get('generate_clips')?.description).toContain(
      'Variable cost:',
    );
    expect(byName.get('start_remix_generation')?.description).toContain(
      'Cost comes from the approved quote_remix_generation quote.',
    );
  });

  it('asks an avatar video for a prompt or saved narration, not both', () => {
    expect(byName.get('generate_avatar_video')?.inputSchema).toMatchObject({
      oneOf: [{ required: ['prompt'] }, { required: ['audioIngredientId'] }],
    });
  });

  it('keeps the definitions every schema points at', () => {
    for (const { inputSchema, name } of tools) {
      const text = JSON.stringify(inputSchema);
      for (const [, definition] of text.matchAll(/"#\/\$defs\/(\w+)"/g))
        expect(
          (inputSchema as { $defs?: Record<string, unknown> }).$defs,
          name,
        ).toHaveProperty(definition as string);
    }
  });

  it('marks everything that can publish as destructive and open world', () => {
    const publishing = tools.filter(({ name }) =>
      canStartPublishing(separateToolExecutes(name) ?? ''),
    );
    expect(publishing.length).toBeGreaterThan(0);
    for (const name of [
      ...publishing.map((tool) => tool.name),
      'delete_post',
      'publish_article',
      'publish_post_now',
      'schedule_post',
    ])
      expect(byName.get(name)?.annotations, name).toMatchObject({
        destructiveHint: true,
        openWorldHint: true,
        readOnlyHint: false,
      });
  });

  it('turns every tool into a call the standard endpoint resolves', () => {
    for (const { name } of tools) {
      const call = toStandardMcpCall(name, { organization: 'acme' });
      expect(call?.arguments.organization, name).toBe('acme');
      // The server takes the organization off before it resolves the action.
      const { organization: _organization, ...args } = call?.arguments ?? {};
      const resolved = call && resolveMcpCatalogCall(call.name, args);
      expect(resolved?.executionName ?? call?.name, name).toBe(
        separateToolExecutes(name),
      );
    }
  });

  it('sets the picker of a split tool itself and takes no other field', () => {
    expect(
      toStandardMcpCall('publish_post_now', { releaseId: 'release-1' }),
    ).toEqual({
      arguments: {
        action: 'control',
        input: { action: 'publish-now', releaseId: 'release-1' },
      },
      name: 'control_release',
    });
    expect(() =>
      toStandardMcpCall('get_storyboard_video', {
        action: 'approve_plan',
        runId: 'run-1',
      }),
    ).toThrow('get_storyboard_video does not take action');
  });

  it.each([
    ...SEPARATE_EXCLUDED_OPERATIONS,
    ...MCP_CATALOG_TOOL_NAMES,
    ...MCP_SPLIT_TOOLS.map(({ executes }) => executes),
    'get_orgs',
    'no_such_tool',
  ])('does not run %s, which it does not list', (name) => {
    expect(byName.has(name)).toBe(false);
    expect(toStandardMcpCall(name, {})).toBeUndefined();
  });

  it('leaves out what the connection may not use', () => {
    const narrowed = standard
      .filter(({ name }) => name === 'get_context')
      .map((tool) => {
        const { action, input } = tool.inputSchema.properties as {
          action: { enum: string[] };
          input: { anyOf: Array<{ title: string }> };
        };
        return {
          ...tool,
          inputSchema: {
            ...tool.inputSchema,
            properties: {
              ...tool.inputSchema.properties,
              action: { ...action, enum: ['brands'] },
              input: {
                ...input,
                anyOf: input.anyOf.filter(({ title }) => title === 'brands'),
              },
            },
          },
        };
      });
    expect(toSeparateMcpTools(narrowed).map(({ name }) => name)).toEqual([
      'get_brands',
    ]);
    expect(canRunCatalogWorkflows(narrowed)).toBe(false);
    expect(canRunCatalogWorkflows(standard)).toBe(true);
  });
});

describe('separate workflow tools', () => {
  it('types the inputs of the workflow and asks only for what has no default', () => {
    const [tool] = toSeparateWorkflowTools([workflow()]);
    expect(tool).toMatchObject({
      annotations: {
        destructiveHint: false,
        openWorldHint: false,
        readOnlyHint: false,
      },
      inputSchema: {
        properties: {
          inputs: { required: ['topic'], type: 'object' },
          variations: { maximum: 3, minimum: 1 },
        },
        required: ['inputs'],
      },
      name: 'run_make_thumbnail',
    });
    expect(tool?.description).toContain('Makes a thumbnail.');
  });

  it('marks a workflow that reaches outside as destructive and open world', () => {
    const [tool] = toSeparateWorkflowTools([workflow({ effect: 'external' })]);
    expect(tool?.annotations).toMatchObject({
      destructiveHint: true,
      openWorldHint: true,
      readOnlyHint: false,
    });
    expect(tool?.description).toContain('approve');
  });

  it.each([
    ['its effect is unknown', workflow({ effect: 'unknown' })],
    ['it emails without review', workflow({ id: 'daily-trends-digest' })],
    ['its key is no tool name', workflow({ id: 'Bad key' })],
  ])('lists no tool when %s', (_why, source) => {
    expect(toSeparateWorkflowTools([source])).toEqual([]);
  });

  it('does not share a name with an operation', () => {
    expect(tools.filter(({ name }) => name.startsWith('run_'))).toEqual([]);
  });

  it('runs the workflow by its key through the standard call', () => {
    expect(
      toStandardWorkflowCall('make-thumbnail', {
        brandId: 'brand-1',
        inputs: { topic: 'Rockets' },
        organization: 'acme',
        variations: 1,
      }),
    ).toEqual({
      arguments: {
        action: 'execute',
        input: {
          brandId: 'brand-1',
          variables: { topic: 'Rockets' },
          variations: 1,
          workflowId: 'make-thumbnail',
        },
        organization: 'acme',
      },
      name: 'manage_workflow',
    });
  });
});

describe('one-shot and separate videos', () => {
  const inputOf = (name: string) => byName.get(name)?.inputSchema;

  it('says in the call that a video is separate from the earlier clips', () => {
    expect(inputOf('generate_video')?.properties).toHaveProperty(
      'isSeparateVideo.type',
      'boolean',
    );
  });

  it('asks for an exact number of shots, down to one', () => {
    expect(inputOf('draft_storyboard_video_shots')?.properties).toHaveProperty(
      'shotCount.minimum',
      1,
    );
  });

  it('removes shots without changing any other', () => {
    const input = inputOf('edit_storyboard_video_shots');
    expect(input?.properties).toHaveProperty('removeShotIds.type', 'array');
    expect(input?.required).not.toContain('shots');
  });
});

describe('rewriteSeparateToolReferences', () => {
  it.each([
    ['Call get_context(action=brands) first.', 'Call get_brands first.'],
    ['from get_content(posts)', 'from get_posts'],
    ['Use find_tools.', 'Use the tool list.'],
    [
      'the generate_media(action=plan_video) quote',
      'the quote_storyboard_video_stage',
    ],
    [
      'Make it with the generate_media tool, from the generate_media calls.',
      'Make it with the generate_ tools, from the generate_ tools.',
    ],
    [
      'Make each one with its own generate_media(action=media) call.',
      'Make each one with its own generate_ tool call.',
    ],
    [
      'Plan it with generate_media(action=plan_video) first.',
      'Plan it with create_storyboard_video first.',
    ],
    ['Retry control_scheduled_release.', 'Retry the scheduled post tools.'],
  ])('%s', (text, expected) => {
    expect(rewriteSeparateToolReferences(text)).toBe(expected);
  });

  it('leaves a bare name alone when only calls are rewritten', () => {
    expect(
      rewriteSeparateToolReferences(
        'My post is about get_content. Next: get_context(action=brands)',
        { onlyCalls: true },
      ),
    ).toBe('My post is about get_content. Next: get_brands');
  });

  it('leaves the words of a saved text alone', () => {
    const saved =
      'We make the the best tools calls, its own the odd_ tools call';
    expect(rewriteSeparateToolReferences(saved, { onlyCalls: true })).toBe(
      saved,
    );
  });

  it('reads a long text in one pass', () => {
    const long = 'the the '.repeat(50_000);
    const start = performance.now();
    expect(rewriteSeparateToolReferences(long)).toBe(long);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
