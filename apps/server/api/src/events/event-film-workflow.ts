import {
  executeAwaitedForEach,
  parseForEachOptions,
} from '@api/collections/workflows/system-workflow-for-each.util';
import { STORY_INNER_WORKFLOWS } from '@api/collections/workflows/utils/inner-workflow-steps.util';
import {
  WORKFLOW_CATALOG_DATA,
  WORKFLOW_CATALOG_SOURCE,
} from '@genfeedai/contracts/constants/workflow-catalog.generated';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import {
  buildActionExecutionInput,
  DEFAULT_VIDEO_GENERATION_GATE_CONFIG,
  type ExecutableWorkflow,
  PromptConstructorExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { traced } from '@libs/tracing/traced';

type Values = Record<string, unknown>;
export type FilmAction = (request: {
  workflowKey: string;
  runId: string;
  nodeId: string;
  action: string;
  position: number;
  input: Values;
  values: Values;
}) => Promise<unknown>;

const ACTIONS = [
  'llm',
  'imageGen',
  'videoGen',
  'textToSpeech',
  'musicSource',
  'story.poster-overlay',
  'story.compose-film',
  'story.picture-book',
  'story.radio-mix',
  'story.generate-song',
];

/** The public caller cannot supply a graph, action id, model or storage key.
 * One isolated engine per run keeps platform-paid executors out of tenant workflows. */
export const runFilmWorkflow = traced(
  'runFilmWorkflow',
  async (
    key: string,
    values: Values,
    runId: string,
    action: FilmAction,
    position = 0,
  ): Promise<Values> => {
    const graph = WORKFLOW_CATALOG_DATA.find((entry) => entry.key === key);
    if (!graph) throw new Error(`Film workflow unavailable: ${key}`);
    const workflow: ExecutableWorkflow = {
      id: key,
      versionId: WORKFLOW_CATALOG_SOURCE.commit,
      lockedNodeIds: [],
      organizationId: '',
      userId: '',
      edges: graph.edges ?? [],
      nodes: graph.nodes.map((node) => ({
        id: node.id,
        label: node.data.label,
        type: node.type,
        config: {
          ...node.data.config,
          ...Object.fromEntries(
            (node.data.inputVariableKeys ?? [])
              .filter((k) => values[k] !== undefined)
              .map((k) => [k, values[k]]),
          ),
        },
        inputs: [],
      })),
    };
    const engine = new WorkflowEngine({
      creditCosts: {},
      maxConcurrency: 2,
      // Outside a tenant run the engine answers a long clip with a four-second
      // pilot and waits for its approval. Nobody approves one here, so the pilot
      // would end up in the film.
      videoGenerationGate: {
        ...DEFAULT_VIDEO_GENERATION_GATE_CONFIG,
        isEnabled: false,
      },
    });
    const outputs: Values = {};
    const promptBuilder = new PromptConstructorExecutor();
    engine.registerExecutor('workflowInput', async (node) => {
      const name = String(node.config.inputName);
      const value =
        values[name] ??
        node.config.defaultValue ??
        graph.inputVariables?.find((input) => input.key === name)?.defaultValue;
      if (value === undefined && node.config.required)
        throw new Error(`Missing workflow input ${name}`);
      return value;
    });
    engine.registerExecutor(
      'promptConstructor',
      async (node, inputs, context) =>
        (await promptBuilder.execute({ node, inputs, context })).data,
    );
    engine.registerExecutor('workflow.collect-output', async (node, inputs) => {
      const result = Object.fromEntries(inputs);
      Object.assign(outputs, result);
      if (node.config.outputName)
        outputs[String(node.config.outputName)] =
          result.value ?? result.input ?? result;
      return result;
    });
    engine.registerExecutor('reviewGate', async (node, inputs) => {
      if (
        key !== 'story-film-scenes' ||
        node.config.autoApproveIfNoResponse !== true ||
        Number(node.config.timeoutHours) !== 12
      )
        throw new Error('Invalid story review gate');
      outputs.reviewGate = node.id;
      return Object.fromEntries(inputs);
    });
    async function child(childKey: string, index: number, args: Values) {
      if (
        !STORY_INNER_WORKFLOWS.has(childKey) ||
        STORY_INNER_WORKFLOWS.has(key)
      )
        throw new Error('Unexpected story child workflow');
      const executionId = `${runId}/${childKey}/${index}`;
      const result = await runFilmWorkflow(
        childKey,
        args,
        executionId,
        action,
        index,
      );
      return {
        result,
        provenance: {
          workflowId: childKey,
          workflowLabel: childKey,
          executionId,
        },
      };
    }
    engine.registerExecutor('workflow.run-child', async (node, inputs) => {
      const { childWorkflowId, baseInput, ...rest } = buildActionExecutionInput(
        node.config,
        inputs,
      );
      return (
        await child(String(childWorkflowId), 0, {
          ...readRecord(baseInput),
          ...rest,
        })
      ).result;
    });
    engine.registerExecutor('workflow.for-each', async (node, inputs) => {
      const options = parseForEachOptions(
        buildActionExecutionInput(node.config, inputs),
      );
      if (options.mode !== 'await' || options.items.length > 25)
        throw new Error('Invalid story batch');
      return executeAwaitedForEach({
        items: options.items,
        failureMode: 'fail-fast',
        maxConcurrency: Math.min(3, options.maxConcurrency),
        childContexts: options.items.map(() => ({
          organizationId: '',
          userId: '',
        })),
        executeItem: (index) =>
          child(options.childWorkflowId, index, {
            ...options.baseInput,
            [options.itemInputKey]: options.items[index],
          }),
      });
    });
    for (const id of ACTIONS)
      engine.registerExecutor(id, (node, inputs) =>
        action({
          workflowKey: key,
          runId,
          nodeId: node.id,
          action: id,
          position,
          input: buildActionExecutionInput(node.config, inputs),
          values,
        }),
      );
    const run = await engine.execute(workflow, {
      // Providers are awaited inside the order checkpoint, without tenant callbacks.
      maxRetries: 0,
    });
    if (run.status !== 'completed')
      throw new Error(
        run.error ??
          [...run.nodeResults.values()].find((r) => r.error)?.error ??
          'Story workflow failed',
      );
    return outputs;
  },
);
