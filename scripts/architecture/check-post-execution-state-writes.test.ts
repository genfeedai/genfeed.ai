import { describe, expect, it } from 'vitest';
import {
  applyAllowances,
  findPostStateWrites,
  staleAllowances,
} from './check-post-execution-state-writes';

function lines(source: string): number[] {
  return findPostStateWrites([
    { file: 'apps/server/api/src/a.service.ts', source },
  ]).map((write) => write.line);
}

describe('post execution state writes', () => {
  it('flags a data object that sets a publisher-owned state', () => {
    const source = `
await prisma.post.update({
  data: { targetExecutionState: TargetExecutionState.PUBLISHED },
  where: { id },
});`;

    expect(lines(source)).toEqual([3]);
  });

  it('flags the string spelling and a plain assignment', () => {
    const source = `
const data = { targetExecutionState: 'failed' };
post.targetExecutionState = TargetExecutionState.PUBLISHING;`;

    expect(lines(source)).toEqual([2, 3]);
  });

  it('leaves the states an editor may set alone', () => {
    const source = `
await prisma.post.create({
  data: { targetExecutionState: TargetExecutionState.DRAFT },
});
await prisma.post.update({
  data: { targetExecutionState: TargetExecutionState.SCHEDULED },
});`;

    expect(lines(source)).toEqual([]);
  });

  it('reads a state in a where, AND or OR filter as a read', () => {
    const source = `
await prisma.post.findMany({
  where: {
    AND: [{ OR: [{ targetExecutionState: TargetExecutionState.PUBLISHED }] }],
    targetExecutionState: TargetExecutionState.FAILED,
  },
});`;

    expect(lines(source)).toEqual([]);
  });

  it('keeps a write after a filter in the same call', () => {
    const source = `
await prisma.post.updateMany({
  data: { targetExecutionState: TargetExecutionState.FAILED },
  where: { targetExecutionState: TargetExecutionState.PUBLISHING },
});`;

    expect(lines(source)).toEqual([3]);
  });

  it('lets a listed file keep the writes it has and flags one more', () => {
    const writes = findPostStateWrites([
      {
        file: 'apps/server/api/src/a.service.ts',
        source: `
const a = { targetExecutionState: 'published' };
const b = { targetExecutionState: 'failed' };`,
      },
    ]);

    expect(
      applyAllowances(writes, [
        { count: 2, file: 'apps/server/api/src/a.service.ts' },
      ]),
    ).toEqual([]);
    expect(
      applyAllowances(writes, [
        { count: 1, file: 'apps/server/api/src/a.service.ts' },
      ]).map((write) => write.line),
    ).toEqual([3]);
  });

  it('flags every write in a file nobody listed', () => {
    const writes = findPostStateWrites([
      {
        file: 'apps/server/api/src/new.service.ts',
        source: `const a = { targetExecutionState: 'published' };`,
      },
    ]);

    expect(applyAllowances(writes, [])).toHaveLength(1);
  });

  it('reports an allowance above the writes a file has, or for a file with none', () => {
    const writes = findPostStateWrites([
      {
        file: 'apps/server/api/src/a.service.ts',
        source: `const a = { targetExecutionState: 'published' };`,
      },
    ]);

    expect(
      staleAllowances(writes, [
        { count: 1, file: 'apps/server/api/src/a.service.ts' },
      ]),
    ).toEqual([]);
    expect(
      staleAllowances(writes, [
        { count: 3, file: 'apps/server/api/src/a.service.ts' },
        { count: 1, file: 'apps/server/api/src/gone.service.ts' },
      ]).map(({ file, message }) => [file, message]),
    ).toEqual([
      [
        'apps/server/api/src/a.service.ts',
        'allows 3 write(s) but the file has 1; lower it in scripts/architecture/post-execution-state-writes.baseline.ts',
      ],
      [
        'apps/server/api/src/gone.service.ts',
        'allows 1 write(s) but the file has 0; remove its entry from scripts/architecture/post-execution-state-writes.baseline.ts',
      ],
    ]);
  });
});
