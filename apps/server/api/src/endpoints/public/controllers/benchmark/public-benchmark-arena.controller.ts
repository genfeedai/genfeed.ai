import { BenchmarkArenaVoteDto } from '@api/endpoints/public/dto/benchmark-arena-vote.dto';
import {
  type ArenaLadderResponse,
  PublicBenchmarkArenaService,
  type RecordArenaVoteResponse,
} from '@api/endpoints/public/services/public-benchmark-arena.service';
import type { PublicVisitor } from '@api/endpoints/public/services/public-views.service';
import { Cache } from '@api/helpers/decorators/cache/cache.decorator';
import { SkipRoles } from '@api/helpers/decorators/roles/roles.decorator';
import { AutoSwagger } from '@api/helpers/decorators/swagger/auto-swagger.decorator';
import { RateLimit } from '@api/shared/decorators/rate-limit/rate-limit.decorator';
import { Public } from '@libs/decorators/public.decorator';
import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';

function visitorOf(request: Request): PublicVisitor {
  const userAgent = request.headers['user-agent'];
  return {
    ip: request.ip ?? '',
    userAgent: typeof userAgent === 'string' ? userAgent : '',
  };
}

/**
 * Public Human Arena endpoints for `genfeed.ai/benchmark`. Serves the live
 * community Elo leaderboard per season and records rate-limited, deduplicated
 * blind A/B votes against matches published in `genfeedai/benchmark`.
 */
@AutoSwagger()
@Public()
@Controller('public/benchmark')
export class PublicBenchmarkArenaController {
  constructor(private readonly arenaService: PublicBenchmarkArenaService) {}

  @Get('seasons/:seasonId/arena')
  @Cache({
    keyGenerator: (req) =>
      `public:benchmark:arena:${req.params?.seasonId ?? 'unknown'}`,
    tags: ['benchmark', 'public'],
    ttl: 15,
  })
  async getSeasonArena(
    @Param('seasonId') seasonId: string,
  ): Promise<{ data: ArenaLadderResponse }> {
    return { data: await this.arenaService.getArenaLadder(seasonId) };
  }

  @Post('votes')
  @SkipRoles()
  @Header('Cache-Control', 'no-store')
  @RateLimit({ limit: 30, scope: 'ip', windowMs: 60_000 })
  async recordVote(
    @Req() request: Request,
    @Body() body: BenchmarkArenaVoteDto,
  ): Promise<{ data: RecordArenaVoteResponse }> {
    return {
      data: await this.arenaService.recordVote(body, visitorOf(request)),
    };
  }
}
