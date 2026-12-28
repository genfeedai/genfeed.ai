import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

const MAX_CONCURRENCY = 4;

const checks = [
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-typescript-toolchain.ts',
    ],
    name: 'TypeScript 7 compiler boundary',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-no-api-bullmq-processors.ts',
    ],
    name: 'API BullMQ processor boundary',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-bull-board-queue-parity.ts',
    ],
    name: 'Bull Board queue parity',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-no-claude-md.ts'],
    name: 'No CLAUDE.md',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-no-workspace-tasks-shadow.ts',
    ],
    name: 'Retired workspace-tasks shadow',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-portless-contract.ts'],
    name: 'Portless local-development contract',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-deployment-mode-boundary.ts',
    ],
    name: 'Deployment mode boundary',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-config-package-boundary.ts',
    ],
    name: 'Config package license-state boundary',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-marketplace-boundary.ts',
    ],
    name: 'Marketplace public-boundary',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-deterministic-locale.ts',
    ],
    name: 'Deterministic locale boundary',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-canonical-json-helpers.ts',
    ],
    name: 'Canonical JSON helpers',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-id-derived-media-urls.ts',
    ],
    name: 'ID-derived media URLs (#4895)',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-short-lived-media-grants.ts',
    ],
    name: 'Short-lived media grants (#4895)',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-local-type-guards.ts'],
    name: 'Local type-guard helpers',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-traced-definitions.ts'],
    name: 'Traced definitions',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-mock-interaction-specs.ts',
    ],
    name: 'Mock-interaction specs',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-e2e-recordings.ts'],
    name: 'E2E recordings hold fixture data only (#7426)',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-provider-hosts.ts'],
    name: 'Every outbound provider host has a twin or a reason (#12042)',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-ast-grep.ts'],
    name: 'ast-grep structural rules (rules/ast-grep)',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-promise-lint.ts'],
    name: 'Floating and misused promises (type-aware, baseline can only shrink)',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-twin-fixtures.ts'],
    name: 'Provider twin fixtures hold fixture data only (#12041)',
  },
  {
    command: ['bun', 'run', 'scripts/check-decorator-boundaries.ts'],
    name: 'Nest decorator boundaries',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-deleted-audit-orphans.ts',
    ],
    name: 'Deleted audit orphans (#2665)',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-legacy-cron-jobs-surface.ts',
    ],
    name: 'Legacy cron-jobs product surface',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-platform-cron-boundary.ts',
    ],
    name: 'Platform cron boundary',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-product-workflow-boundary.ts',
    ],
    name: 'Product workflow boundary',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-workflow-dispatch-class.ts',
    ],
    name: 'System-workflow dispatch-class boundary',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-admin-route-convention.ts',
    ],
    name: 'Admin route convention (#8564)',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-route-shadowing.ts'],
    name: 'Controller route shadowing',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-cross-org-unsafe.ts'],
    name: 'Cross-org unsafe hatch ratchet',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-authority-field-optional.ts',
    ],
    name: '@IsOptional() authority-field ratchet (#7137)',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-api-key-route-scopes.ts',
    ],
    name: 'API-key route scope ratchet (#9129)',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-raw-fetch-org-header.ts',
    ],
    name: 'Raw-fetch routed-organization header (#5393)',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-billing-account-scope-registration.ts',
    ],
    name: 'Billing-account scope registration ratchet',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-agent-decomposition-size.ts',
    ],
    name: 'Agent decomposition size ratchet',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-agent-tool-dispatch.ts',
    ],
    name: 'Agent tool dispatch coverage',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-github-action-versions.ts',
    ],
    name: 'GitHub Action version consistency',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-project-reference-deps.ts',
    ],
    name: 'Project reference dependency parity',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-typecheck-alias-inputs.ts',
    ],
    name: 'Typecheck alias inputs',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-activity-recording-boundary.ts',
    ],
    name: 'Activity recording boundary (#5197)',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-generation-kind-gates.ts',
    ],
    name: 'Generation kind gates',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-env-product-flags.ts'],
    name: 'Env product-flag boundary (#5407)',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-provider-key-declarations.ts',
    ],
    name: 'Provider key declarations',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-opaque-user-ids.ts'],
    name: 'Opaque user IDs (#5410)',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-retired-core-names.ts'],
    name: 'Retired core/server names (#4348)',
  },
  {
    command: [
      'bun',
      'run',
      'scripts/architecture/check-retired-batch-names.ts',
    ],
    name: 'Retired Batch product names (#5936)',
  },
  {
    command: ['bun', 'run', 'scripts/architecture/check-package-layering.ts'],
    name: 'Shared package layering',
  },
] as const;

type ArchitectureCheckResult = {
  name: string;
  output: string;
  status: number;
};

function runArchitectureCheck(
  check: (typeof checks)[number],
): Promise<ArchitectureCheckResult> {
  const [command, ...args] = check.command;
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      output += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      output += chunk;
    });
    child.once('error', (error) => {
      resolve({
        name: check.name,
        output: `${output}${error.message}\n`,
        status: 1,
      });
    });
    child.once('close', (code) => {
      resolve({
        name: check.name,
        output,
        status: code ?? 1,
      });
    });
  });
}

async function runAllArchitectureChecks(): Promise<void> {
  const concurrency = Math.max(
    1,
    Math.min(MAX_CONCURRENCY, availableParallelism()),
  );
  const results = new Array<ArchitectureCheckResult>(checks.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < checks.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await runArchitectureCheck(checks[index]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, checks.length) }, () =>
      worker(),
    ),
  );

  let failed = false;
  for (const result of results) {
    console.log(`\nArchitecture guard: ${result.name}`);
    if (result.output) {
      process.stdout.write(result.output);
    }
    if (result.status !== 0) {
      failed = true;
    }
  }

  if (failed) {
    process.exit(1);
  }

  console.log('\nArchitecture guards passed.');
}

void runAllArchitectureChecks();
