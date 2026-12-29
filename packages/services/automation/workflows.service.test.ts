import { installFakeHttpRoutes } from '@services/__mocks__/http-routes.fake';
import { WorkflowsService } from '@services/automation/workflows.service';
import { describe, expect, it } from 'vitest';

const service = new WorkflowsService('workflows-token');

describe('WorkflowsService schedules', () => {
  it('saves a schedule paused and in UTC unless told otherwise', async () => {
    const http = installFakeHttpRoutes(service, { 'PATCH /workflow-1': {} });

    await service.setSchedule('workflow-1', { schedule: '0 9 * * *' });
    await service.setSchedule('workflow-1', {
      enabled: true,
      schedule: '0 9 * * *',
      timezone: 'Europe/Malta',
    });

    expect(http.bodies['PATCH /workflow-1']).toEqual([
      { isScheduleEnabled: false, schedule: '0 9 * * *', timezone: 'UTC' },
      {
        isScheduleEnabled: true,
        schedule: '0 9 * * *',
        timezone: 'Europe/Malta',
      },
    ]);
  });

  it('removes a schedule by clearing it', async () => {
    const http = installFakeHttpRoutes(service, { 'PATCH /workflow-1': {} });

    await service.removeSchedule('workflow-1');

    expect(http.bodies['PATCH /workflow-1']).toEqual([
      { isScheduleEnabled: false, schedule: null },
    ]);
  });
});
