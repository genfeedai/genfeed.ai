import { BadRequestException } from '@nestjs/common';
import type { ZodType } from 'zod';

export function parseContractInput<T>(
  schema: ZodType<T>,
  value: unknown,
  title: string,
): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;

  throw new BadRequestException({
    detail: parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`)
      .join('; '),
    title,
  });
}
