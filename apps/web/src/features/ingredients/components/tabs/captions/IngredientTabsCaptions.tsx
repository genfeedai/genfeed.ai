'use client';

import {
  ButtonSize,
  ButtonVariant,
  CaptionFormat,
  IngredientCategory,
} from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import type {
  ICaption,
  IFieldOption,
  IMetadata,
} from '@genfeedai/contracts/interfaces';
import { useAuthIdentity } from '@genfeedai/hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { CaptionsService } from '@genfeedai/services/content/captions.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { VideosService } from '@genfeedai/services/ingredients/videos.service';
import { useQuery } from '@tanstack/react-query';
import Card from '@ui/card/Card';
import Loading from '@ui/loading/default/Loading';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { SelectField } from '@ui/primitives/select';
import DateText from '@ui/time/DateText';
import { Download, Plus, Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { type ChangeEvent, useMemo, useState } from 'react';
import type { IngredientTabsCaptionsProps } from '@/props/content/ingredient.props';

const languageOptions: IFieldOption[] = [
  { label: 'English', value: 'en' },
  // { value: 'es', label: 'Spanish' },
  // { value: 'fr', label: 'French' },
  // { value: 'de', label: 'German' },
  // { value: 'it', label: 'Italian' },
  // { value: 'pt', label: 'Portuguese' },
  // { value: 'zh', label: 'Chinese' },
  // { value: 'ja', label: 'Japanese' },
  // { value: 'ko', label: 'Korean' },
];

const formatOptions: IFieldOption[] = [{ label: 'SRT (SubRip)', value: 'srt' }];

export default function IngredientTabsCaptions({
  ingredient,
}: IngredientTabsCaptionsProps) {
  const translateText = useTranslations('pages.ingredientTabs');

  const selectionLabels = useTranslations('ui.selectionGroups');
  const translate = useTranslations('ui.ingredientCaptions');
  const { isSignedIn } = useAuthIdentity();
  const { push } = useRouter();
  const { href } = useOrgUrl();
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );

  const getCaptionsService = useAuthedService((token: string) =>
    CaptionsService.getInstance(token),
  );

  const getVideosService = useAuthedService((token: string) =>
    VideosService.getInstance(token),
  );

  const [language, setLanguage] = useState('en');
  const [format, setFormat] = useState<CaptionFormat>(CaptionFormat.SRT);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isGeneratingVideo, setIsGeneratingVideo] = useState(false);
  const [selectedCaption, setSelectedCaption] = useState<ICaption | null>(null);

  const {
    data: captions = [],
    isLoading,
    refetch: refreshCaptions,
  } = useQuery({
    queryKey: ['ingredient-captions', ingredient.id],
    queryFn: async () => {
      const service = await getVideosService();
      return service.findCaptions(ingredient.id);
    },
    enabled: !!isSignedIn,
  });

  // Set selectedCaption when captions load
  if (captions.length > 0 && !selectedCaption) {
    setSelectedCaption(captions[0]);
  }

  const handleGenerateCaption = async () => {
    setIsGenerating(true);

    try {
      const service = await getCaptionsService();
      const data = await service.post({
        format,
        ingredient: ingredient.id,
        language,
      });

      notificationsService.success('Caption generated successfully');
      await refreshCaptions();

      setSelectedCaption(data);
    } catch (error) {
      logger.error('Failed to generate caption', error);
      notificationsService.error('Failed to generate caption');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateVideoWithCaption = async () => {
    if (!selectedCaption) {
      return;
    }

    setIsGeneratingVideo(true);

    try {
      const service = await getVideosService();

      // Generate video with captions burned in
      const data = await service.postCaptions(
        ingredient.id,
        selectedCaption.id,
      );

      notificationsService.success('Video with captions is being generated…');

      logger.info('Video generated', data);

      push(href(createLibraryAssetRoute(IngredientCategory.VIDEO, data.id)));
    } catch (error) {
      logger.error('Failed to generate video with captions', error);
      notificationsService.error('Failed to generate video with captions');
    } finally {
      setIsGeneratingVideo(false);
    }
  };

  const handleDownloadCaption = (caption: ICaption) => {
    const blob = new Blob([caption.content || ''], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;

    const metadata = ingredient.metadata as IMetadata;

    link.download = `${metadata.label || 'caption'}_${caption.language}.${caption.format || 'srt'}`;
    link.click();
    URL.revokeObjectURL(url);

    notificationsService.success('Caption downloaded');
  };

  if (isLoading) {
    return <Loading isFullSize={false} />;
  }

  return (
    <div className="space-y-4">
      {/* Generate New Caption */}
      <Card>
        <h3 className="text-lg font-semibold mb-4">
          {translateText('generateCaption')}
        </h3>

        <div className="grid grid-cols-2 gap-4 mb-4">
          <SelectField
            name="language"
            label={translateText('language')}
            placeholder={translateText('selectLanguage')}
            value={language}
            onChange={(e: ChangeEvent<HTMLSelectElement>) =>
              setLanguage(e.target.value)
            }
          >
            {languageOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>

          <SelectField
            name="format"
            label={translateText('format')}
            placeholder={translateText('selectFormat')}
            value={format}
            onChange={(e: ChangeEvent<HTMLSelectElement>) =>
              setFormat(e.target.value as CaptionFormat)
            }
          >
            {formatOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </SelectField>
        </div>

        <Button
          label={translateText('generateCaption')}
          icon={<Plus className="text-xl" />}
          onClick={handleGenerateCaption}
          isLoading={isGenerating}
          variant={ButtonVariant.DEFAULT}
          className="w-full"
        />
      </Card>

      {/* Existing Captions */}
      {captions.length > 0 ? (
        <Card>
          <h3 className="text-lg font-semibold mb-4">
            {translateText('existingCaptions', { count: captions.length })}
          </h3>

          <OptionTileGroup
            ariaLabel={selectionLabels('existingCaptions')}
            className="mb-4"
            columns={1}
            onValueChange={(captionId) =>
              setSelectedCaption(
                captions.find((caption) => caption.id === captionId) ?? null,
              )
            }
            value={selectedCaption?.id}
          >
            {captions.map((caption: ICaption) => (
              <div className="flex items-center gap-2" key={caption.id}>
                <OptionTile
                  description={
                    <>
                      {translate('createdPrefix')}
                      <DateText hasTime={false} value={caption.createdAt} />
                    </>
                  }
                  title={`${caption.language?.toUpperCase()} - ${
                    caption.format?.toUpperCase() || 'SRT'
                  }`}
                  value={caption.id}
                />
                <Button
                  icon={<Download className="text-xl" />}
                  onClick={() => handleDownloadCaption(caption)}
                  variant={ButtonVariant.GHOST}
                  size={ButtonSize.SM}
                  tooltip={translateText('downloadCaption')}
                />
              </div>
            ))}
          </OptionTileGroup>

          {selectedCaption && (
            <>
              <div className="p-4 bg-tertiary mb-4">
                <p className="text-sm font-semibold mb-2">
                  {translateText('captionPreview')}
                </p>
                <p className="text-sm whitespace-pre-wrap line-clamp-6">
                  {selectedCaption.content || 'Caption content available'}
                </p>
              </div>

              <Button
                label={translateText('generateVideo')}
                icon={<Sparkles className="text-xl" />}
                onClick={handleGenerateVideoWithCaption}
                isLoading={isGeneratingVideo}
                variant={ButtonVariant.DEFAULT}
                className="w-full"
              />
            </>
          )}
        </Card>
      ) : (
        <Alert variant="info">
          {translateText('noCaptionsGeneratedYetUse')}
        </Alert>
      )}
    </div>
  );
}
