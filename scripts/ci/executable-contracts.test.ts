import { fileURLToPath } from 'node:url';
import { describe, it } from 'vitest';
import { runContract } from './executable-contract-runner';

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Repository contracts that used to be one named YAML step each.
 * Product behavior lives here so a dead rule is deleted with its test,
 * not left as a forever-green workflow gate.
 *
 * Run one at a time: several of these scans (import cycles, architecture,
 * dead code, UI guards) saturate the 4-vCPU CI runner on their own, and running
 * four together pushed them past their per-contract timeouts.
 */
const REPOSITORY_CONTRACTS = [
  {
    // CI setup exports its actual runtime identity for the task hash. Without
    // it (for example, a local run), never trust a receipt from an older Bun.
    command: [
      'bunx',
      'turbo',
      'run',
      'check:import-cycles',
      ...(process.env.CI_CHECK_RUNTIME ? [] : ['--force']),
    ],
    name: 'import cycles',
  },
  {
    command: ['bun', 'run', 'check:architecture'],
    name: 'architecture guards',
  },
  {
    command: ['bun', 'run', 'check:dead-code'],
    name: 'dead-code ratchet',
  },
  { command: ['bun', 'run', 'check:ui-guards'], name: 'UI guards' },
  {
    command: ['bun', 'run', 'check:test-module-providers'],
    name: 'test module providers',
  },
  { command: ['bun', 'run', 'design:check'], name: 'design system contracts' },
  {
    command: ['bun', 'run', 'check:relation-alias-reads'],
    name: 'relation alias reads',
  },
  {
    command: ['bun', 'run', 'check:use-effect'],
    name: 'useEffect ratchet',
  },
  {
    command: ['bun', 'run', 'check:runtime-complexity'],
    name: 'runtime complexity ratchet',
  },
  {
    command: ['bun', 'run', 'check:unused-message-keys'],
    name: 'unused message keys',
  },
  {
    command: ['bun', 'run', 'check:relation-alias-writes'],
    name: 'relation alias writes',
  },
  { command: ['bun', 'run', 'check:tenant-scope'], name: 'tenant scope' },
  { command: ['bun', 'run', 'audit:api:sql:ci'], name: 'SQL risk audit' },
  {
    command: ['bun', 'run', 'check:di-value-imports'],
    name: 'DI value imports',
  },
  {
    command: ['bun', 'run', 'check:type-assertions'],
    name: 'type assertions',
  },
  {
    command: ['bun', 'run', 'check:untranslated-strings'],
    name: 'untranslated string ratchet',
  },
  {
    command: ['bun', 'run', 'check:generated-source'],
    name: 'generated source artifacts',
  },
  {
    command: ['bun', 'run', 'check:inline-types'],
    name: 'inline type ratchet',
  },
  {
    command: ['bun', 'run', 'check:window-open-after-await'],
    name: 'window.open after await',
  },
  {
    command: ['bun', 'run', 'check:body-validation'],
    name: 'request body validation',
  },
  {
    command: ['bun', 'run', 'check:roles-guard'],
    name: 'roles decorator needs RolesGuard',
  },
  {
    command: ['bun', 'run', 'check:http-timeout'],
    name: 'outbound HTTP timeout',
  },
  {
    command: ['bun', 'run', 'check:post-execution-state-writes'],
    name: 'post execution state writes',
  },
  {
    command: ['bun', 'run', 'check:test-collection'],
    name: 'test collection',
  },
  {
    command: ['bun', 'run', 'check:test-id-literals'],
    name: 'test id literal guard',
  },
  {
    command: ['bun', 'run', 'check:serializer-drift'],
    name: 'serializer drift',
  },
  {
    command: ['bun', 'run', 'check:final-attempt-failure'],
    name: 'final-attempt failure',
  },
  {
    command: ['bun', 'run', 'check:npm-release'],
    name: 'npm release enrollment',
  },
  {
    command: [
      'bun',
      'run',
      '--filter=@genfeedai/prisma',
      'check:model-metadata',
    ],
    name: 'Prisma model metadata drift',
  },
  {
    command: ['bun', 'run', 'check:nested-node-modules'],
    name: 'nested node_modules',
  },
  {
    command: ['bun', 'run', 'check:route-inventory'],
    name: 'product route inventory',
  },
  {
    command: ['bun', 'run', 'check:mcp-tool-references'],
    name: 'MCP tool references',
  },
  {
    command: ['bun', 'run', 'check:public-packages'],
    name: 'public package manifests',
  },
  {
    command: ['bun', 'run', 'check:composite-tenant-relations'],
    name: 'composite tenant relations',
  },
  {
    command: ['bun', 'run', 'check:refresh-disconnect'],
    name: 'token-refresh disconnect helper',
  },
  {
    command: ['bun', 'run', 'check:credit-hold-settlement'],
    name: 'credit hold failure settlement',
  },
] as const;

// Only scheduling depends on these names. Every new guard has a group.
function contractGroup(name: string) {
  if (name === 'import cycles') return 'cycles';
  if (name === 'architecture guards' || name === 'dead-code ratchet') {
    return 'architecture';
  }
  return 'remaining';
}

describe('executable repository contracts', () => {
  const cases = REPOSITORY_CONTRACTS.map((contract) => ({
    ...contract,
    group: contractGroup(contract.name),
  }));
  it.each(cases)(
    '$group / $name holds on this repository',
    { timeout: 300_000 },
    async ({ command, name }) => {
      await runContract(command, repositoryRoot, name);
    },
  );
});
