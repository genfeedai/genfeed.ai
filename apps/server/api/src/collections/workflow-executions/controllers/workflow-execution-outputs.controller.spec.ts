import { WorkflowExecutionOutputsController } from '@api/collections/workflow-executions/controllers/workflow-execution-outputs.controller';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { BatchWorkflowResultsService } from '@api/collections/workflows/services/batch-workflow-results.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  adminUser,
  fieldValues,
  memberUser,
  sessionOrganizationId,
  tenantReadRequest,
} from '@api-test/helpers/tenant-read.fixture';
import { Test } from '@nestjs/testing';

describe('WorkflowExecutionOutputsController', () => {
  async function setup(execution: { createdAt: Date; id: string } | null) {
    const findOneSelect = vi.fn().mockResolvedValue(execution);
    const findIngredients = vi.fn(
      async ({ where }: { where: { isDeleted: boolean } }) => [
        {
          category: 'VIDEO',
          id: where.isDeleted ? 'deleted-clip' : 'clip-1',
          isDeleted: where.isDeleted,
        },
      ],
    );
    const module = await Test.createTestingModule({
      controllers: [WorkflowExecutionOutputsController],
      providers: [
        { provide: WorkflowExecutionsService, useValue: { findOneSelect } },
        {
          provide: BatchWorkflowResultsService,
          useValue: { read: vi.fn().mockResolvedValue(null) },
        },
        {
          provide: PrismaService,
          useValue: {
            ingredient: { findMany: findIngredients },
            workflowExecutionNodeResult: {
              findMany: vi.fn().mockResolvedValue([]),
            },
          },
        },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    return {
      controller: module.get(WorkflowExecutionOutputsController),
      findIngredients,
      findOneSelect,
    };
  }

  it('lists the PDF a run made', async () => {
    const { controller, findIngredients } = await setup({
      createdAt: new Date('2026-12-16T10:41:00Z'),
      id: 'run-1',
    });
    const book = { category: 'DOCUMENT', id: 'book', isDeleted: false };
    findIngredients.mockImplementation(async ({ where }) =>
      !where.isDeleted &&
      fieldValues(where, 'category').some((category) =>
        JSON.stringify(category).includes('"DOCUMENT"'),
      )
        ? [book]
        : [],
    );

    await expect(
      controller.getOutputs(tenantReadRequest(), memberUser, 'run-1'),
    ).resolves.toEqual({ data: [{ ...book, nodeIds: [] }] });
  });

  it('returns the media of a run the member can open', async () => {
    const { controller, findIngredients, findOneSelect } = await setup({
      createdAt: new Date('2026-12-16T10:41:00Z'),
      id: 'run-1',
    });

    await expect(
      controller.getOutputs(tenantReadRequest(), memberUser, 'run-1'),
    ).resolves.toEqual({
      data: [
        { category: 'VIDEO', id: 'clip-1', isDeleted: false, nodeIds: [] },
        { category: 'VIDEO', id: 'deleted-clip', isDeleted: true, nodeIds: [] },
      ],
    });

    const visibility = findOneSelect.mock.calls[0]?.[0];
    expect(visibility.organizationId).toBe(sessionOrganizationId);
    // Members only open customer activity and their own conversation runs.
    expect(visibility.OR).toHaveLength(2);
    // The kept and the deleted media are both read inside the organization.
    expect(
      findIngredients.mock.calls.map(([query]) =>
        fieldValues(query, 'organizationId'),
      ),
    ).toEqual([[sessionOrganizationId], [sessionOrganizationId]]);
  });

  it('keeps a superadmin inside the selected organization', async () => {
    const { controller, findOneSelect } = await setup(null);

    await expect(
      controller.getOutputs(tenantReadRequest(adminUser), adminUser, 'run-1'),
    ).rejects.toThrow(NotFoundException);
    expect(findOneSelect.mock.calls[0]?.[0].organizationId).toBe(
      sessionOrganizationId,
    );
  });

  it('answers not found, and reads no media, for a run it cannot see', async () => {
    const { controller, findIngredients } = await setup(null);

    await expect(
      controller.getOutputs(tenantReadRequest(), memberUser, 'run-1'),
    ).rejects.toThrow(NotFoundException);
    expect(findIngredients).not.toHaveBeenCalled();
  });
});
