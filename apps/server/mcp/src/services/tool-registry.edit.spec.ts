import { createMockLogger } from '@libs/logger/logger.mock';
import type { ClientService } from '@mcp/services/client.service';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

/**
 * Editing a published post is confirmed with the person in the conversation:
 * the first call changes nothing and never reaches the web approvals queue.
 */
function build(mode: 'standard' | 'claude' = 'standard') {
  const content = {
    editPost: vi.fn().mockResolvedValue({
      description: 'Updated LinkedIn copy',
      draftUrl: null,
      editedOnPlatform: true,
      label: null,
      platform: 'linkedin',
      postId: 'post-1',
      publishedUrl: 'https://www.linkedin.com/feed/update/urn:li:ugcPost:12345',
    }),
  };
  const client = {
    content,
    createApproval: vi.fn(),
    executeAgentTool: vi.fn(),
    isApprovalRequired: vi.fn().mockResolvedValue(true),
    runConfirmed: vi.fn(async (work: () => Promise<unknown>) => work()),
    runYoutubeApproved: vi.fn(
      async (_approvalId: string, work: () => Promise<unknown>) => work(),
    ),
  };
  const logger = createMockLogger();
  const registry = withMergedToolCalls(
    new ToolRegistryService(
      client as unknown as ClientService,
      logger,
      'user',
      undefined,
      mode,
    ),
  );
  return { client, registry };
}

describe('edit_published_post', () => {
  it('changes nothing on the first call and queues no web approval', async () => {
    const { client, registry } = build();

    const result = await registry.handleToolCall({
      arguments: {
        description: 'Updated LinkedIn copy',
        postId: 'post-1',
      },
      name: 'edit_published_post',
    });

    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        code: 'confirmation_required',
        toolName: 'edit_published_post',
      },
    });
    expect(JSON.stringify(result)).toContain('Nothing was changed');
    expect(JSON.stringify(result)).toContain('localOnly');
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.content.editPost).not.toHaveBeenCalled();
  });

  it('edits on the social network and in Genfeed once confirmed', async () => {
    const { client, registry } = build();

    const result = (await registry.handleToolCall({
      arguments: {
        brandId: 'brand-1',
        confirmed: true,
        description: 'Updated LinkedIn copy',
        postId: 'post-1',
      },
      name: 'edit_published_post',
    })) as {
      content: { text: string }[];
      structuredContent: { data: unknown };
    };

    expect(client.content.editPost).toHaveBeenCalledWith({
      brandId: 'brand-1',
      description: 'Updated LinkedIn copy',
      postId: 'post-1',
    });
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain(
      'edited on linkedin and updated in Genfeed',
    );
    expect(result.structuredContent.data).toMatchObject({
      editedOnPlatform: true,
      platform: 'linkedin',
      postId: 'post-1',
    });
  });

  it('calls a post the provider only holds as a draft a draft, not a published post', async () => {
    const { client, registry } = build();
    client.content.editPost.mockResolvedValueOnce({
      description: 'Updated article',
      draftUrl: 'https://dev.to/a/a-title-temp-slug-1',
      editedOnPlatform: true,
      label: null,
      platform: 'devto',
      postId: 'post-3',
      publishedUrl: null,
    });

    const result = (await registry.handleToolCall({
      arguments: {
        confirmed: true,
        description: 'Updated article',
        postId: 'post-3',
      },
      name: 'edit_published_post',
    })) as { content: { text: string }[] };

    expect(result.content[0].text).toContain('Draft edited on devto');
    expect(result.content[0].text).toContain(
      'not published. Draft link: https://dev.to/a/a-title-temp-slug-1',
    );
    expect(result.content[0].text).not.toContain('Published post');
  });

  it('updates Genfeed only when localOnly is true and says the network copy was not changed', async () => {
    const { client, registry } = build();
    client.content.editPost.mockResolvedValueOnce({
      description: 'Updated X copy',
      draftUrl: null,
      editedOnPlatform: false,
      label: null,
      platform: 'twitter',
      postId: 'post-2',
      publishedUrl: 'https://x.com/a/status/123456789',
    });

    const result = (await registry.handleToolCall({
      arguments: {
        confirmed: true,
        description: 'Updated X copy',
        localOnly: true,
        postId: 'post-2',
      },
      name: 'edit_published_post',
    })) as {
      content: { text: string }[];
      structuredContent: { data: unknown };
    };

    expect(client.content.editPost).toHaveBeenCalledWith({
      description: 'Updated X copy',
      localOnly: true,
      postId: 'post-2',
    });
    expect(result.content[0].text).toContain('updated in Genfeed only');
    expect(result.content[0].text).toContain('was not changed by Genfeed');
    expect(result.structuredContent.data).toMatchObject({
      editedOnPlatform: false,
      platform: 'twitter',
    });
  });

  it('refuses calls with neither description nor label, or a non-boolean localOnly', async () => {
    const { client, registry } = build();

    const missing = await registry.handleToolCall({
      arguments: { confirmed: true, postId: 'post-1' },
      name: 'edit_published_post',
    });
    expect(JSON.stringify(missing)).toContain(
      'Pass at least one of description or label to edit',
    );

    const badFlag = await registry.handleToolCall({
      arguments: {
        confirmed: true,
        description: 'Updated copy',
        localOnly: 'yes',
        postId: 'post-1',
      },
      name: 'edit_published_post',
    });
    expect(JSON.stringify(badFlag)).toContain(
      'localOnly must be true or false',
    );
    expect(client.content.editPost).not.toHaveBeenCalled();
  });

  it('is not offered to the Claude connector', async () => {
    const { client, registry } = build('claude');

    const result = await registry.handleToolCall({
      arguments: {
        confirmed: true,
        description: 'Updated copy',
        postId: 'post-1',
      },
      name: 'edit_published_post',
    });

    expect(result).toMatchObject({ isError: true });
    expect(client.content.editPost).not.toHaveBeenCalled();
  });
});
