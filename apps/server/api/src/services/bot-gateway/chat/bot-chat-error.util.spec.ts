import { NotFoundException } from '@api/exceptions/not-found.exception';
import { readRefusalReason } from '@api/services/bot-gateway/chat/bot-chat-error.util';
import {
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { describe, expect, it } from 'vitest';

describe('readRefusalReason', () => {
  it.each([
    [new BadRequestException('Pick one option'), 'Pick one option'],
    [new HttpException({ detail: 'No credits left' }, 402), 'No credits left'],
    [new HttpException('Not allowed', 403), 'Not allowed'],
    [new NotFoundException('Conversation'), 'Conversation not found'],
    [
      new HttpException({ code: 'x' }, 409),
      'Genfeed could not do this. Please try again.',
    ],
  ])('says why Genfeed refused: %s', (error, reason) => {
    expect(readRefusalReason(error)).toBe(reason);
  });

  it('is no refusal when trying again can help', () => {
    expect(readRefusalReason(new ServiceUnavailableException())).toBeNull();
    expect(readRefusalReason(new Error('socket hang up'))).toBeNull();
  });
});
