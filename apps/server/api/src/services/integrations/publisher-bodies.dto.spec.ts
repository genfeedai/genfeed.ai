import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import { BeehiivController } from '@api/services/integrations/beehiiv/controllers/beehiiv.controller';
import { BeehiivConnectDto } from '@api/services/integrations/beehiiv/dto/beehiiv-connect.dto';
import { GhostController } from '@api/services/integrations/ghost/controllers/ghost.controller';
import {
  GhostConnectDto,
  GhostCreatePostDto,
} from '@api/services/integrations/ghost/dto/ghost-publisher.dto';
import { OpenAiOAuthController } from '@api/services/integrations/openai-llm/controllers/openai-oauth.controller';
import { OpenAiOAuthVerifyDto } from '@api/services/integrations/openai-llm/dto/openai-oauth-verify.dto';
import { PinterestController } from '@api/services/integrations/pinterest/controllers/pinterest.controller';
import { PinterestCreatePinDto } from '@api/services/integrations/pinterest/dto/pinterest-create-pin.dto';
import { ShopifyController } from '@api/services/integrations/shopify/controllers/shopify.controller';
import { ShopifyCreateProductDto } from '@api/services/integrations/shopify/dto/shopify-create-product.dto';
import { WordpressController } from '@api/services/integrations/wordpress/controllers/wordpress.controller';
import { WordPressCreatePostDto } from '@api/services/integrations/wordpress/dto/wordpress-create-post.dto';
import { type ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const ID = '0b1f1f77-bcf8-4cd7-9943-9011a2b3c4d5';

const pipe = new ValidationPipe();
const run = (
  metatype: new () => object,
  value: unknown,
): Promise<Record<string, unknown>> =>
  pipe.transform(value, {
    metatype,
    type: 'body',
  } as ArgumentMetadata) as Promise<Record<string, unknown>>;

const refuses = (metatype: new () => object, body: unknown) =>
  expect(run(metatype, body)).rejects.toBeInstanceOf(BadRequestException);

describe('publisher integration bodies', () => {
  it('binds each handler body to its DTO class', () => {
    const wired: Array<[object, string, unknown]> = [
      [BeehiivController.prototype, 'connect', BeehiivConnectDto],
      [GhostController.prototype, 'connect', GhostConnectDto],
      [GhostController.prototype, 'createPost', GhostCreatePostDto],
      [WordpressController.prototype, 'createPost', WordPressCreatePostDto],
      [ShopifyController.prototype, 'createProduct', ShopifyCreateProductDto],
      [PinterestController.prototype, 'createPin', PinterestCreatePinDto],
      [OpenAiOAuthController.prototype, 'verify', OpenAiOAuthVerifyDto],
    ];

    for (const [target, method, dto] of wired) {
      expect(
        Reflect.getMetadata('design:paramtypes', target, method) as unknown[],
      ).toContain(dto);
    }
  });

  describe('beehiiv connect', () => {
    it('accepts a key, a brand and a publication', async () => {
      await expect(
        run(BeehiivConnectDto, {
          apiKey: 'k',
          brandId: ID,
          publicationId: 'pub_1',
        }),
      ).resolves.toMatchObject({ brandId: ID, publicationId: 'pub_1' });
    });

    it.each([
      ['no key', { brandId: ID }],
      ['a key that is not a string', { apiKey: 1, brandId: ID }],
      ['a key over 500 characters', { apiKey: 'a'.repeat(501), brandId: ID }],
      ['a brand that is not an entity id', { apiKey: 'k', brandId: 'x' }],
      [
        'a publication that is not a string',
        { apiKey: 'k', brandId: ID, publicationId: {} },
      ],
    ])('refuses %s', async (_label, body) => {
      await refuses(BeehiivConnectDto, body);
    });
  });

  describe('ghost', () => {
    it('refuses a connect without a brand entity id', async () => {
      await refuses(GhostConnectDto, {
        apiKey: 'a:b',
        brandId: 'x',
        ghostUrl: 'blog.example.com',
      });
      await expect(
        run(GhostConnectDto, {
          apiKey: 'a:b',
          brandId: ID,
          ghostUrl: 'blog.example.com',
        }),
      ).resolves.toMatchObject({ brandId: ID });
    });

    it.each([
      ['a status outside draft and published', { status: 'scheduled' }],
      ['more than 50 tags', { tags: Array.from({ length: 51 }, () => 't') }],
      ['a tag that is not a string', { tags: [1] }],
      ['no html', { html: undefined }],
    ])('refuses a post with %s', async (_label, patch) => {
      await refuses(GhostCreatePostDto, {
        apiKey: 'a:b',
        ghostUrl: 'blog.example.com',
        html: '<p>x</p>',
        title: 'T',
        ...patch,
      });
    });
  });

  describe('wordpress post', () => {
    const post = {
      accessToken: 't',
      content: '<p>x</p>',
      siteId: '123',
      title: 'T',
    };

    it('accepts a site id and a site address', async () => {
      await expect(run(WordPressCreatePostDto, post)).resolves.toMatchObject({
        siteId: '123',
      });
      await expect(
        run(WordPressCreatePostDto, { ...post, siteId: 'blog.example.com' }),
      ).resolves.toMatchObject({ siteId: 'blog.example.com' });
    });

    it.each([
      ['a site that climbs a path', { siteId: '../admin' }],
      ['a site with a slash', { siteId: 'a/b' }],
      ['no title', { title: undefined }],
    ])('refuses %s', async (_label, patch) => {
      await refuses(WordPressCreatePostDto, { ...post, ...patch });
    });
  });

  describe('shopify product', () => {
    const product = {
      accessToken: 't',
      bodyHtml: '<p>x</p>',
      images: ['https://example.com/a.png'],
      shop: 'acme.myshopify.com',
      title: 'T',
      variants: [{ price: '9.90' }],
    };

    it('keeps the variants and checks them', async () => {
      const result = await run(ShopifyCreateProductDto, product);

      expect(result.variants).toEqual([{ price: '9.90' }]);
      await refuses(ShopifyCreateProductDto, {
        ...product,
        variants: [{ price: 9.9 }],
      });
    });

    it.each([
      ['a shop that is not a myshopify domain', { shop: 'evil.example.com' }],
      [
        'more than 50 images',
        { images: Array.from({ length: 51 }, () => 'u') },
      ],
      ['images that are not strings', { images: [1] }],
    ])('refuses %s', async (_label, patch) => {
      await refuses(ShopifyCreateProductDto, { ...product, ...patch });
    });
  });

  describe('pinterest pin', () => {
    const pin = {
      accessToken: 't',
      boardId: 'b1',
      imageUrl: 'https://e.co/a.png',
      title: 'T',
    };

    it('accepts a pin', async () => {
      await expect(run(PinterestCreatePinDto, pin)).resolves.toMatchObject({
        boardId: 'b1',
      });
    });

    it.each([
      ['no board', { boardId: undefined }],
      ['a title over 500 characters', { title: 'a'.repeat(501) }],
      ['a link that is not a string', { link: 1 }],
    ])('refuses %s', async (_label, patch) => {
      await refuses(PinterestCreatePinDto, { ...pin, ...patch });
    });
  });

  describe('openai oauth verify', () => {
    it('accepts a code and a state', async () => {
      await expect(
        run(OpenAiOAuthVerifyDto, { code: 'c', state: 's' }),
      ).resolves.toMatchObject({ code: 'c', state: 's' });
    });

    it.each([
      ['no code', { state: 's' }],
      ['no state', { code: 'c' }],
      ['a code that is an object', { code: { a: 1 }, state: 's' }],
    ])('refuses %s', async (_label, body) => {
      await refuses(OpenAiOAuthVerifyDto, body);
    });
  });
});
