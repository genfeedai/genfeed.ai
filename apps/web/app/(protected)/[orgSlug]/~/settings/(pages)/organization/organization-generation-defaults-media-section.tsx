import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import type { MediaSectionProps } from '@/features/settings/props/organization-generation-defaults-media-section.props';

export default function OrganizationGenerationDefaultsMediaSection({
  imageModels,
  videoModels,
  musicModels,
  defaultImageModel,
  defaultVideoModel,
  defaultImageToVideoModel,
  defaultMusicModel,
  onDefaultImageModelChange,
  onDefaultVideoModelChange,
  onDefaultImageToVideoModelChange,
  onDefaultMusicModelChange,
}: MediaSectionProps) {
  return (
    <SettingsSection
      variant="subsection"
      description="These are the organization-level baseline models for image, video, image-to-video, and music generation. Brands can inherit them or override them in brand settings."
      title="Media"
    >
      <SettingsRow
        htmlFor="org-default-image-model"
        label="Default Image Model"
      >
        <Select
          onValueChange={(value) =>
            onDefaultImageModelChange(value === 'none' ? '' : value)
          }
          value={defaultImageModel || 'none'}
        >
          <SelectTrigger id="org-default-image-model" className="w-full">
            <SelectValue placeholder="Select an image model" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Use system default</SelectItem>
            {imageModels.map((model) => (
              <SelectItem key={model.id} value={model.key}>
                {model.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        htmlFor="org-default-video-model"
        label="Default Video Model"
      >
        <Select
          onValueChange={(value) =>
            onDefaultVideoModelChange(value === 'none' ? '' : value)
          }
          value={defaultVideoModel || 'none'}
        >
          <SelectTrigger id="org-default-video-model" className="w-full">
            <SelectValue placeholder="Select a video model" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Use system default</SelectItem>
            {videoModels.map((model) => (
              <SelectItem key={model.id} value={model.key}>
                {model.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        htmlFor="org-default-image-to-video-model"
        label="Default Image-to-Video Model"
      >
        <Select
          onValueChange={(value) =>
            onDefaultImageToVideoModelChange(value === 'none' ? '' : value)
          }
          value={defaultImageToVideoModel || 'none'}
        >
          <SelectTrigger
            id="org-default-image-to-video-model"
            className="w-full"
          >
            <SelectValue placeholder="Select an image-to-video model" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Use system default</SelectItem>
            {videoModels.map((model) => (
              <SelectItem key={model.id} value={model.key}>
                {model.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        htmlFor="org-default-music-model"
        label="Default Music Model"
      >
        <Select
          onValueChange={(value) =>
            onDefaultMusicModelChange(value === 'none' ? '' : value)
          }
          value={defaultMusicModel || 'none'}
        >
          <SelectTrigger id="org-default-music-model" className="w-full">
            <SelectValue placeholder="Select a music model" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Use system default</SelectItem>
            {musicModels.map((model) => (
              <SelectItem key={model.id} value={model.key}>
                {model.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
    </SettingsSection>
  );
}
