import {
  readRequestedMediaModel,
  resolveAgentMediaModel,
} from '@api/services/agent-orchestrator/tools/agent-media-model.util';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { describe, expect, it } from 'vitest';

const ctx = {
  brandId: 'brand',
  organizationId: 'org',
  userId: 'user',
} as ToolExecutionContext;

describe('resolveAgentMediaModel', () => {
  const saved = testMediaTaskModel({ 'image-to-video': 'saved/i2v' });

  it('runs the saved default when the call names no model', async () => {
    await expect(
      resolveAgentMediaModel(saved, 'image-to-video', ctx, undefined),
    ).resolves.toBe('saved/i2v');
    expect(saved.savedDefault).toHaveBeenCalledWith('image-to-video', {
      brandId: 'brand',
      organizationId: 'org',
    });
  });

  it('leaves the pick to the router when nothing is saved', async () => {
    await expect(
      resolveAgentMediaModel(saved, 'image', ctx, undefined),
    ).resolves.toBeUndefined();
  });

  it('keeps Auto and a named model over the saved default', async () => {
    await expect(
      resolveAgentMediaModel(saved, 'image-to-video', ctx, 'auto'),
    ).resolves.toBeUndefined();
    await expect(
      resolveAgentMediaModel(saved, 'image-to-video', ctx, 'named/model'),
    ).resolves.toBe('named/model');
  });
});

describe('readRequestedMediaModel', () => {
  it('runs the model the approval froze', () => {
    const approved = {
      ...ctx,
      approvedGenerationQuote: { model: 'frozen/model' },
    } as ToolExecutionContext;
    expect(readRequestedMediaModel(approved, {})).toBe('frozen/model');
    expect(readRequestedMediaModel(approved, { model: ' named ' })).toBe(
      'named',
    );
  });
});
