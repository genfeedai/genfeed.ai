import { TrainingsOperationsController } from '@api/collections/trainings/controllers/operations/trainings-operations.controller';
import { TrainingsController } from '@api/collections/trainings/controllers/trainings.controller';
import { CreditsGuard } from '@api/helpers/guards/credits/credits.guard';
import { TrainingIntakeGuard } from '@api/helpers/guards/training-access/training-intake.guard';
import {
  DEFAULT_PLATFORM_FEATURE_SETTINGS,
  DEFAULT_PLATFORM_FLAGS,
} from '@genfeedai/contracts/constants';
import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it, vi } from 'vitest';

function createGuard(state: { isResolved: boolean; isTrainingOn: boolean }) {
  const getFeatureSettingsState = vi.fn(async () => ({
    isResolved: state.isResolved,
    settings: {
      ...DEFAULT_PLATFORM_FEATURE_SETTINGS,
      flags: { ...DEFAULT_PLATFORM_FLAGS, model_training: state.isTrainingOn },
    },
  }));
  return new TrainingIntakeGuard(
    { warn: vi.fn() } as never,
    { getFeatureSettingsState } as never,
  );
}

function routeGuards(handler: unknown): unknown[] {
  return Reflect.getMetadata(GUARDS_METADATA, handler as object) ?? [];
}

describe('TrainingIntakeGuard (#14049)', () => {
  it('refuses a new training while trainings are paused', async () => {
    const guard = createGuard({ isResolved: true, isTrainingOn: false });

    const refusal = await guard.canActivate().catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(ForbiddenException);
    expect((refusal as ForbiddenException).getResponse()).toMatchObject({
      code: 'TRAINING_PAUSED',
      title: 'New trainings are paused',
    });
  });

  it('refuses while the platform flags cannot be read', async () => {
    const guard = createGuard({ isResolved: false, isTrainingOn: true });

    await expect(guard.canActivate()).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('starts trainings again once an operator reopens them', async () => {
    const guard = createGuard({ isResolved: true, isTrainingOn: true });

    await expect(guard.canActivate()).resolves.toBe(true);
  });

  it('runs before credits are held on the create route', () => {
    const guards = routeGuards(TrainingsController.prototype.create);

    expect(guards).toContain(TrainingIntakeGuard);
    expect(guards.indexOf(TrainingIntakeGuard)).toBeLessThan(
      guards.indexOf(CreditsGuard),
    );
  });

  it('guards the relaunch route', () => {
    expect(
      routeGuards(TrainingsOperationsController.prototype.relaunchTraining),
    ).toContain(TrainingIntakeGuard);
  });
});
