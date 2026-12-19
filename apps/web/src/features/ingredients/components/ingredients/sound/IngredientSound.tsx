import type { IIngredient } from '@genfeedai/contracts/interfaces';
import Card from '@ui/card/Card';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import { useTranslations } from 'next-intl';
import type { IngredientSoundProps } from '@/props/content/ingredient.props';

export default function IngredientSound({ ingredients }: IngredientSoundProps) {
  const translate = useTranslations('ui.assetLabel');
  return (
    <>
      {ingredients.map((sound: IIngredient) => (
        <Card key={sound.id} data-testid="ingredient-sound-item">
          <div className="flex items-center justify-between">
            <div className="flex flex-col h-full">
              <h3 className="font-medium text-lg">
                {sound.metadataLabel || translate('untitled')}
              </h3>
              <p className="text-muted-foreground">
                {sound.metadataDescription}
              </p>
            </div>

            <MediaPlayer
              src={sound.ingredientUrl}
              label={sound.metadataLabel || translate('untitled')}
              stopOnUnmount
            />
          </div>
        </Card>
      ))}
    </>
  );
}
