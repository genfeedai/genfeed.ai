import { filesServiceAuthHeaders } from '@libs/auth/files-service-key';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

const REFRESH_TIMEOUT_MS = 10_000;

/**
 * Re-signs presigned storage URLs a run kept past their first life, through
 * the files app that issued them. Values that are not presigned URLs of its
 * bucket come back unchanged, in the order given.
 */
@Traced()
@Injectable()
export class FilesPresignedRefreshService {
  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
  ) {}

  async refresh(urls: string[]): Promise<string[]> {
    const baseUrl =
      this.configService.get('GENFEEDAI_MICROSERVICES_FILES_URL') ||
      'http://localhost:3012';
    const response = await firstValueFrom(
      this.httpService.post<{ urls: string[] }>(
        `${baseUrl}/v1/files/presigned-download/refresh`,
        { urls },
        {
          headers: filesServiceAuthHeaders((key) =>
            this.configService.get(key),
          ),
          timeout: REFRESH_TIMEOUT_MS,
        },
      ),
    );
    return response.data.urls;
  }
}
