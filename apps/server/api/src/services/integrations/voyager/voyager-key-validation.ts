import { traced } from '@libs/tracing/traced';
import type { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

export const validateVoyagerKey = traced(
  'validateVoyagerKey',
  async (
    http: HttpService,
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> => {
    if (!apiKey.trim())
      return { error: 'A Voyager API key is required', isValid: false };
    try {
      // An account read validates the key without starting a paid job.
      await firstValueFrom(
        http.get('https://api.voyager.so/v1/account', {
          headers: { Authorization: `Bearer ${apiKey}` },
          maxRedirects: 0,
          timeout: 15_000,
        }),
      );
      return { isValid: true };
    } catch {
      // Axios errors contain request headers; never forward or log them.
      return { error: 'Invalid Voyager API key', isValid: false };
    }
  },
);
