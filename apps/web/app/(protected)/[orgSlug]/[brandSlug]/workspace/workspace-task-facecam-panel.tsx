import { CardPadding, CardVariant } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import { Checkbox } from '@ui/primitives/checkbox';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import type { WorkspaceTaskFacecamPanelProps } from '@/features/workspace/props/workspace-task-facecam-panel.props';

export function WorkspaceTaskFacecamPanel({
  avatars,
  avatarId,
  error,
  isLoading,
  isSaveAsDefault,
  onAvatarChange,
  onSaveAsDefaultChange,
  onVoiceChange,
  voiceId,
  voices,
}: WorkspaceTaskFacecamPanelProps) {
  return (
    <Card variant={CardVariant.DEFAULT} padding={CardPadding.SM}>
      <div className="flex items-center justify-between">
        <p className="text-2xs font-semibold uppercase tracking-label text-foreground/60">
          Facecam settings
        </p>
        {isLoading ? (
          <span className="text-2xs text-muted-foreground">
            Loading avatars & voices…
          </span>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label
            htmlFor="facecam-avatar"
            className="text-2xs text-foreground/60 font-normal"
          >
            Avatar
          </Label>
          <Select
            value={avatarId}
            onValueChange={onAvatarChange}
            disabled={isLoading || avatars.length === 0}
          >
            <SelectTrigger id="facecam-avatar">
              <SelectValue placeholder="Pick an avatar" />
            </SelectTrigger>
            <SelectContent>
              {avatars.map((avatar) => (
                <SelectItem
                  key={avatar.id}
                  value={avatar.id}
                  disabled={avatar.disabled}
                >
                  {avatar.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1.5">
          <Label
            htmlFor="facecam-voice"
            className="text-2xs text-foreground/60 font-normal"
          >
            Voice
          </Label>
          <Select
            value={voiceId}
            onValueChange={(value) => {
              const match = voices.find((v) => v.id === value);
              onVoiceChange(value, match?.provider ?? 'heygen');
            }}
            disabled={isLoading || voices.length === 0}
          >
            <SelectTrigger id="facecam-voice">
              <SelectValue placeholder="Pick a voice" />
            </SelectTrigger>
            <SelectContent>
              {voices.map((voice) => (
                <SelectItem key={voice.id} value={voice.id}>
                  {voice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <Checkbox
        isChecked={isSaveAsDefault}
        label="Save as brand default"
        className="text-xs text-foreground/60"
        onCheckedChange={(checked) => onSaveAsDefaultChange(checked === true)}
      />

      {error ? (
        <InlineMessage size="xs" tone="error">
          {error}
        </InlineMessage>
      ) : null}
    </Card>
  );
}
