/**
 * One save chain per brand, shared by every Brand Kit editor on the page.
 *
 * The voice and strategy sections each mount their own `BrandWritingVoiceEditor`,
 * so a queue owned by one editor cannot order a save from the other. Two
 * `PATCH /brands/:id/agent-config` requests then overlap, and the API's
 * compare-and-swap write gives up on the loser, which the user sees as a
 * "Failed to save" toast and an empty field after a reload. Chaining every save
 * for a brand here keeps them one at a time no matter which editor sent them.
 */
const chainsByBrand = new Map<string, Promise<unknown>>();

/** Runs `task` after every earlier save for `brandId` has settled. */
export function enqueueBrandAgentConfigSave<T>(
  brandId: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = chainsByBrand.get(brandId) ?? Promise.resolve();
  const queued = previous.then(task);

  // A failed save must not stop the saves queued behind it, so the chain keeps
  // going on the swallowed outcome while the caller still sees the rejection.
  const chain: Promise<unknown> = queued.then(
    () => undefined,
    () => undefined,
  );
  chainsByBrand.set(brandId, chain);
  void chain.then(() => {
    if (chainsByBrand.get(brandId) === chain) {
      chainsByBrand.delete(brandId);
    }
  });

  return queued;
}

/** Resolves once every save already queued for `brandId` has settled. */
export async function waitForBrandAgentConfigSaves(
  brandId: string,
): Promise<void> {
  await chainsByBrand.get(brandId);
}
