/** One operation of a tool that picks what it does with an argument. */
export interface McpSplitOperation {
  /** The value the original tool's picker takes. */
  value: string;
  name: string;
  description: string;
  /** The fields of the original tool this operation uses. */
  fields: readonly string[];
  required?: readonly string[];
  /** Fields of which a call gives exactly one. */
  requiredOneOf?: readonly string[];
  /** Wording for a field whose original text covers several operations. */
  notes?: Readonly<Record<string, string>>;
  /** The parts of an object field this operation takes, when not all of them. */
  parts?: Readonly<Record<string, readonly string[]>>;
  /** Set only where the operation differs from the original tool's hints. */
  isReadOnly?: true;
  isDestructive?: boolean;
}

/** A tool whose picker becomes one listed tool per value. */
export interface McpSplitToolSpec {
  /** The original tool. */
  executes: string;
  /** The argument that picks the operation. */
  picker: string;
  /** Set when the fields sit inside this argument instead of beside the picker. */
  container?: string;
  /** What text calls the tools together, when it names no single operation. */
  reference: string;
  /** Wording every operation shares for a field. */
  notes?: Readonly<Record<string, string>>;
  operations: readonly McpSplitOperation[];
}

/** What running a catalog workflow does outside the workspace. */
export type McpWorkflowEffect = 'internal' | 'external' | 'unknown';

/** The catalog fields a workflow tool is generated from. */
export interface McpWorkflowToolSource {
  description: string;
  effect: McpWorkflowEffect;
  id: string;
  inputs: ReadonlyArray<{
    accepts?: string;
    defaultValue?: unknown;
    key: string;
    label: string;
    required: boolean;
    type: string;
  }>;
  /** A step can change what exists, by the rule operations follow too. */
  isDestructive: boolean;
  /** A step reaches past the workspace, by the rule operations follow too. */
  isOpenWorld: boolean;
  name: string;
  variations: number;
}

/** What the tool that starts a workflow run says about that run. */
export interface McpDeclaredRun {
  effect: McpWorkflowEffect;
  isDestructive: boolean;
  isOpenWorld: boolean;
}

/** A call as the standard `/mcp` endpoint takes it. */
export interface McpStandardCall {
  arguments: Record<string, unknown>;
  name: string;
}
