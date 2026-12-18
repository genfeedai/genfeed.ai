import { describe, expect, it } from 'vitest';
import { MCP_CATALOG_TOOLS } from '../../mcp-catalog/catalog';
import { MCP_SCHEDULER_TOOLS } from './scheduler.tools';

const toolsByName = new Map(
  MCP_SCHEDULER_TOOLS.map((tool) => [tool.name, tool]),
);

describe('MCP_SCHEDULER_TOOLS', () => {
  it('explains how to link an unpublished X target at both levels of discovery', () => {
    const scheduler = MCP_CATALOG_TOOLS.find(
      (tool) => tool.name === 'schedule_release',
    );
    const followUp = toolsByName.get('manage_post_follow_up');
    for (const description of [scheduler?.description, followUp?.description]) {
      expect(description).toMatch(/source target post ID/i);
      expect(description).toMatch(/authorized brand.*same organization/i);
      expect(description).toMatch(/delayMinutes.*(publication|publishes)/i);
    }
  });

  it("tells an agent how to change one channel's replies, and takes them as input", () => {
    const update = toolsByName.get('update_scheduled_release');
    for (const description of [update?.description, update?.mcpDescription]) {
      expect(description).toMatch(/one target.*replies/i);
      expect(description).toMatch(/attachments replace.*at that scope/i);
      expect(description).toMatch(/\[\] clears/);
      expect(description).toMatch(/get_scheduled_release.*queued replies/);
    }
    expect(update?.parameters.properties.changes).toMatchObject({
      properties: { attachments: { type: 'array' } },
    });
  });

  it('exposes lifecycle tools plus read-only capability discovery', () => {
    expect(MCP_SCHEDULER_TOOLS.map((tool) => tool.name).sort()).toEqual([
      'control_scheduled_release',
      'create_scheduled_release',
      'get_brand_publishing_readiness',
      'get_scheduled_release',
      'get_scheduler_capabilities',
      'manage_post_follow_up',
      'search_instagram_music',
      'update_scheduled_release',
      'validate_scheduler_target',
    ]);
  });

  it('matches the REST brand publishing-readiness contract', () => {
    const tool = toolsByName.get('get_brand_publishing_readiness');
    expect(tool?.creditCost).toBe(0);
    expect(tool?.parameters.required).toEqual(['brandId']);
    expect(tool?.parameters.properties).toEqual({
      brandId: expect.objectContaining({ type: 'string' }),
    });
    expect(tool?.description).toContain('credential');
    expect(tool?.description).toContain('Read-only');
  });

  it('takes one release or a batch of 1 to 50 releases, and a caption per target', () => {
    const create = toolsByName.get('create_scheduled_release');
    const releases = create?.parameters.properties.releases;

    expect(create?.parameters.required ?? []).not.toContain('release');
    expect(create?.parameters.oneOf?.map((branch) => branch.required)).toEqual([
      ['release'],
      ['releases'],
    ]);
    expect(releases).toEqual(
      expect.objectContaining({ maxItems: 50, minItems: 1, type: 'array' }),
    );
    expect(releases).toMatchObject({
      items: {
        properties: {
          targets: {
            items: { properties: { caption: { type: 'string' } } },
          },
        },
      },
    });
  });

  it('lets an agent target the built-in Genfeed profile channel', () => {
    const create = toolsByName.get('create_scheduled_release');
    const platform = { enum: expect.arrayContaining(['genfeed']) };
    expect(create?.parameters.properties.release).toMatchObject({
      properties: { targets: { items: { properties: { platform } } } },
    });
    for (const name of [
      'validate_scheduler_target',
      'get_scheduler_capabilities',
    ]) {
      expect(
        toolsByName.get(name)?.parameters.properties.platform,
      ).toMatchObject(platform);
    }
  });

  it('accepts audience visibility on create and update targets', () => {
    const audience = {
      description: 'Audience visibility',
      enum: ['public', 'private', 'unlisted'],
      type: 'string',
    };

    expect(
      toolsByName.get('create_scheduled_release')?.parameters.properties
        .release,
    ).toEqual(
      expect.objectContaining({
        properties: expect.objectContaining({
          targets: expect.objectContaining({
            items: expect.objectContaining({
              properties: expect.objectContaining({ visibility: audience }),
            }),
          }),
        }),
      }),
    );
    expect(
      toolsByName.get('update_scheduled_release')?.parameters.properties
        .changes,
    ).toEqual(
      expect.objectContaining({
        properties: expect.objectContaining({ visibility: audience }),
      }),
    );
    expect(
      toolsByName.get('validate_scheduler_target')?.parameters.properties
        .visibility,
    ).toEqual(audience);
  });

  it('merges the capability list and platform get into one optional-platform tool', () => {
    const tool = toolsByName.get('get_scheduler_capabilities');
    expect(tool?.creditCost).toBe(0);
    expect(tool?.parameters.required ?? []).toEqual([]);
    expect(tool?.parameters.properties).toEqual(
      expect.objectContaining({
        includeHidden: expect.objectContaining({ type: 'boolean' }),
        includePlanned: expect.objectContaining({ type: 'boolean' }),
        platform: expect.objectContaining({ type: 'string' }),
      }),
    );
  });

  it('matches the REST validate-target body contract', () => {
    const tool = toolsByName.get('validate_scheduler_target');
    expect(tool?.creditCost).toBe(0);
    expect(tool?.parameters.required).toEqual(['platform']);
    expect(Object.keys(tool?.parameters.properties ?? {}).sort()).toEqual([
      'caption',
      'credentialId',
      'media',
      'platform',
      'publishMode',
      'scheduledDate',
      'settings',
      'visibility',
    ]);
  });
});
