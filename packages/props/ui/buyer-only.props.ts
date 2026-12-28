import type { ReactNode } from 'react';

export interface BuyerOnlyProps {
  /** The button, link or form that leads to a payment. */
  children: ReactNode;
  /** What a person who cannot pay sees instead of the plain sentence. */
  fallback?: ReactNode;
}
