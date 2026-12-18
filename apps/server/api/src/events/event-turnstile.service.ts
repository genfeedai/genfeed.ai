import { isProductionCloudFromReader } from '@genfeedai/config/deployment';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const TURNSTILE_VERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

interface TurnstileVerifyResponse {
  success?: boolean;
}

/**
 * Cloudflare Turnstile for the public event routes. With no secret configured,
 * development and self-hosted installs skip the check, and hosted production
 * refuses: these routes spend money for anonymous visitors.
 */
@Traced()
@Injectable()
export class EventTurnstileService {
  constructor(
    private readonly configService: ConfigService,
    private readonly httpService: HttpService,
    private readonly loggerService: LoggerService,
  ) {}

  async assertHuman(
    token: string | undefined,
    remoteIp?: string,
  ): Promise<void> {
    const secret = this.configService.get('TURNSTILE_SECRET_KEY')?.trim();
    if (!secret) {
      if (!isProductionCloudFromReader((key) => this.configService.get(key))) {
        return;
      }
      this.loggerService.error(
        'Event requests refused: TURNSTILE_SECRET_KEY is missing',
      );
      throw new ServiceUnavailableException('Verification is unavailable.');
    }
    if (!token) {
      throw new BadRequestException('Verification is required.');
    }

    const body = new URLSearchParams({ response: token, secret });
    if (remoteIp) {
      body.set('remoteip', remoteIp);
    }

    let verified = false;
    try {
      const response = await firstValueFrom(
        this.httpService.post<TurnstileVerifyResponse>(
          TURNSTILE_VERIFY_URL,
          body.toString(),
          { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } },
        ),
      );
      verified = response.data?.success === true;
    } catch (error: unknown) {
      this.loggerService.warn('Turnstile verification request failed', {
        message: error instanceof Error ? error.message : String(error),
      });
    }
    if (!verified) {
      throw new BadRequestException('Verification failed. Please try again.');
    }
  }
}
