import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { PromptsService } from '@api/collections/prompts/services/prompts.service';
import type { SkillsService } from '@api/collections/skills/services/skills.service';
import type { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type {
  MarketplaceApiClient,
  MarketplaceInstallPayloadResult,
} from '@api/marketplace-integration/marketplace-api-client';
import { MarketplaceInstallService } from '@api/marketplace-integration/marketplace-install.service';
import { ListingType, MemberRole, PromptCategory } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface ListingDownload {
  downloadData: Record<string, unknown>;
  title: string;
  type: string;
}

interface Workspace {
  prompts: Array<Record<string, unknown> & { id: string }>;
  skills: Array<{ input: Record<string, unknown>; organizationId: string }>;
  workflows: Array<{
    input: Record<string, unknown>;
    organizationId: string;
    userId: string;
  }>;
}

vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => true,
}));

/** The member is assigned to brand-1 only. */
const BRAND_ORGANIZATIONS: Record<string, string> = {
  'brand-1': 'org-1',
  'brand-elsewhere': 'org-2',
  'brand-unassigned': 'org-1',
};

describe('MarketplaceInstallService', () => {
  const userId = 'user-1';
  const orgId = 'org-1';
  const actor = { organizationId: orgId, userId };
  const listingId = 'listing-1';
  const buyerToken = 'buyer-token';

  let listings: Map<string, ListingDownload>;
  let workspace: Workspace;
  let errors: string[];
  let marketplaceIsDown: boolean;
  let service: MarketplaceInstallService;

  function publish(listing: ListingDownload): void {
    listings.set(listingId, listing);
  }

  beforeEach(() => {
    listings = new Map();
    marketplaceIsDown = false;
    workspace = { prompts: [], skills: [], workflows: [] };
    errors = [];

    service = new MarketplaceInstallService(
      createMockLogger({
        error: (message: string) => {
          errors.push(message);
        },
      }),
      {
        // Only the buyer token has a completed purchase of the listing.
        getInstallPayload: async (
          id: string,
          token: string,
        ): Promise<MarketplaceInstallPayloadResult> => {
          if (marketplaceIsDown) return { status: 'unavailable' };
          if (token === 'expired') return { status: 'unauthorized' };
          const listing = listings.get(id);
          if (!listing) return { status: 'not-found' };
          if (token !== buyerToken) return { status: 'not-purchased' };
          return {
            payload: { ...listing, listingId: id, purchaseId: 'purchase-1' },
            status: 'ok',
          };
        },
      } as unknown as MarketplaceApiClient,
      {
        createWorkflow: async (
          creatorId: string,
          organizationId: string,
          input: Record<string, unknown>,
        ) => {
          workspace.workflows.push({
            input,
            organizationId,
            userId: creatorId,
          });
          return {
            id: `wf-${workspace.workflows.length}`,
            label: input.label,
          };
        },
      } as unknown as WorkflowsService,
      {
        create: async (input: Record<string, unknown>) => {
          const prompt = { ...input, id: `p-${workspace.prompts.length + 1}` };
          workspace.prompts.push(prompt);
          return prompt;
        },
      } as unknown as PromptsService,
      {
        createSkill: async (
          organizationId: string,
          input: Record<string, unknown>,
        ) => {
          workspace.skills.push({ input, organizationId });
          return { id: `s-${workspace.skills.length}` };
        },
      } as unknown as SkillsService,
      new BrandAccessService(
        asPrismaService({
          brand: {
            findFirst: async ({ where }: Prisma.BrandFindFirstArgs) => {
              const [scope, picked] = (where?.AND ??
                []) as Prisma.BrandWhereInput[];
              const allowed =
                typeof scope.id === 'object' ? scope.id?.in : undefined;
              const id = String(picked.id);
              const owner = BRAND_ORGANIZATIONS[id];
              return owner !== undefined &&
                owner === scope.organizationId &&
                (!Array.isArray(allowed) || allowed.includes(id))
                ? { id }
                : null;
            },
          },
          member: {
            findFirst: async () => ({
              brands: [{ id: 'brand-1' }],
              role: { key: MemberRole.USER },
            }),
          },
        }),
      ),
    );
  });

  it('throws NotFoundException when the listing does not exist', async () => {
    await expect(
      service.installToWorkspace(listingId, actor, buyerToken),
    ).rejects.toBeInstanceOf(NotFoundException);
    // @HandleErrors logs before re-throwing
    expect(errors).toHaveLength(1);
    expect(workspace).toEqual({ prompts: [], skills: [], workflows: [] });
  });

  describe('ownership', () => {
    beforeEach(() => {
      publish({
        downloadData: { nodes: [{ id: 'n1' }] },
        title: 'Paid Flow',
        type: ListingType.WORKFLOW,
      });
    });

    it('refuses a buyer with no completed purchase and creates nothing', async () => {
      await expect(
        service.installToWorkspace(listingId, actor, 'other-buyer'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(workspace).toEqual({ prompts: [], skills: [], workflows: [] });
    });

    it('refuses a call that carries no buyer token', async () => {
      await expect(
        service.installToWorkspace(listingId, actor, undefined),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(workspace).toEqual({ prompts: [], skills: [], workflows: [] });
    });

    it('refuses a token the marketplace rejects', async () => {
      await expect(
        service.installToWorkspace(listingId, actor, 'expired'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(workspace).toEqual({ prompts: [], skills: [], workflows: [] });
    });

    it('reports an unreachable marketplace as unavailable and creates nothing', async () => {
      marketplaceIsDown = true;
      await expect(
        service.installToWorkspace(listingId, actor, buyerToken),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(workspace).toEqual({ prompts: [], skills: [], workflows: [] });
    });
  });

  it('throws BadRequestException for an unsupported listing type', async () => {
    publish({
      downloadData: {},
      title: 'Mystery',
      type: 'something-unsupported',
    });

    await expect(
      service.installToWorkspace(listingId, actor, buyerToken),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(workspace).toEqual({ prompts: [], skills: [], workflows: [] });
  });

  describe('workflow install', () => {
    const node = {
      data: { label: 'Generate' },
      id: 'n1',
      position: { x: 0, y: 0 },
      type: 'ai-generate-image',
    };
    const edge = { id: 'e1', source: 'n1', target: 'n2' };

    it('creates a workflow from the marketplace download data', async () => {
      publish({
        downloadData: {
          edges: [edge],
          name: 'Imported Flow',
          nodes: [node],
        },
        title: 'Flow Listing',
        type: ListingType.WORKFLOW,
      });

      const result = await service.installToWorkspace(
        listingId,
        actor,
        buyerToken,
        'brand-1',
      );

      expect(result).toEqual({
        resourceId: 'wf-1',
        resourceType: 'workflow',
        title: 'Imported Flow',
      });
      expect(workspace.workflows).toEqual([
        {
          input: {
            brandId: 'brand-1',
            description: undefined,
            edges: [edge],
            inputVariables: [],
            label: 'Imported Flow',
            metadata: {
              createdFrom: 'marketplace',
              sourceListingId: listingId,
              sourceType: 'marketplace-listing',
            },
            nodes: [node],
            trigger: 'manual',
          },
          organizationId: orgId,
          userId,
        },
      ]);
    });

    it('refuses an install without a brand and creates nothing', async () => {
      publish({
        downloadData: { nodes: [node] },
        title: 'Flow Listing',
        type: ListingType.WORKFLOW,
      });

      await expect(
        service.installToWorkspace(listingId, actor, buyerToken),
      ).rejects.toThrow(
        new BadRequestException('Choose a brand to add this workflow to.'),
      );
      expect(workspace).toEqual({ prompts: [], skills: [], workflows: [] });
    });

    it('starts the workflow with the picked brand', async () => {
      publish({
        downloadData: { nodes: [node] },
        title: 'Flow Listing',
        type: ListingType.WORKFLOW,
      });

      await service.installToWorkspace(listingId, actor, buyerToken, 'brand-1');

      expect(workspace.workflows[0]?.input.brandId).toBe('brand-1');
    });

    it.each([
      ['belongs to another organization', 'brand-elsewhere'],
      ['the member is not assigned to', 'brand-unassigned'],
      ['does not exist', 'brand-missing'],
    ])('refuses a brand that %s and creates nothing', async (_, brandId) => {
      publish({
        downloadData: { nodes: [node] },
        title: 'Flow Listing',
        type: ListingType.WORKFLOW,
      });

      await expect(
        service.installToWorkspace(listingId, actor, buyerToken, brandId),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(workspace).toEqual({ prompts: [], skills: [], workflows: [] });
    });

    it('keeps the input variables, description, icon and category of the listing', async () => {
      const inputVariables = [
        {
          key: 'startImage',
          label: 'Start image',
          required: true,
          type: 'image',
        },
      ];
      publish({
        downloadData: {
          category: 'video',
          description: 'Animate a still',
          edges: [edge],
          icon: 'film',
          inputVariables,
          name: 'Still to video',
          nodes: [node],
        },
        title: 'Flow Listing',
        type: ListingType.WORKFLOW,
      });

      await service.installToWorkspace(listingId, actor, buyerToken, 'brand-1');

      expect(workspace.workflows[0]?.input).toMatchObject({
        description: 'Animate a still',
        inputVariables,
        metadata: { category: 'video', icon: 'film' },
      });
    });

    it('installs the pinned catalog definition when the listing names a catalog key', async () => {
      publish({
        downloadData: {
          // A stale copy in the listing must not win over the pinned workflow.
          edges: [edge],
          inputVariables: [],
          key: 'image-to-video',
          name: 'Image to video',
          nodes: [node],
        },
        title: 'Image to video',
        type: ListingType.WORKFLOW,
      });

      await service.installToWorkspace(listingId, actor, buyerToken, 'brand-1');

      const input = workspace.workflows[0]?.input;
      expect(input).toMatchObject({ templateId: 'image-to-video' });
      expect(input).not.toHaveProperty('nodes');
      expect(input).not.toHaveProperty('edges');
      expect(input).not.toHaveProperty('inputVariables');
    });

    it('installs the listing graph when its key is not in the catalog', async () => {
      publish({
        downloadData: {
          edges: [edge],
          key: 'not-a-catalog-workflow',
          nodes: [node],
        },
        title: 'Seller flow',
        type: ListingType.WORKFLOW,
      });

      await service.installToWorkspace(listingId, actor, buyerToken, 'brand-1');

      expect(workspace.workflows[0]?.input).toMatchObject({ nodes: [node] });
      expect(workspace.workflows[0]?.input).not.toHaveProperty('templateId');
    });

    it('refuses a listing whose graph is malformed', async () => {
      publish({
        downloadData: { nodes: [{ id: 'n1' }] },
        title: 'Broken',
        type: ListingType.WORKFLOW,
      });

      await expect(
        service.installToWorkspace(listingId, actor, buyerToken, 'brand-1'),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(workspace.workflows).toEqual([]);
    });

    it('defaults missing nodes/edges/name and falls back to the listing title', async () => {
      publish({
        downloadData: {},
        title: 'Fallback Title',
        type: ListingType.WORKFLOW,
      });

      const result = await service.installToWorkspace(
        listingId,
        actor,
        buyerToken,
        'brand-1',
      );

      expect(result.title).toBe('Fallback Title');
      expect(workspace.workflows[0]?.input).toEqual(
        expect.objectContaining({
          edges: [],
          label: 'Fallback Title',
          nodes: [],
        }),
      );
    });
  });

  describe('prompt / preset install', () => {
    it.each([
      ['video-generation', PromptCategory.PRESET_DESCRIPTION_VIDEO],
      ['image-generation', PromptCategory.PRESET_DESCRIPTION_IMAGE],
      ['music-generation', PromptCategory.PRESET_DESCRIPTION_MUSIC],
      ['unknown', PromptCategory.PRESET_DESCRIPTION_IMAGE],
    ])(
      'stores a %s prompt as a favorite owned by the installing user',
      async (category, expected) => {
        publish({
          downloadData: { category, template: 'Make something' },
          title: 'A Prompt',
          type: ListingType.PROMPT,
        });

        const result = await service.installToWorkspace(
          listingId,
          actor,
          buyerToken,
        );

        expect(result).toEqual({
          resourceId: 'p-1',
          resourceType: 'prompt',
          title: 'A Prompt',
        });
        expect(workspace.prompts).toEqual([
          {
            category: expected,
            id: 'p-1',
            isFavorite: true,
            organizationId: orgId,
            original: 'Make something',
            userId,
          },
        ]);
      },
    );

    it('uses the title as the template for a preset without one', async () => {
      publish({
        downloadData: {},
        title: 'Preset Title',
        type: ListingType.PRESET,
      });

      await service.installToWorkspace(listingId, actor, buyerToken);

      expect(workspace.prompts[0]).toEqual(
        expect.objectContaining({
          category: PromptCategory.PRESET_DESCRIPTION_IMAGE,
          original: 'Preset Title',
        }),
      );
    });
  });

  describe('skill install', () => {
    it('creates a skill using the provided slug and files', async () => {
      publish({
        downloadData: {
          description: 'A skill',
          files: [{ content: 'x', path: 'a.md' }],
          slug: 'my-skill',
        },
        title: 'Skill Title',
        type: ListingType.SKILL,
      });

      const result = await service.installToWorkspace(
        listingId,
        actor,
        buyerToken,
      );

      expect(result).toEqual({
        resourceId: 's-1',
        resourceType: 'skill',
        title: 'Skill Title',
      });
      expect(workspace.skills).toEqual([
        {
          input: {
            description: 'A skill',
            files: [{ content: 'x', path: 'a.md' }],
            slug: 'my-skill',
            sourceListingId: listingId,
            title: 'Skill Title',
          },
          organizationId: orgId,
        },
      ]);
    });

    it('derives a slug from the title when none is provided', async () => {
      publish({
        downloadData: {},
        title: 'My Cool Skill',
        type: ListingType.SKILL,
      });

      await service.installToWorkspace(listingId, actor, buyerToken);

      expect(workspace.skills[0]?.input).toEqual(
        expect.objectContaining({ files: [], slug: 'my-cool-skill' }),
      );
    });
  });
});
