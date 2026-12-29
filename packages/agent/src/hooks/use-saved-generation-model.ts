import {
  findSavedGenerationModel,
  type SavedGenerationModel,
} from '@genfeedai/agent/utils/generation-model-choice.util';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { useOptionalUser } from '@genfeedai/contexts/user/user-context/user-context';

type SavedGenerationModelParams = Pick<
  Parameters<typeof findSavedGenerationModel>[0],
  'generationType' | 'hasStartFrame' | 'models'
> & { isUnchosen: boolean };

/** The saved default a generation card starts on while nobody chose a model. */
export function useSavedGenerationModel({
  isUnchosen,
  ...params
}: SavedGenerationModelParams): SavedGenerationModel | undefined {
  const { selectedBrand, settings } = useBrand();
  const personal = useOptionalUser()?.currentUser?.settings;

  return isUnchosen
    ? findSavedGenerationModel({
        ...params,
        brand: selectedBrand,
        organization: settings,
        personal,
      })
    : undefined;
}
