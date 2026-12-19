import type { WorkflowNode } from '@genfeedai/contracts/types';
import { renderHook } from '@testing-library/react';
import type { NodeChange } from '@xyflow/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useFitUntilTouched } from './useFitUntilTouched';

const flow = vi.hoisted(() => ({ fitView: vi.fn() }));

vi.mock('@xyflow/react', () => ({
  useReactFlow: () => ({ fitView: flow.fitView }),
}));

const OPTIONS = { padding: { bottom: '88px', top: '5%', x: '5%' } } as const;
const RESIZED: NodeChange<WorkflowNode>[] = [
  {
    dimensions: { height: 520, width: 300 },
    id: 'review-1',
    type: 'dimensions',
  },
];
const MOVED: NodeChange<WorkflowNode>[] = [
  { id: 'review-1', position: { x: 10, y: 10 }, type: 'position' },
];
const USER_WHEEL = new MouseEvent('wheel');

describe('useFitUntilTouched', () => {
  beforeEach(() => {
    flow.fitView.mockClear();
    vi.stubGlobal('requestAnimationFrame', ((
      callback: FrameRequestCallback,
    ) => {
      callback(0);
      return 1;
    }) as typeof requestAnimationFrame);
  });

  it('fits again with the canvas options when an untouched node grows', () => {
    const { result } = renderHook(() => useFitUntilTouched(OPTIONS));

    result.current.refitAfterResize(RESIZED);

    expect(flow.fitView.mock.calls).toEqual([[OPTIONS]]);
  });

  it('leaves the view alone for changes that are not a new size', () => {
    const { result } = renderHook(() => useFitUntilTouched(OPTIONS));

    result.current.refitAfterResize(MOVED);

    expect(flow.fitView.mock.calls).toEqual([]);
  });

  it('keeps the view the user chose after a pointer press', () => {
    const { result } = renderHook(() => useFitUntilTouched(OPTIONS));

    result.current.markTouched();
    result.current.refitAfterResize(RESIZED);

    expect(flow.fitView.mock.calls).toEqual([]);
  });

  it.each([
    ['its own fit', null, [[OPTIONS]]],
    ['a user pan or zoom', USER_WHEEL, []],
  ])('after a move by %s, a grown node fits %#', (_label, event, calls) => {
    const { result } = renderHook(() => useFitUntilTouched(OPTIONS));

    result.current.markTouchedOnUserMove(event);
    result.current.refitAfterResize(RESIZED);

    expect(flow.fitView.mock.calls).toEqual(calls);
  });
});
