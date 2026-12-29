import { readRecord } from '@genfeedai/contracts/constants/type-guards.constant';

/**
 * Builds the exact JSON object delivered to a Genfeed action implementation.
 * Persisted engine metadata is removed before payload, node config, and edge
 * inputs are merged in increasing precedence order.
 */
export function buildActionExecutionInput(
  nodeConfig: Record<string, unknown>,
  inputs: ReadonlyMap<string, unknown> | Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const {
    actionId: _actionId,
    inputVariableKeys: _inputVariableKeys,
    parameters,
    payload,
    ...config
  } = nodeConfig;

  const input = {
    ...readRecord(parameters),
    ...readRecord(payload),
    ...config,
    ...(inputs instanceof Map ? Object.fromEntries(inputs) : inputs),
  };

  return Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  );
}

/**
 * One edge into a list input arrives as a bare value, because the engine only
 * builds a list from the second edge on. A list the action declares therefore
 * wraps a single value, so an optional second image can be left out.
 */
export function wrapSingleListInputs(
  inputs: ReadonlyMap<string, unknown>,
  inputSchema: Readonly<Record<string, unknown>>,
): Map<string, unknown> {
  const properties = readRecord(inputSchema.properties);
  return new Map(
    [...inputs].map(([handle, value]) => [
      handle,
      value !== undefined &&
      value !== null &&
      !Array.isArray(value) &&
      readRecord(properties[handle]).type === 'array'
        ? [value]
        : value,
    ]),
  );
}
