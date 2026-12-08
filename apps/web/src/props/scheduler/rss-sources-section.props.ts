import type {
  CreateRssSourceInput,
  IRssSource,
  UpdateRssSourceInput,
} from '@genfeedai/contracts/interfaces';

export interface UseRssSourcesOptions {
  autoLoad?: boolean;
  brandId?: string;
}

export interface UseRssSourcesResult {
  create: (input: CreateRssSourceInput) => Promise<IRssSource>;
  error: Error | null;
  isLoading: boolean;
  pollNow: (id: string) => Promise<IRssSource>;
  refresh: () => Promise<void>;
  remove: (id: string) => Promise<void>;
  sources: IRssSource[];
  update: (id: string, input: UpdateRssSourceInput) => Promise<IRssSource>;
}
