'use client';

import type {
  HeyGenCatalogAvatar,
  IAvatar,
} from '@genfeedai/contracts/interfaces';
import { heyGenAvatarValue } from '@helpers/voice/heygen-identity.helper';
import { EnvironmentService } from '@services/core/environment.service';
import SelectedAvatarPreview from '@ui/display/selected-avatar-preview/SelectedAvatarPreview';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import { MetaLine } from '@ui/typography/meta-line';
import { getIngredientDisplayLabel } from '@utils/media/ingredient-type.util';
import { useTranslations } from 'next-intl';

type BrandIdentityAvatarFieldProps = {
  avatars: IAvatar[];
  providerAvatars?: HeyGenCatalogAvatar[];
  selectedAvatarId: string;
  selectedAvatar: IAvatar | null;
  isLoadingAvatars: boolean;
  onAvatarChange: (value: string) => void;
};

export default function BrandIdentityAvatarField({
  avatars,
  providerAvatars = [],
  selectedAvatarId,
  selectedAvatar,
  isLoadingAvatars,
  onAvatarChange,
}: BrandIdentityAvatarFieldProps) {
  const translateAsset = useTranslations('ui.assetLabel');
  return (
    <>
      <SettingsRow htmlFor="brand-default-avatar" label="Default Avatar">
        <Select
          disabled={isLoadingAvatars}
          onValueChange={(value) =>
            onAvatarChange(value === 'none' ? '' : value)
          }
          value={selectedAvatarId || 'none'}
        >
          <SelectTrigger
            id="brand-default-avatar"
            className="w-full"
            data-testid="brand-default-avatar-trigger"
          >
            <SelectValue
              placeholder={
                isLoadingAvatars
                  ? 'Loading avatars...'
                  : 'Select a saved avatar for this brand'
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Use organization fallback</SelectItem>
            {providerAvatars.map((avatar) => (
              <SelectItem
                key={heyGenAvatarValue(avatar.avatarRef)}
                value={heyGenAvatarValue(avatar.avatarRef)}
                disabled={!avatar.avatarRef.readiness.usable}
              >
                <MetaLine
                  isInline
                  items={[
                    avatar.name,
                    avatar.avatarRef.ownership === 'public'
                      ? 'Public preset'
                      : 'Personal HeyGen',
                    avatar.avatarRef.readiness.reason
                      ? avatar.avatarRef.readiness.reason
                      : null,
                  ]}
                />
              </SelectItem>
            ))}
            {avatars.map((avatar) => (
              <SelectItem key={avatar.id} value={avatar.id}>
                {getIngredientDisplayLabel(avatar) ||
                  translateAsset('untitled')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      {selectedAvatar ? (
        <SelectedAvatarPreview
          description="Leave empty to inherit the organization avatar."
          imageAlt={
            getIngredientDisplayLabel(selectedAvatar) || 'Selected avatar'
          }
          imageUrl={
            selectedAvatar.ingredientUrl ||
            `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`
          }
          title={getIngredientDisplayLabel(selectedAvatar) || 'Selected avatar'}
        />
      ) : null}
    </>
  );
}
