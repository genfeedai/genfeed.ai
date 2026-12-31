export function isMissingInputValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim().length === 0)
  );
}

/**
 * A run of a branded workflow acts for that workflow's brand, so a declared
 * `brandId` input the caller left empty is the workflow's own brand. A given
 * value is kept: the nodes that read it check it against the organization.
 */
export function withWorkflowBrandInput(
  workflow: {
    brandId?: string | null;
    inputVariables?: ReadonlyArray<{ key: string }>;
  },
  inputValues: Record<string, unknown>,
): Record<string, unknown> {
  const isDeclared = (workflow.inputVariables ?? []).some(
    (variable) => variable.key === 'brandId',
  );
  return isDeclared &&
    workflow.brandId &&
    isMissingInputValue(inputValues.brandId)
    ? { ...inputValues, brandId: workflow.brandId }
    : inputValues;
}
