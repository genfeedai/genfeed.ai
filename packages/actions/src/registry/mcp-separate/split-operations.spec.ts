import { describe, expect, it } from 'vitest';
import type { ToolParameterSchema } from '../../interfaces/tool-definition.interface';
import { getToolByName } from '../tool-registry';
import { MCP_SPLIT_TOOLS } from './split-operations';

type Fields = Record<string, { enum?: string[] } & ToolParameterSchema>;

function fieldsOf(executes: string): Fields {
  return getToolByName(executes)?.parameters.properties as Fields;
}

/** Fields that stay beside the picker when the others sit in a container. */
function operationFields(spec: (typeof MCP_SPLIT_TOOLS)[number]): Fields {
  const fields = fieldsOf(spec.executes);
  return spec.container
    ? (fields[spec.container]?.properties as Fields)
    : fields;
}

describe.each(MCP_SPLIT_TOOLS.map((spec) => [spec.executes, spec] as const))(
  '%s',
  (_name, spec) => {
    it('has a tool for every operation of the original', () => {
      expect(spec.operations.map(({ value }) => value).sort()).toEqual(
        [...(fieldsOf(spec.executes)[spec.picker]?.enum ?? [])].sort(),
      );
    });

    it('offers every field of the original on some operation', () => {
      const offered = new Set(spec.operations.flatMap(({ fields }) => fields));
      const missing = Object.keys(operationFields(spec)).filter(
        (field) => field !== spec.picker && !offered.has(field),
      );
      expect(missing).toEqual([]);
    });

    it('names only fields the original has', () => {
      const known = Object.keys(operationFields(spec));
      for (const operation of spec.operations) {
        expect(known).toEqual(expect.arrayContaining([...operation.fields]));
        expect(operation.fields).toEqual(
          expect.arrayContaining([
            ...(operation.required ?? []),
            ...Object.keys(operation.notes ?? {}),
            ...Object.keys(operation.parts ?? {}),
          ]),
        );
        for (const [field, parts] of Object.entries(operation.parts ?? {}))
          expect(
            Object.keys(operationFields(spec)[field]?.properties ?? {}),
          ).toEqual(expect.arrayContaining([...parts]));
      }
    });
  },
);
