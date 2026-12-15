import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { getActionDefinition } from '@genfeedai/actions';
import { describe, expect, it } from 'vitest';
import { buildActionExecutionInput } from '../utils/action-input';
import {
  type ActionContractJsonSchema,
  ActionContractValidationError,
  compileActionContract,
} from './action-contract';

const CATALOG_DIR = resolve(__dirname, '../../../../../workflows');

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Every config field a catalog workflow stores reaches the action contract at
 * run time, and the contracts reject unknown fields. A field the contract does
 * not declare (#12737: `aspect_ratio` on videoGen) fails the run only after a
 * user installs and executes the workflow, so check the shipped graphs here.
 * Required fields are not checked: edges supply them at run time.
 */
describe('catalog workflow action configs', () => {
  it('declare only fields their action contract accepts', {
    timeout: 60_000,
  }, () => {
    const failures: string[] = [];
    const workflowKeys = readdirSync(CATALOG_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(workflowKeys.length).toBeGreaterThan(0);

    for (const key of workflowKeys) {
      const workflow: unknown = JSON.parse(
        readFileSync(join(CATALOG_DIR, key, 'workflow.json'), 'utf8'),
      );
      const nodes =
        isRecord(workflow) && Array.isArray(workflow.nodes)
          ? workflow.nodes
          : [];
      for (const node of nodes) {
        if (!isRecord(node) || node.type !== 'genfeedAction') continue;
        // The API converter lifts variationIndex onto the engine node.
        const { variationIndex: _variationIndex, ...config } =
          isRecord(node.data) && isRecord(node.data.config)
            ? node.data.config
            : {};
        const actionId = config.actionId;
        const action =
          typeof actionId === 'string'
            ? getActionDefinition(actionId)
            : undefined;
        if (!action || typeof actionId !== 'string') {
          failures.push(`${key}/${String(node.id)}: unknown action`);
          continue;
        }
        const contract = compileActionContract(actionId, {
          inputSchema: action.inputSchema as ActionContractJsonSchema,
          outputSchema: action.outputSchema as ActionContractJsonSchema,
        });
        try {
          contract.validateInput(buildActionExecutionInput(config, {}), {
            nodeId: String(node.id),
            runId: 'catalog-check',
            workflowId: key,
            workflowVersionId: 'catalog',
          });
        } catch (error: unknown) {
          if (!(error instanceof ActionContractValidationError)) throw error;
          for (const issue of error.issues) {
            if (issue.message.includes('additional properties')) {
              failures.push(`${key}/${String(node.id)} ${issue.path}`);
            }
          }
        }
      }
    }

    expect(failures).toEqual([]);
  });
});
