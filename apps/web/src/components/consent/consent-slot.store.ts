import { create } from 'zustand';

interface ConsentSlotState {
  /** The mounted shell's place for the privacy question, if it has one. */
  slot: HTMLElement | null;
}

export const useConsentSlotStore = create<ConsentSlotState>(() => ({
  slot: null,
}));
