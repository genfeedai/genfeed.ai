import {
  applyCatalogWorkflowTemplates,
  previewCatalogWorkflowTemplates,
} from '@api/collections/workflows/templates/workflow-templates';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { WorkflowCatalogWorkflow } from '@genfeedai/contracts/constants/workflow-catalog.constant';
import { WORKFLOW_CATALOG_SOURCE } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import type { Prisma } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';

const PIN_KEY = 'default';
const RELOAD_INTERVAL_MS = 60_000;
/** Prisma: the table does not exist in the current database. */
const MISSING_TABLE_CODE = 'P2021';

function describeFailure(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string') return code;
  return error instanceof Error ? error.message : String(error);
}

export interface WorkflowCatalogRefresh {
  commit: string;
  committedAt: Date;
  repository: string;
  workflows: readonly WorkflowCatalogWorkflow[];
}

/**
 * The default workflows an admin refresh applied on top of the catalog pin
 * built into this release. Every API instance reads the stored row at start
 * and again every minute, so a refresh reaches all of them without a deploy.
 *
 * The row only counts while its commit is newer than the pin built into the
 * running release: a release that pins a later commit wins, a stale refresh
 * never shadows it. A failed read keeps what is already loaded.
 */
@Traced()
@Injectable()
export class WorkflowCatalogPinService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private appliedCommit: string | undefined;
  private reportedFailure: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.reload();
    this.timer = setInterval(() => {
      void this.reload();
    }, RELOAD_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** The commit the running release was built with. */
  get builtInSource(): { commit: string; committedAt: Date } {
    return {
      commit: WORKFLOW_CATALOG_SOURCE.commit,
      committedAt: new Date(WORKFLOW_CATALOG_SOURCE.committedAt),
    };
  }

  /** The stored refresh, or null when none was applied or it is not newer than the build. */
  async findCurrent(): Promise<WorkflowCatalogRefresh | null> {
    const row = await this.prisma.workflowCatalogPin.findUnique({
      where: { key: PIN_KEY },
    });
    if (
      !row ||
      !Array.isArray(row.workflows) ||
      row.committedAt <= this.builtInSource.committedAt
    ) {
      return null;
    }
    return {
      commit: row.commit,
      committedAt: row.committedAt,
      repository: row.repository,
      workflows: row.workflows as unknown as WorkflowCatalogWorkflow[],
    };
  }

  /**
   * Reads the stored refresh and applies it when this instance has not. Never
   * throws. A read that keeps failing the same way is reported once, as an
   * error, and then as a warning each minute until it recovers: the pin built
   * into the release keeps serving meanwhile. A table that is not migrated yet
   * is only ever a warning.
   */
  async reload(): Promise<void> {
    try {
      const current = await this.findCurrent();
      this.reportedFailure = undefined;
      if (!current || current.commit === this.appliedCommit) return;
      const taken = applyCatalogWorkflowTemplates(current.workflows, {
        warn: (message) => this.logger.warn(String(message)),
      });
      this.appliedCommit = current.commit;
      this.logger.log(
        `Workflow catalog refreshed to ${current.repository}@${current.commit}: ${taken.length} workflows`,
      );
    } catch (error) {
      const failure = describeFailure(error);
      if (failure === MISSING_TABLE_CODE) {
        // The deploy boots the new release (boot smoke) before it migrates, so
        // the table is missing for a few minutes on a release that adds it.
        this.logger.warn(
          'Workflow catalog refresh table is not migrated yet; serving the pinned catalog',
        );
        return;
      }
      if (failure === this.reportedFailure) {
        this.logger.warn(
          `Workflow catalog refresh still unreadable (${failure}); serving the pinned catalog`,
        );
        return;
      }
      this.reportedFailure = failure;
      this.logger.error('Could not reload the workflow catalog refresh', {
        error,
      });
    }
  }

  /**
   * Stores a refresh and applies it here. The other instances pick it up on
   * their next reload. Workflows the refresh does not carry keep their last
   * stored version: a refresh never deletes.
   */
  async save(refresh: WorkflowCatalogRefresh): Promise<void> {
    const previous = await this.findCurrent();
    const merged = new Map<string, WorkflowCatalogWorkflow>();
    for (const workflow of previous?.workflows ?? []) {
      merged.set(workflow.key, workflow);
    }
    for (const workflow of refresh.workflows) {
      merged.set(workflow.key, workflow);
    }
    const data = {
      commit: refresh.commit,
      committedAt: refresh.committedAt,
      repository: refresh.repository,
      workflows: [...merged.values()] as unknown as Prisma.InputJsonValue,
    };
    await this.prisma.workflowCatalogPin.upsert({
      create: { ...data, key: PIN_KEY },
      update: data,
      where: { key: PIN_KEY },
    });
    applyCatalogWorkflowTemplates([...merged.values()], {
      warn: (message) => this.logger.warn(String(message)),
    });
    this.appliedCommit = refresh.commit;
  }

  /** What a refresh would change in the running list. Changes nothing. */
  preview(workflows: readonly WorkflowCatalogWorkflow[]) {
    return previewCatalogWorkflowTemplates(workflows);
  }
}
