import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { InheritedRouteAccess } from '@api/helpers/decorators/scopes/inherited-route-access.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { API_KEY_SCOPES_KEY } from '@api/helpers/guards/api-key/api-key.guard';
import { BaseCRUDController } from '@api/shared/controllers/base-crud/base-crud.controller';
import { ApiKeyScope } from '@genfeedai/contracts';
import type { JsonApiSingleResponse } from '@genfeedai/contracts/interfaces';
import {
  Controller,
  Get,
  type INestApplication,
  Param,
  Req,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request from 'supertest';

abstract class ThingsBase extends BaseCRUDController {
  protected readonly label: string = 'base';

  @Get(':id')
  override async findOne(
    @Req() _request: Request,
    @CurrentUser() _user: User,
    @Param('id') id: string,
  ): Promise<JsonApiSingleResponse> {
    return { id, label: this.label } as unknown as JsonApiSingleResponse;
  }
}

@Controller('scoped')
@InheritedRouteAccess({ findOne: RequiredScopes(ApiKeyScope.ADMIN) })
class ScopedController extends ThingsBase {
  protected override readonly label = 'scoped';

  constructor() {
    super({} as never, {} as never, null, 'Thing');
  }
}

@Controller('plain')
class PlainController extends ThingsBase {
  constructor() {
    super({} as never, {} as never, null, 'Thing');
  }
}

describe('InheritedRouteAccess', () => {
  const scopesOf = (controller: typeof ScopedController) =>
    new Reflector().get(API_KEY_SCOPES_KEY, controller.prototype.findOne);

  it('declares the access on its own controller only', () => {
    expect(scopesOf(ScopedController)).toEqual([ApiKeyScope.ADMIN]);
    expect(scopesOf(PlainController as never)).toBeUndefined();
  });

  it('keeps the route name, which the OpenAPI operation id is built from', () => {
    expect(ScopedController.prototype.findOne.name).toBe('findOne');
  });

  it('still serves the inherited route on the right instance', async () => {
    const module = await Test.createTestingModule({
      controllers: [PlainController, ScopedController],
    }).compile();
    const app: INestApplication = module.createNestApplication();
    await app.init();

    const scoped = await request(app.getHttpServer()).get('/scoped/7');
    const plain = await request(app.getHttpServer()).get('/plain/7');
    await app.close();

    expect(scoped.body).toEqual({ id: '7', label: 'scoped' });
    expect(plain.body).toEqual({ id: '7', label: 'base' });
  });

  it('refuses a route the controller defines itself', () => {
    expect(() =>
      InheritedRouteAccess({ findOne: RequiredScopes(ApiKeyScope.ADMIN) })(
        ThingsBase,
      ),
    ).toThrow('ThingsBase.findOne is not inherited');
  });
});
