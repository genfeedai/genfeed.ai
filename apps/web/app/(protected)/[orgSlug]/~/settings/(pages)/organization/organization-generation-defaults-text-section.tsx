import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import type { TextSectionProps } from '@/features/settings/props/organization-generation-defaults-text-section.props';

export default function OrganizationGenerationDefaultsTextSection({
  enabledModelIds,
  defaultModel,
  defaultModelReview,
  defaultModelUpdate,
  onDefaultModelChange,
  onDefaultModelReviewChange,
  onDefaultModelUpdateChange,
}: TextSectionProps) {
  return (
    <SettingsSection
      variant="subsection"
      description="Controls the baseline models used for content writing, review, and revision workflows. Brand-level content model overrides can replace the generation step for a specific brand."
      title="Text Content"
    >
      <SettingsRow
        htmlFor="org-default-content-model"
        label="Content Generation Model"
      >
        <Select
          onValueChange={(value) =>
            onDefaultModelChange(value === 'none' ? '' : value)
          }
          value={defaultModel || 'none'}
        >
          <SelectTrigger id="org-default-content-model" className="w-full">
            <SelectValue placeholder="Select a text model" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Use system default</SelectItem>
            {enabledModelIds.map((model) => (
              <SelectItem key={model} value={model}>
                {model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        htmlFor="org-default-content-review-model"
        label="Content Review Model"
      >
        <Select
          onValueChange={(value) =>
            onDefaultModelReviewChange(value === 'none' ? '' : value)
          }
          value={defaultModelReview || 'none'}
        >
          <SelectTrigger
            id="org-default-content-review-model"
            className="w-full"
          >
            <SelectValue placeholder="Select a review model" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Use system default</SelectItem>
            {enabledModelIds.map((model) => (
              <SelectItem key={model} value={model}>
                {model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <SettingsRow
        htmlFor="org-default-content-revision-model"
        label="Content Revision Model"
      >
        <Select
          onValueChange={(value) =>
            onDefaultModelUpdateChange(value === 'none' ? '' : value)
          }
          value={defaultModelUpdate || 'none'}
        >
          <SelectTrigger
            id="org-default-content-revision-model"
            className="w-full"
          >
            <SelectValue placeholder="Select a revision model" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">Use system default</SelectItem>
            {enabledModelIds.map((model) => (
              <SelectItem key={model} value={model}>
                {model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

      <p className="text-xs text-muted-foreground">
        Auto keeps the system-selected defaults for each text stage. Use these
        only when you want a workspace-wide override for content writing flows.
      </p>
    </SettingsSection>
  );
}
