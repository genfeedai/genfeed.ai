'use client';

import Loading from '@ui/loading/default/Loading';
import OnboardingFrame from './onboarding-frame';
import OnboardingProgress from './onboarding-progress';

/**
 * What the prerendered shell shows before the wizard knows its steps. Their
 * count and labels depend on the account type, which only the client reads, so
 * the progress bar is held empty (#10886).
 */
export default function OnboardingShellFallback() {
  return (
    <OnboardingFrame
      progress={
        <div aria-busy="true" className="w-full">
          <OnboardingProgress currentStep={0} stepLabels={[]} totalSteps={2} />
        </div>
      }
    >
      <Loading className="py-16" layout="block" size="3xl" tone="primary" />
    </OnboardingFrame>
  );
}
