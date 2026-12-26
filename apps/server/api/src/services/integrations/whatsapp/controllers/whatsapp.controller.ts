import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import { AssignedBrandsOnly } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { RequiredScopes } from '@api/helpers/decorators/scopes/required-scopes.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { CurrentUser } from '@api/helpers/decorators/user/current-user.decorator';
import { returnBadRequest } from '@api/helpers/utils/response/response.util';
import {
  WhatsappSendMessageDto,
  WhatsappSendTemplateDto,
} from '@api/services/integrations/whatsapp/dto/whatsapp-send.dto';
import { WhatsappService } from '@api/services/integrations/whatsapp/services/whatsapp.service';
import { ApiKeyScope } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Body, Controller, Post } from '@nestjs/common';

@AutoSwagger()
@Controller('services/whatsapp')
export class WhatsappController {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly whatsappService: WhatsappService,
    private readonly brandsService: BrandsService,
    private readonly loggerService: LoggerService,
  ) {}

  @Post('send')
  @AssignedBrandsOnly()
  @RequiredScopes(ApiKeyScope.ADMIN)
  async sendMessage(
    @CurrentUser() user: User,
    @Body() body: WhatsappSendMessageDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, { to: body.to });

    const brand = await this.brandsService.findOneSelect(
      { id: body.brandId, organizationId: user.organizationId },
      { id: true },
    );

    if (!brand) {
      return returnBadRequest({
        detail: 'You do not have access to this brand',
        title: 'Invalid payload',
      });
    }

    if (body.mediaUrl) {
      const result = await this.whatsappService.sendMediaMessage(body);
      return { data: result };
    }

    const result = await this.whatsappService.sendTextMessage(body);
    return { data: result };
  }

  @Post('template')
  @AssignedBrandsOnly()
  @RequiredScopes(ApiKeyScope.ADMIN)
  async sendTemplateMessage(
    @CurrentUser() user: User,
    @Body() body: WhatsappSendTemplateDto,
  ) {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.loggerService.log(url, {
      templateSid: body.templateSid,
      to: body.to,
    });

    const brand = await this.brandsService.findOneSelect(
      { id: body.brandId, organizationId: user.organizationId },
      { id: true },
    );

    if (!brand) {
      return returnBadRequest({
        detail: 'You do not have access to this brand',
        title: 'Invalid payload',
      });
    }

    const result = await this.whatsappService.sendTemplateMessage(body);
    return { data: result };
  }
}
