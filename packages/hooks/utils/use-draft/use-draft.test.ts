import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useDraft } from './use-draft';

describe('useDraft', () => {
  it('starts from the saved value', () => {
    const { result } = renderHook(() => useDraft('saved', 'a'));

    expect(result.current[0]).toBe('saved');
  });

  it('keeps typed text when the saved value changes under the same record', () => {
    const { result, rerender } = renderHook(
      ({ saved }) => useDraft(saved, 'a'),
      { initialProps: { saved: 'Hello' } },
    );

    act(() => result.current[1]('Hello wor'));
    rerender({ saved: 'Hello' });
    rerender({ saved: 'Hello wo' });

    expect(result.current[0]).toBe('Hello wor');
  });

  it('loads the saved value of a different record', () => {
    const { result, rerender } = renderHook(
      ({ saved, identity }) => useDraft(saved, identity),
      { initialProps: { saved: 'one', identity: 'a' } },
    );

    act(() => result.current[1]('typed'));
    rerender({ saved: 'two', identity: 'b' });

    expect(result.current[0]).toBe('two');
  });

  it('takes the saved value once the record finishes loading', () => {
    const { result, rerender } = renderHook(
      ({ saved, identity }) => useDraft(saved, identity),
      { initialProps: { saved: '', identity: null as string | null } },
    );

    rerender({ saved: 'loaded', identity: 'a' });

    expect(result.current[0]).toBe('loaded');
  });

  it('puts the saved value back on reset', () => {
    const { result } = renderHook(() => useDraft('saved', 'a'));

    act(() => result.current[1]('typed'));
    act(() => result.current[2]());

    expect(result.current[0]).toBe('saved');
  });
});
