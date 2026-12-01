import {
  LearningPilotEnrollDto,
  LearningPilotPreregisterDto,
  LearningPilotStopDto,
} from '@api/collections/content-learning/dto/learning-pilot.dto';
import { LearningPilotTenantQueryDto } from '@api/collections/content-learning/dto/learning-pilot-query.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

const requestId = '11111111-1111-4111-8111-111111111111';
const preregistration = {
  cellKey: 'cell',
  candidateId: 'policy',
  controlId: 'baseline-v1',
  startAt: '2026-12-02T00:00:00Z',
  endAt: '2026-12-16T00:00:00Z',
  approvedArmIds: ['baseline-v1', 'question-example-v1'],
  requestId,
};

async function failedFields<T extends object>(
  type: new () => T,
  value: Record<string, unknown>,
) {
  const errors = await validate(plainToInstance(type, value));
  return errors.map(({ property }) => property).sort();
}

describe('learning pilot DTOs', () => {
  it('accepts a complete preregistration', async () => {
    expect(
      await failedFields(LearningPilotPreregisterDto, preregistration),
    ).toEqual([]);
  });

  it.each([
    ['an unknown arm', { approvedArmIds: ['made-up-arm'] }, 'approvedArmIds'],
    ['no arms', { approvedArmIds: [] }, 'approvedArmIds'],
    [
      'a repeated arm',
      { approvedArmIds: ['baseline-v1', 'baseline-v1'] },
      'approvedArmIds',
    ],
    ['a window date that is not a date', { startAt: 'tomorrow' }, 'startAt'],
    [
      'a start time without an offset',
      { startAt: '2026-12-02T00:00:00' },
      'startAt',
    ],
    ['an end time without an offset', { endAt: '2026-12-16' }, 'endAt'],
    ['a request key that is not a UUID', { requestId: 'one' }, 'requestId'],
  ])('refuses a preregistration with %s', async (_label, patch, field) => {
    expect(
      await failedFields(LearningPilotPreregisterDto, {
        ...preregistration,
        ...patch,
      }),
    ).toEqual([field]);
  });

  it('accepts window times with an explicit numeric offset', async () => {
    expect(
      await failedFields(LearningPilotPreregisterDto, {
        ...preregistration,
        startAt: '2026-12-02T09:00:00+02:00',
        endAt: '2026-12-16T09:00:00-0500',
      }),
    ).toEqual([]);
  });

  it('requires a notice version, an expected revision and a request key to enroll', async () => {
    expect(await failedFields(LearningPilotEnrollDto, {})).toEqual([
      'expectedRevision',
      'noticeVersion',
      'requestId',
    ]);
    expect(
      await failedFields(LearningPilotEnrollDto, {
        noticeVersion: 'pilot-notice-1',
        expectedRevision: 0,
        requestId,
      }),
    ).toEqual([]);
  });

  it('requires a reason to withdraw or cancel', async () => {
    expect(
      await failedFields(LearningPilotStopDto, {
        expectedRevision: 1,
        requestId,
      }),
    ).toEqual(['reason']);
  });

  it('needs a valid tenant id to act for a tenant', async () => {
    expect(await failedFields(LearningPilotTenantQueryDto, {})).toEqual([
      'organizationId',
    ]);
    expect(
      await failedFields(LearningPilotTenantQueryDto, {
        organizationId: 'not an id',
      }),
    ).toEqual(['organizationId']);
    expect(
      await failedFields(LearningPilotTenantQueryDto, {
        organizationId: '550e8400-e29b-41d4-a716-446655440002',
      }),
    ).toEqual([]);
  });
});
