import { useSyncExternalStore } from 'react';

/**
 * Generations that finished while this tab was open and that the person has
 * not looked at yet. The Library rail icon shows a dot while it is above zero;
 * opening the Library's assets clears it. Session-only on purpose: the bell
 * carries what must survive a reload.
 */
let unseen = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function addUnseenGenerations(count: number): void {
  if (count <= 0) return;
  unseen += count;
  emit();
}

export function clearUnseenGenerations(): void {
  if (unseen === 0) return;
  unseen = 0;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useUnseenGenerationCount(): number {
  return useSyncExternalStore(
    subscribe,
    () => unseen,
    () => 0,
  );
}
