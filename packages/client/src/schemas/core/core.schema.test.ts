import {
  brandGenerateSchema,
  brandSchema,
} from '@genfeedai/client/schemas/core/brand.schema';
import { credentialSchema } from '@genfeedai/client/schemas/core/credential.schema';
import {
  knowledgeBaseSchema,
  knowledgeBrandingSchema,
  knowledgeSourceSchema,
} from '@genfeedai/client/schemas/core/knowledge-base.schema';
import {
  inviteMemberSchema,
  memberEditSchema,
} from '@genfeedai/client/schemas/core/member.schema';
import {
  createOrganizationSchema,
  organizationSchema,
} from '@genfeedai/client/schemas/core/organization.schema';
import { roleSchema } from '@genfeedai/client/schemas/core/role.schema';
import {
  ORGANIZATION_DESCRIPTION_MAX_LENGTH,
  ORGANIZATION_DESCRIPTION_TOO_LONG_MESSAGE,
  ORGANIZATION_NAME_REQUIRED_MESSAGE,
  ORGANIZATION_WEBSITE_FORMAT_MESSAGE,
} from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';

describe('core schemas', () => {
  describe('brandSchema', () => {
    it('accepts valid brand', () => {
      expect(
        brandSchema.safeParse({ label: 'Test', slug: 'test' }).success,
      ).toBe(true);
    });

    it('rejects empty slug', () => {
      expect(brandSchema.safeParse({ label: 'Test', slug: '' }).success).toBe(
        false,
      );
    });

    it('rejects empty label', () => {
      expect(brandSchema.safeParse({ label: '', slug: 'test' }).success).toBe(
        false,
      );
    });

    it('accepts optional fields', () => {
      expect(
        brandSchema.safeParse({
          backgroundColor: '#fff',
          defaultImageModel: null,
          description: 'desc',
          isActive: true,
          label: 'L',
          slug: 'h',
        }).success,
      ).toBe(true);
    });
  });

  describe('brandGenerateSchema', () => {
    it('accepts valid prompt', () => {
      expect(
        brandGenerateSchema.safeParse({ prompt: 'Generate' }).success,
      ).toBe(true);
    });

    it('rejects empty prompt', () => {
      expect(brandGenerateSchema.safeParse({ prompt: '' }).success).toBe(false);
    });

    it('rejects whitespace-only prompt', () => {
      expect(brandGenerateSchema.safeParse({ prompt: '   ' }).success).toBe(
        false,
      );
    });
  });

  describe('credentialSchema', () => {
    it('accepts empty object', () => {
      expect(credentialSchema.safeParse({}).success).toBe(true);
    });

    it('accepts optional fields', () => {
      expect(
        credentialSchema.safeParse({ description: 'D', label: 'L' }).success,
      ).toBe(true);
    });
  });

  describe('organizationSchema', () => {
    it('accepts valid label', () => {
      expect(organizationSchema.safeParse({ label: 'Org' }).success).toBe(true);
    });

    it('rejects empty label', () => {
      expect(organizationSchema.safeParse({ label: '' }).success).toBe(false);
    });
  });

  describe('createOrganizationSchema', () => {
    it('needs only a name and drops blank optional fields', () => {
      expect(
        createOrganizationSchema.parse({
          description: '   ',
          label: '  Acme  ',
          websiteUrl: '',
        }),
      ).toEqual({
        description: undefined,
        label: 'Acme',
        websiteUrl: undefined,
      });
    });

    it('keeps a description and a bare-domain website', () => {
      expect(
        createOrganizationSchema.parse({
          description: 'We ship.',
          label: 'Acme',
          websiteUrl: 'acme.com',
        }),
      ).toEqual({
        description: 'We ship.',
        label: 'Acme',
        websiteUrl: 'acme.com',
      });
    });

    it('explains each invalid field', () => {
      const result = createOrganizationSchema.safeParse({
        description: 'x'.repeat(ORGANIZATION_DESCRIPTION_MAX_LENGTH + 1),
        label: '   ',
        websiteUrl: 'not a site',
      });

      expect(result.success).toBe(false);
      const messages = Object.fromEntries(
        (result.error?.issues ?? []).map((issue) => [
          String(issue.path[0]),
          issue.message,
        ]),
      );
      expect(messages).toEqual({
        description: ORGANIZATION_DESCRIPTION_TOO_LONG_MESSAGE,
        label: ORGANIZATION_NAME_REQUIRED_MESSAGE,
        websiteUrl: ORGANIZATION_WEBSITE_FORMAT_MESSAGE,
      });
    });
  });

  describe('roleSchema', () => {
    it('accepts valid role', () => {
      expect(
        roleSchema.safeParse({ key: 'admin', label: 'Admin' }).success,
      ).toBe(true);
    });

    it('rejects empty key', () => {
      expect(roleSchema.safeParse({ key: '', label: 'Admin' }).success).toBe(
        false,
      );
    });
  });

  describe('inviteMemberSchema', () => {
    it('accepts valid invite', () => {
      expect(
        inviteMemberSchema.safeParse({
          brandIds: [],
          email: 'a@b.com',
          roleId: 'admin',
        }).success,
      ).toBe(true);
    });

    it('rejects brands that are not a list of ids', () => {
      expect(
        inviteMemberSchema.safeParse({
          brandIds: 'brand-a',
          email: 'a@b.com',
          roleId: 'admin',
        }).success,
      ).toBe(false);
    });

    it('rejects invalid email', () => {
      expect(
        inviteMemberSchema.safeParse({
          brandIds: [],
          email: 'bad',
          roleId: 'admin',
        }).success,
      ).toBe(false);
    });

    it('rejects empty role', () => {
      expect(
        inviteMemberSchema.safeParse({
          brandIds: [],
          email: 'a@b.com',
          roleId: '',
        }).success,
      ).toBe(false);
    });
  });

  describe('memberEditSchema', () => {
    it('accepts brands array', () => {
      expect(memberEditSchema.safeParse({ brandIds: ['b1'] }).success).toBe(
        true,
      );
    });

    it('rejects empty brands', () => {
      expect(memberEditSchema.safeParse({ brandIds: [] }).success).toBe(false);
    });
  });

  describe('knowledgeBrandingSchema', () => {
    it('accepts empty object', () => {
      expect(knowledgeBrandingSchema.safeParse({}).success).toBe(true);
    });

    it('accepts full branding', () => {
      expect(
        knowledgeBrandingSchema.safeParse({
          audience: 'devs',
          hashtags: ['#ai'],
          taglines: ['tag'],
          tone: 'pro',
          values: ['v'],
          voice: 'friendly',
        }).success,
      ).toBe(true);
    });
  });

  describe('knowledgeSourceSchema', () => {
    it('accepts valid source', () => {
      expect(
        knowledgeSourceSchema.safeParse({
          category: 'url',
          label: 'Source',
          referenceUrl: 'https://example.com',
        }).success,
      ).toBe(true);
    });

    it('rejects invalid URL', () => {
      expect(
        knowledgeSourceSchema.safeParse({
          category: 'url',
          label: 'Source',
          referenceUrl: 'bad',
        }).success,
      ).toBe(false);
    });
  });

  describe('knowledgeBaseSchema', () => {
    it('accepts valid knowledge base', () => {
      expect(knowledgeBaseSchema.safeParse({ label: 'KB' }).success).toBe(true);
    });

    it('rejects empty label', () => {
      expect(knowledgeBaseSchema.safeParse({ label: '' }).success).toBe(false);
    });

    it('rejects label over 120 chars', () => {
      expect(
        knowledgeBaseSchema.safeParse({ label: 'x'.repeat(121) }).success,
      ).toBe(false);
    });
  });
});
