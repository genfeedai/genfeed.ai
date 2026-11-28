import {
  assertPostCreatableInExecutionState,
  assertPostExecutionTransition,
  resolveStoredExecutionState,
} from '@api/collections/posts/services/post-execution-transition.util';
import { TargetExecutionState } from '@genfeedai/contracts';
import {
  canTransitionPostExecutionState,
  POST_EXECUTION_TRANSITIONS,
} from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { BadRequestException } from '@nestjs/common';

const STATES = Object.values(TargetExecutionState);
const PUBLISHER_OWNED = [
  TargetExecutionState.PUBLISHING,
  TargetExecutionState.PUBLISHED,
  TargetExecutionState.FAILED,
];

describe('post execution state transitions (#11692)', () => {
  it('has a row for every state', () => {
    expect(Object.keys(POST_EXECUTION_TRANSITIONS).sort()).toEqual(
      [...STATES].sort(),
    );
  });

  it('never lets an editor reach a state the publisher owns, from any state', () => {
    const reachable = STATES.flatMap((from) =>
      PUBLISHER_OWNED.filter(
        (to) =>
          from !== to && canTransitionPostExecutionState(from, to, 'editor'),
      ).map((to) => `${from} -> ${to}`),
    );

    expect(reachable).toEqual([]);
  });

  it('gives an editor no exit from a published or a publishing post', () => {
    const exits = [
      TargetExecutionState.PUBLISHED,
      TargetExecutionState.PUBLISHING,
    ].flatMap((from) =>
      STATES.filter(
        (to) =>
          from !== to && canTransitionPostExecutionState(from, to, 'editor'),
      ).map((to) => `${from} -> ${to}`),
    );

    expect(exits).toEqual([]);
  });

  it('never moves a published post anywhere, for anyone', () => {
    for (const to of STATES) {
      if (to === TargetExecutionState.PUBLISHED) continue;
      expect(
        canTransitionPostExecutionState(
          TargetExecutionState.PUBLISHED,
          to,
          'system',
        ),
      ).toBe(false);
    }
  });

  it('allows the system everything an editor may do', () => {
    for (const from of STATES) {
      for (const to of STATES) {
        if (canTransitionPostExecutionState(from, to, 'editor')) {
          expect(canTransitionPostExecutionState(from, to, 'system')).toBe(
            true,
          );
        }
      }
    }
  });

  it('treats staying in the same state as no move', () => {
    for (const state of STATES) {
      expect(canTransitionPostExecutionState(state, state, 'editor')).toBe(
        true,
      );
    }
  });

  it('refuses an edit to failed with a message that names the publisher', () => {
    expect(() =>
      assertPostExecutionTransition(
        TargetExecutionState.DRAFT,
        TargetExecutionState.FAILED,
        'editor',
      ),
    ).toThrow(/publisher/);
  });

  it('only lets a person create a draft or a scheduled post', () => {
    const creatable = STATES.filter((state) => {
      try {
        assertPostCreatableInExecutionState(state);
        return true;
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        return false;
      }
    });

    expect(creatable.sort()).toEqual([
      TargetExecutionState.DRAFT,
      TargetExecutionState.SCHEDULED,
    ]);
  });

  it('reads a stored state the enum does not know as a draft', () => {
    expect(resolveStoredExecutionState('legacy')).toBe(
      TargetExecutionState.DRAFT,
    );
    expect(resolveStoredExecutionState(undefined)).toBe(
      TargetExecutionState.DRAFT,
    );
    expect(resolveStoredExecutionState('published')).toBe(
      TargetExecutionState.PUBLISHED,
    );
  });
});
