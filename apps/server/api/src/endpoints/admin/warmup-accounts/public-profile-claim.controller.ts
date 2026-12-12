import { ProfileClaimService } from '@api/endpoints/admin/warmup-accounts/profile-claim.service';
import { SkipRoles } from '@api/helpers/decorators/roles/roles.decorator';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { Public } from '@libs/decorators/public.decorator';
import {
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';

/**
 * The "Claim this profile" button on a public brand profile. Logged out and
 * never cached: the answer changes the moment the profile is claimed.
 */
@Public()
@Controller('public/brands')
export class PublicProfileClaimController {
  constructor(private readonly profileClaims: ProfileClaimService) {}

  @Get(':brandId/claim')
  @Header('Cache-Control', 'no-store')
  @RateLimit({ limit: 60, scope: 'ip', windowMs: 60_000 })
  async status(
    @Param('brandId') brandId: string,
  ): Promise<{ data: { isClaimable: boolean } }> {
    return {
      data: { isClaimable: await this.profileClaims.isClaimable(brandId) },
    };
  }

  @Post(':brandId/claim')
  @SkipRoles()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Header('Cache-Control', 'no-store')
  @RateLimit({ limit: 5, scope: 'ip', windowMs: 60_000 })
  async claim(@Param('brandId') brandId: string): Promise<void> {
    await this.profileClaims.requestClaim(brandId);
  }
}
