import {
  FILES_REQUEST_TIMEOUT_MS,
  FilesRetryPolicy,
  sendFilesRequest,
} from '@api/services/files-microservice/client/files-request-retry.util';
import { getErrorStatus } from '@genfeedai/utils/error/json-api-status.util';
import { filesServiceAuthHeaders } from '@libs/auth/files-service-key';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import { HttpStatus, Injectable } from '@nestjs/common';
import FormData from 'form-data';

/** How long the sound in a file is, measured by the files app decoding it. */
@Traced()
@Injectable()
export class FilesSpeechLengthService {
  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly loggerService: LoggerService,
  ) {}

  /** Seconds of sound; undefined when the file has none that can be read. */
  async measureSeconds(
    data: Buffer,
    filename: string,
  ): Promise<number | undefined> {
    const baseUrl =
      this.configService.get('GENFEEDAI_MICROSERVICES_FILES_URL') ||
      'http://localhost:3012';
    try {
      const response = await sendFilesRequest(
        () => {
          // A form is a one-shot stream, so each attempt builds its own.
          const form = new FormData();
          form.append('file', data, { filename });
          return this.httpService.post<{ seconds: number }>(
            `${baseUrl}/v1/files/speech-length`,
            form,
            {
              headers: {
                ...form.getHeaders(),
                ...filesServiceAuthHeaders((key) =>
                  this.configService.get(key),
                ),
              },
              maxBodyLength: Number.POSITIVE_INFINITY,
              timeout: FILES_REQUEST_TIMEOUT_MS.PROCESSING,
            },
          );
        },
        {
          logger: this.loggerService,
          operation: 'measureSpeechSeconds',
          retryPolicy: FilesRetryPolicy.IDEMPOTENT,
        },
      );
      return response.data.seconds;
    } catch (error: unknown) {
      if (getErrorStatus(error) === HttpStatus.UNPROCESSABLE_ENTITY) {
        return undefined;
      }
      throw error;
    }
  }
}
