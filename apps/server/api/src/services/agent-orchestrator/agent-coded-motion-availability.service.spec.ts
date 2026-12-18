import { AgentCodedMotionAvailabilityService } from '@api/services/agent-orchestrator/agent-coded-motion-availability.service';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const MOTION = 'Make an animated logo for the launch';
const UNRELATED = 'Draft three posts about our coffee';

function setup(options?: { isConfigured?: boolean }) {
  const availability = vi.fn().mockResolvedValue({ isAvailable: true });
  const service = new AgentCodedMotionAvailabilityService({
    availability,
    configuration: () => {
      if (options?.isConfigured === false) {
        throw new Error('visual_code_renderer_unavailable');
      }
      return {};
    },
  } as never);
  return { availability, service };
}

describe('AgentCodedMotionAvailabilityService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('follows the health check on a motion turn', async () => {
    const up = setup();
    const down = setup();
    down.availability.mockResolvedValue({ isAvailable: false });

    await expect(up.service.isAvailableForTurn([MOTION])).resolves.toBe(true);
    await expect(down.service.isAvailableForTurn([MOTION])).resolves.toBe(
      false,
    );
  });

  it('counts a health check that throws as unavailable', async () => {
    const { availability, service } = setup();
    availability.mockRejectedValue(new Error('socket hang up'));

    await expect(service.isAvailableForTurn([MOTION])).resolves.toBe(false);
  });

  it('treats a follow-up in a motion conversation as a motion turn', async () => {
    const { availability, service } = setup();
    availability.mockResolvedValue({ isAvailable: false });

    await expect(
      service.isAvailableForTurn(['Yes, go ahead', null, MOTION]),
    ).resolves.toBe(false);
  });

  it('makes no network call on an unrelated turn', async () => {
    const { availability, service } = setup();

    await expect(service.isAvailableForTurn([UNRELATED])).resolves.toBe(true);
    expect(availability).not.toHaveBeenCalled();
  });

  it('reports an unprovisioned renderer on every turn without a network call', async () => {
    const { availability, service } = setup({ isConfigured: false });

    await expect(service.isAvailableForTurn([UNRELATED])).resolves.toBe(false);
    await expect(service.isAvailableForTurn([MOTION])).resolves.toBe(false);
    expect(availability).not.toHaveBeenCalled();
  });

  it('reuses a recent check, including on unrelated turns, then checks again', async () => {
    const { availability, service } = setup();
    availability.mockResolvedValueOnce({ isAvailable: false });

    await service.isAvailableForTurn([MOTION]);
    await expect(service.isAvailable()).resolves.toBe(false);
    await expect(service.isAvailableForTurn([UNRELATED])).resolves.toBe(false);
    expect(availability).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(30_000);
    await expect(service.isAvailable()).resolves.toBe(true);
    expect(availability).toHaveBeenCalledTimes(2);
  });

  it('shares one health check between concurrent turns', async () => {
    const { availability, service } = setup();

    await expect(
      Promise.all([service.isAvailable(), service.isAvailable()]),
    ).resolves.toEqual([true, true]);
    expect(availability).toHaveBeenCalledTimes(1);
  });
});
