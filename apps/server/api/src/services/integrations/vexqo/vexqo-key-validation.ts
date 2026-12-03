import { traced } from '@libs/tracing/traced';
import type { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

export const validateVexqoKey = traced(
  'validateVexqoKey',
  async (
    http: HttpService,
    apiKey: string,
  ): Promise<{ isValid: boolean; error?: string }> => {
    if (!apiKey.trim())
      return { error: 'A Vexqo API key is required', isValid: false };
    try {
      // Account reads validate credentials without spending collection credits.
      await firstValueFrom(
        http.get('https://api.vexqo.dev/account', {
          headers: { 'X-API-Key': apiKey },
          timeout: 15_000,
          maxRedirects: 0,
        }),
      );
      return { isValid: true };
    } catch {
      // Axios errors contain request headers; never forward or log them.
      return {
        error: 'Could not validate the Vexqo key. Check the key and try again.',
        isValid: false,
      };
    }
  },
);
