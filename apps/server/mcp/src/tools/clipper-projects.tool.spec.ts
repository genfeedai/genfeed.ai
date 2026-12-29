import type { ClientService } from '@mcp/services/client.service';
import {
  CLIPPER_PROJECTS_TOOL_NAMES,
  handleClipperProjectsTool,
} from '@mcp/tools/clipper-projects.tool';

/**
 * Unit coverage for the clipper-projects MCP handler (#1245): argument mapping to
 * the ClientService proxy, required-field validation, and the avatar/raw-cut
 * mode branch. The client is mocked — API behavior is covered elsewhere.
 */
function buildClient() {
  return {
    analyzeClipperProject: vi.fn().mockResolvedValue({
      projectId: 'proj-1',
      status: 'analyzing',
    }),
    getClipperHighlights: vi.fn().mockResolvedValue({
      highlights: [],
      projectId: 'proj-1',
      status: 'analyzed',
    }),
    getClipperProject: vi.fn().mockResolvedValue({ id: 'proj-1' }),
  };
}

function call(
  client: ReturnType<typeof buildClient>,
  name: string,
  args: Record<string, unknown>,
) {
  return handleClipperProjectsTool(
    client as unknown as ClientService,
    name,
    args,
  );
}

describe('CLIPPER_PROJECTS_TOOL_NAMES', () => {
  it('lists the clip tools MCP proxies itself', () => {
    expect([...CLIPPER_PROJECTS_TOOL_NAMES].sort()).toEqual([
      'analyze_clipper_project',
      'get_clipper_highlights',
      'get_clipper_project',
    ]);
  });
});

describe('handleClipperProjectsTool', () => {
  it('throws for an unknown tool name', () => {
    const client = buildClient();
    expect(() => call(client, 'not_a_clip_tool', {})).toThrow(
      /Unknown clip projects tool/,
    );
  });

  describe('analyze_clipper_project', () => {
    it('maps args and returns the analyze result', async () => {
      const client = buildClient();
      const result = await call(client, 'analyze_clipper_project', {
        maxClips: 5,
        assetId: 'asset-1',
      });

      expect(client.analyzeClipperProject).toHaveBeenCalledWith(
        expect.objectContaining({
          maxClips: 5,
          assetId: 'asset-1',
        }),
      );
      expect(result).toMatchObject({
        structuredContent: { data: { projectId: 'proj-1' } },
      });
      expect(result.content[0].text).not.toContain('proj-1');
    });

    it('requires assetId', async () => {
      const client = buildClient();
      await expect(call(client, 'analyze_clipper_project', {})).rejects.toThrow(
        /assetId is required/,
      );
      expect(client.analyzeClipperProject).not.toHaveBeenCalled();
    });
  });

  describe('get / list reads', () => {
    it('presents a reviewable recap before any raw-cut dispatch', async () => {
      const client = buildClient();
      const recap = {
        draft: 'Episode summary',
        chapters: [{ highlightId: 'h1' }],
      };
      client.getClipperHighlights.mockResolvedValue({
        status: 'analyzed',
        recap,
      });
      const result = await call(client, 'get_clipper_highlights', {
        projectId: 'proj-1',
      });
      expect(result).toMatchObject({ structuredContent: { data: { recap } } });
      expect(result.content[0].text).toContain('After approval');
      expect(client.analyzeClipperProject).not.toHaveBeenCalled();
    });

    it('get_clipper_highlights requires projectId', async () => {
      const client = buildClient();
      await expect(call(client, 'get_clipper_highlights', {})).rejects.toThrow(
        /projectId is required/,
      );
    });

    it('get_clipper_project proxies by id', async () => {
      const client = buildClient();
      await call(client, 'get_clipper_project', { projectId: 'proj-1' });
      expect(client.getClipperProject).toHaveBeenCalledWith('proj-1');
    });
  });
});
