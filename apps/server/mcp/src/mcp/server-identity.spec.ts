import { rewriteSeparateToolReferences } from '@genfeedai/actions';
import {
  BRIEF_AGENT_INSTRUCTION,
  GENFEED_CONTENT_AGENT_MISSION,
  WHAT_WORKED_AGENT_INSTRUCTION,
} from '@genfeedai/contracts/constants';
import {
  buildClaudeMcpServerInstructions,
  buildMcpServerInstructions,
  buildSeparateMcpServerInstructions,
  getMcpServerInfo,
  MCP_SERVER_INSTRUCTIONS,
} from '@mcp/mcp/server-identity';

describe('MCP server instructions', () => {
  it('tells the client to read callable model keys before generate', () => {
    expect(MCP_SERVER_INSTRUCTIONS).toContain(
      'get_generation_catalog(action=options)',
    );
    expect(MCP_SERVER_INSTRUCTIONS).toContain('models key');
    expect(MCP_SERVER_INSTRUCTIONS).toContain('Do not invent model aliases');
  });

  it('asks for what worked before creating, in the shared words', () => {
    expect(MCP_SERVER_INSTRUCTIONS).toContain(GENFEED_CONTENT_AGENT_MISSION);
    expect(MCP_SERVER_INSTRUCTIONS).toContain(WHAT_WORKED_AGENT_INSTRUCTION);
    expect(MCP_SERVER_INSTRUCTIONS).toContain(BRIEF_AGENT_INSTRUCTION);
  });

  describe.each([
    ['standard', buildMcpServerInstructions('standard')],
    ['claude', buildMcpServerInstructions('claude')],
  ])('%s instructions', (_mode, instructions) => {
    it('state the writing-rules step within the first 512 characters', () => {
      const opening = instructions.slice(0, 512);
      expect(opening).toContain('get_context(action=brand_context)');
      expect(opening).toContain('contentType and platform');
      expect(opening).toContain("brand's writing rules");
    });

    it('grounds weekly drafts in measured openings', () => {
      expect(instructions).toContain(
        'get_insights(action=overview) with metric hooks',
      );
      expect(instructions).toContain('sourcePostIds');
    });

    it('stay under the 4,096 characters Claude Code keeps', () => {
      expect(instructions.length).toBeLessThan(4096);
    });
  });

  it('names listed tools and no price where every operation is a tool', () => {
    const instructions = rewriteSeparateToolReferences(
      buildSeparateMcpServerInstructions(),
    );

    expect(instructions).not.toMatch(/\$\d|action=/);
    expect(instructions).not.toContain('find_tools');
    expect(instructions).toContain('get_brand_context');
    expect(instructions).toContain('needs credits');
    // The card there has an arrow, and a yes in the chat counts as well.
    expect(instructions).toContain(
      'until the person presses the arrow on the card or agrees in the chat.',
    );
    expect(instructions).not.toContain('presses Generate versions');
    expect(instructions).toContain(
      'a plan (create_storyboard_video, then start_storyboard_video_stage)',
    );
    expect(instructions).not.toMatch(/\b(?:plan|start)_video\b/);
    expect(instructions.length).toBeLessThan(4096);
  });

  it('opens with whole rules for generating here and for writing copy', () => {
    const opening = rewriteSeparateToolReferences(
      buildSeparateMcpServerInstructions(),
    ).slice(0, 512);

    // Generation: the brief, the yes, the tools to use and the one exception.
    expect(opening).toContain('never with your own generator');
    expect(opening).toContain('show_creative_brief');
    expect(opening).toMatch(
      /when the person says yes, use generate_image or generate_video with its briefId\./,
    );
    expect(opening).toContain('More than one clip needs an approved shot plan');
    // The copy rule still fits whole, up to its full stop.
    expect(opening).toMatch(
      /Before you write or save copy, call get_brand_context with brandId, contentType and platform and follow the brand's writing rules for that copy, or let .+ write it\./,
    );
  });

  it('sends the agent to a catalog workflow before one-off generation', () => {
    expect(MCP_SERVER_INSTRUCTIONS).toContain(
      'find_workflows(action=templates)',
    );
    expect(MCP_SERVER_INSTRUCTIONS).toContain('variations: 1');
    expect(MCP_SERVER_INSTRUCTIONS).toContain('Library asset id');
  });

  it('leaves a running generation to its own card instead of polling for it', () => {
    expect(MCP_SERVER_INSTRUCTIONS).toContain(
      'Generation cards update themselves',
    );
    expect(MCP_SERVER_INSTRUCTIONS).toContain('only if you need the file');
    expect(MCP_SERVER_INSTRUCTIONS).not.toContain('until the job finishes');
  });

  it('describes Claude capabilities without directing external navigation', () => {
    const instructions = buildClaudeMcpServerInstructions();
    expect(instructions).toContain('unavailable through this connector');
    expect(instructions).not.toContain('Open that link');
    expect(instructions).not.toMatch(/https?:\/\//);
  });

  it('describes only the restricted capabilities in Claude server metadata', () => {
    const server = getMcpServerInfo(
      'https://mcp.genfeed.ai/mcp',
      'https://genfeed.ai',
      'claude',
    );
    expect(server.description).toContain('drafts');
    expect(server.description).not.toMatch(/images|videos|generation/);
  });
});
