import { WorkflowExecutionQueryDto } from '@api/collections/workflow-executions/dto/create-workflow-execution.dto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

async function viewErrors(view: string) {
  const errors = await validate(
    plainToInstance(WorkflowExecutionQueryDto, { view }),
  );
  return errors.filter((error) => error.property === 'view');
}

describe('WorkflowExecutionQueryDto', () => {
  it.each(['list', 'statistics'])('accepts the %s view', async (view) => {
    expect(await viewErrors(view)).toEqual([]);
  });

  it('rejects a view it does not serve', async () => {
    expect(await viewErrors('detail')).toHaveLength(1);
  });
});
