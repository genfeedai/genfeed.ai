import {
  type IngredientAvatarSchema,
  ingredientAvatarSchema,
} from '@genfeedai/client/schemas';
import {
  ButtonSize,
  ButtonVariant,
  IngredientCategory,
  ModalEnum,
} from '@genfeedai/contracts';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { Ingredient } from '@genfeedai/models/content/ingredient.model';
import type { ModalAvatarProps } from '@genfeedai/props/modals/modal.props';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import ModalActions from '@ui/modals/actions/ModalActions';
import Modal from '@ui/modals/modal/Modal';
import { Button } from '@ui/primitives/button';
import FormControl from '@ui/primitives/field';
import { Form } from '@ui/primitives/form';
import { FormTextarea } from '@ui/primitives/textarea.form';

import { ArrowUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ChangeEvent, useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';
import { useFocusFirstInput } from '@/hooks/ui/use-focus-first-input/use-focus-first-input';
import { useFormSubmitWithState } from '@/hooks/utils/use-form-submit/use-form-submit';

export default function ModalAvatar({
  avatarId,
  voiceId,
  text,
  onConfirm,
}: ModalAvatarProps) {
  const translate = useTranslations('ui.modalAvatar');

  const getIngredientsService = useAuthedService((token) =>
    IngredientsService.getInstance(token),
  );

  const avatarIngredients = useIngredientsById(
    useMemo(() => (avatarId ? [avatarId] : []), [avatarId]),
  );

  const { isSubmitting, onSubmit } = useFormSubmitWithState(() =>
    submitModalAvatar(),
  );

  const form = useForm<IngredientAvatarSchema>({
    defaultValues: {
      avatar: '',
      category: 'avatar',
      text: '',
      voice: '',
    },
    resolver: standardSchemaResolver(ingredientAvatarSchema),
  });
  const formRef = useFocusFirstInput<HTMLFormElement>();

  // use-effect-audit: ignore writes the loaded values into the form store
  useEffect(() => {
    if (avatarId && voiceId) {
      form.setValue('avatar', avatarId, { shouldValidate: true });
      form.setValue('voice', voiceId, { shouldValidate: true });
      form.setValue('text', text, { shouldValidate: true });
    }
  }, [avatarId, voiceId, text, form.setValue]);

  const closeAvatarModal = () => {
    closeModal(ModalEnum.AVATAR);
    form.reset();
  };

  const submitModalAvatar = async () => {
    const url = `POST /ingredients`;
    try {
      const service = await getIngredientsService();
      const mediaData = new Ingredient({
        ...form.getValues(),
        category: IngredientCategory.AVATAR,
      });

      const data = await service.post(form.getValues('category'), mediaData);
      logger.info(`${url} success`, data);
      closeAvatarModal();
    } catch (error) {
      logger.error(`${url} failed`, error);
    }
  };

  const processKeyDownModalAvatar = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
  ) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (!isSubmitting && form.formState.isValid) {
        submitModalAvatar();
      }
    }
  };

  const updateModalAvatar = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    form.setValue(name as keyof IngredientAvatarSchema, value, {
      shouldValidate: true,
    });
  };

  return (
    <Modal id={ModalEnum.AVATAR} title={translate('generateVideo')}>
      <Form ref={formRef} onSubmit={onSubmit}>
        <div className="w-full md:col-span-2 flex flex-col md:flex-row gap-4">
          <div className="relative aspect-[9/16] w-full md:w-1/2 h-auto">
            <IngredientThumbnail
              alt={translate('avatar')}
              className="size-full object-cover object-center outline-media"
              ingredient={avatarIngredients.get(avatarId)}
              isPriority
              sizes="(max-width: 768px) 100vw, (max-width: 1200px) 50vw, 33vw"
            />
          </div>

          <div className="flex flex-col gap-2 w-full md:w-1/2">
            <FormControl label={translate('text')}>
              <FormTextarea
                name="text"
                placeholder={translate('enterAText')}
                control={form.control}
                onChange={updateModalAvatar}
                isDisabled={isSubmitting}
                onKeyDown={processKeyDownModalAvatar}
              />
            </FormControl>
          </div>
        </div>

        <ModalActions>
          <Button
            label={translate('cancel')}
            variant={ButtonVariant.SECONDARY}
            size={ButtonSize.LG}
            className="mb-4 md:mb-0"
            isLoading={isSubmitting}
            onClick={() => {
              form.reset();
              closeAvatarModal();
            }}
          />

          <Button
            variant={ButtonVariant.DEFAULT}
            icon={<ArrowUp />}
            type="submit"
            label={translate('video')}
            isDisabled={isSubmitting || !form.formState.isValid}
          />
        </ModalActions>
      </Form>
    </Modal>
  );
}
