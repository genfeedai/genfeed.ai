import type { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

/**
 * Longest a chat bot waits for the chat provider or the API. A bot that
 * mirrors a file sets a longer `timeout` on that call.
 */
export const BOT_HTTP_TIMEOUT_MS = 30_000;

/**
 * Present NestJS `HttpService` as the promise-based, body-returning adapter the
 * framework-agnostic `@genfeedai/integrations` bot clients expect.
 */
export function createPromiseHttpAdapter(httpService: HttpService) {
  const config = (headers?: Record<string, string>) =>
    headers ? { headers } : undefined;

  return {
    async get<T>(url: string, headers?: Record<string, string>): Promise<T> {
      const response = await firstValueFrom(
        httpService.get<T>(url, config(headers)),
      );
      return response.data;
    },
    async patch<T>(
      url: string,
      body: unknown,
      headers?: Record<string, string>,
    ): Promise<T> {
      const response = await firstValueFrom(
        httpService.patch<T>(url, body, config(headers)),
      );
      return response.data;
    },
    async post<T>(
      url: string,
      body: unknown,
      headers?: Record<string, string>,
    ): Promise<T> {
      const response = await firstValueFrom(
        httpService.post<T>(url, body, config(headers)),
      );
      return response.data;
    },
  };
}
