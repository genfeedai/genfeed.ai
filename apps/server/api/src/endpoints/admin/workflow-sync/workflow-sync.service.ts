import {
  fetchRepoArchive,
  type GitHubRepository,
  RepoArchiveError,
} from '@api/collections/skills/sync/github-repo-archive';
import { WorkflowCatalogPinService } from '@api/collections/workflows/services/workflow-catalog-pin.service';
import { catalogWorkflowProblems } from '@api/collections/workflows/templates/workflow-catalog';
import {
  previewCatalogWorkflowTemplates,
  WORKFLOW_TEMPLATES,
} from '@api/collections/workflows/templates/workflow-templates';
import {
  isOfferedCatalogWorkflow,
  type WorkflowCatalogWorkflow,
} from '@genfeedai/contracts/constants/workflow-catalog.constant';
import type {
  IRepoSyncItem,
  IRepoSyncReview,
  RepoSyncChange,
} from '@genfeedai/contracts/interfaces/admin/repo-sync.interface';
import { Traced } from '@libs/tracing/traced';
import { stableStringify } from '@libs/utils/canonical-hash.util';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { SyncWorkflowsDto } from './dto/sync-workflows.dto';

const COMMIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;
const WORKFLOW_PATH_PATTERN =
  /^workflows\/([a-z0-9][a-z0-9-]*)\/workflow\.json$/;

/** The public repository the default workflows come from. */
const CATALOG_REPOSITORY: GitHubRepository = {
  owner: 'genfeedai',
  repo: 'catalog',
};

function toLines(value: unknown): string[] {
  return JSON.stringify(value, null, 2).split('\n');
}

@Traced()
@Injectable()
export class AdminWorkflowSyncService {
  constructor(private readonly pins: WorkflowCatalogPinService) {}

  async syncCatalogWorkflows(dto: SyncWorkflowsDto): Promise<IRepoSyncReview> {
    const dryRun = dto.dryRun !== false;
    // A live run changes the workflows every tenant installs, so it applies
    // exactly the commit that was reviewed, never a branch that can move.
    if (!dryRun && !COMMIT_SHA_PATTERN.test(dto.ref ?? '')) {
      throw new BadRequestException(
        'A live run needs ref set to the full commit SHA that was reviewed in the dry run',
      );
    }

    let archive: Awaited<ReturnType<typeof fetchRepoArchive>>;
    try {
      archive = await fetchRepoArchive(CATALOG_REPOSITORY, dto.ref);
    } catch (error) {
      if (error instanceof RepoArchiveError) {
        throw new BadGatewayException(error.message);
      }
      throw error;
    }

    if (
      !dryRun &&
      new Date(archive.committedAt) <= this.pins.builtInSource.committedAt
    ) {
      throw new BadRequestException(
        'This commit is not newer than the catalog pinned into the running release, so the release already carries it',
      );
    }

    const workflows = this.readWorkflows(archive.files);
    const next = previewCatalogWorkflowTemplates(workflows);

    const items: IRepoSyncItem[] = workflows
      .filter(({ key }) => isOfferedCatalogWorkflow(key))
      .map((workflow) => {
        const current = WORKFLOW_TEMPLATES[workflow.key];
        const after = next[workflow.key];
        const change: RepoSyncChange = !current
          ? 'new'
          : stableStringify(current) === stableStringify(after)
            ? 'unchanged'
            : 'updated';
        return {
          after: toLines(after),
          before: current ? toLines(current) : undefined,
          change,
          key: workflow.key,
          label: workflow.label,
          path: `workflows/${workflow.key}/workflow.json`,
        };
      });

    if (!dryRun) {
      await this.pins.save({
        commit: archive.commit,
        committedAt: new Date(archive.committedAt),
        repository: `${CATALOG_REPOSITORY.owner}/${CATALOG_REPOSITORY.repo}`,
        workflows,
      });
    }

    const totals: Record<RepoSyncChange, number> = {
      conflict: 0,
      edited: 0,
      new: 0,
      unchanged: 0,
      updated: 0,
    };
    for (const item of items) totals[item.change] += 1;

    return {
      commit: archive.commit,
      committedAt: archive.committedAt,
      dryRun,
      items,
      repository: `${CATALOG_REPOSITORY.owner}/${CATALOG_REPOSITORY.repo}`,
      totals,
    };
  }

  /**
   * Every `workflows/<key>/workflow.json` of the archive, checked against the
   * format and against what this build can run. One workflow that fails
   * refuses the whole refresh, so the version in use stays.
   */
  private readWorkflows(
    files: ReadonlyMap<string, Uint8Array>,
  ): WorkflowCatalogWorkflow[] {
    const workflows: WorkflowCatalogWorkflow[] = [];
    const problems: string[] = [];
    for (const [path, content] of [...files].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const key = WORKFLOW_PATH_PATTERN.exec(path)?.[1];
      if (!key) continue;
      let workflow: unknown;
      try {
        workflow = JSON.parse(Buffer.from(content).toString('utf8'));
      } catch {
        problems.push(`${path}: not valid JSON`);
        continue;
      }
      const found = catalogWorkflowProblems(workflow);
      if ((workflow as { key?: unknown })?.key !== key) {
        found.push('key must match the folder');
      }
      if (
        !found.length &&
        isOfferedCatalogWorkflow(key) &&
        !Object.hasOwn(
          previewCatalogWorkflowTemplates([
            workflow as WorkflowCatalogWorkflow,
          ]),
          key,
        )
      ) {
        found.push('the id belongs to a code-owned workflow');
      }
      if (found.length > 0) {
        problems.push(`${path}: ${found.join('; ')}`);
        continue;
      }
      workflows.push(workflow as WorkflowCatalogWorkflow);
    }
    if (problems.length > 0) {
      throw new UnprocessableEntityException(
        `The catalog was not applied: ${problems.join(' | ')}`,
      );
    }
    if (workflows.length === 0) {
      throw new UnprocessableEntityException('The catalog holds no workflows');
    }
    return workflows;
  }
}
