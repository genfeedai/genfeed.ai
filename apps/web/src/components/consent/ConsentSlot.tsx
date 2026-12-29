'use client';

import { useConsentSlotStore } from './consent-slot.store';

function registerSlot(slot: HTMLDivElement) {
  useConsentSlotStore.setState({ slot });

  return () => {
    // The next shell may have registered its own slot already.
    useConsentSlotStore.setState((state) =>
      state.slot === slot ? { slot: null } : state,
    );
  };
}

/**
 * Where a shell shows the privacy question: in the page, so it pushes the page
 * down instead of covering the account buttons, the menu or the message box.
 */
export default function ConsentSlot() {
  return <div ref={registerSlot} className="shrink-0" />;
}
