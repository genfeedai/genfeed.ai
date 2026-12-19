import {
  type AgentResultTarget,
  buildAgentResultModalHref,
} from '@genfeedai/contracts/constants';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

/** Opens the details of one result over the conversation. */
export function useOpenAgentResult(): (target: AgentResultTarget) => void {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  return (target) =>
    router.push(
      buildAgentResultModalHref(
        pathname,
        searchParams?.toString() ?? '',
        target,
      ),
      { scroll: false },
    );
}
