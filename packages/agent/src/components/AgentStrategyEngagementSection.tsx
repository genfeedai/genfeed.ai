import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Switch } from '@ui/primitives/switch';
import { Text } from '@ui/typography/text';
import { type ReactElement, useId } from 'react';

const TONE_OPTIONS = [
  'friendly',
  'professional',
  'witty',
  'supportive',
  'informative',
];

type Props = {
  isEngagementOpen: boolean;
  setIsEngagementOpen: (value: boolean) => void;
  isEngagementEnabled: boolean;
  setIsEngagementEnabled: (value: boolean) => void;
  keywordInput: string;
  setKeywordInput: (value: string) => void;
  handleAddKeyword: () => void;
  handleRemoveKeyword: (keyword: string) => void;
  engagementKeywords: string[];
  engagementTone: string;
  setEngagementTone: (value: string) => void;
  maxEngagementsPerDay: number;
  setMaxEngagementsPerDay: (value: number) => void;
};

export function AgentStrategyEngagementSection({
  isEngagementOpen,
  setIsEngagementOpen,
  isEngagementEnabled,
  setIsEngagementEnabled,
  keywordInput,
  setKeywordInput,
  handleAddKeyword,
  handleRemoveKeyword,
  engagementKeywords,
  engagementTone,
  setEngagementTone,
  maxEngagementsPerDay,
  setMaxEngagementsPerDay,
}: Props): ReactElement {
  const engagementToggleLabelId = useId();

  return (
    <section className="border border-border">
      <Button
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
        onClick={() => setIsEngagementOpen(!isEngagementOpen)}
        className="flex w-full items-center justify-between p-4"
      >
        <Text as="h3" variant="eyebrow" size="xs">
          Engagement
        </Text>
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`text-muted-foreground transition-transform ${
            isEngagementOpen ? 'rotate-180' : ''
          }`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </Button>

      {isEngagementOpen && (
        <div className="space-y-4 border-t border-border px-4 pb-4 pt-3">
          <div className="flex items-center justify-between">
            <span
              id={engagementToggleLabelId}
              className="text-xs font-medium text-foreground"
            >
              Enable Engagement
            </span>
            <Switch
              aria-labelledby={engagementToggleLabelId}
              isChecked={isEngagementEnabled}
              onCheckedChange={setIsEngagementEnabled}
            />
          </div>

          {isEngagementEnabled && (
            <>
              <div className="space-y-1">
                <Label
                  htmlFor="strategy-keyword-input"
                  className="text-xs text-foreground"
                >
                  Keywords
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="strategy-keyword-input"
                    type="text"
                    value={keywordInput}
                    onChange={(e) => setKeywordInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddKeyword();
                      }
                    }}
                    placeholder="Add a keyword..."
                    className="flex-1"
                  />
                  <Button
                    variant={ButtonVariant.DEFAULT}
                    size={ButtonSize.SM}
                    onClick={handleAddKeyword}
                  >
                    Add
                  </Button>
                </div>
                {engagementKeywords.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {engagementKeywords.map((keyword) => (
                      <Badge
                        casing="normal"
                        key={keyword}
                        onRemove={() => handleRemoveKeyword(keyword)}
                        removeLabel={`Remove ${keyword}`}
                        shape="pill"
                        size="lg"
                        variant="secondary"
                      >
                        {keyword}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label
                    htmlFor="strategy-tone"
                    className="text-xs text-foreground"
                  >
                    Tone
                  </Label>
                  <Select
                    value={engagementTone}
                    onValueChange={setEngagementTone}
                  >
                    <SelectTrigger id="strategy-tone">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {TONE_OPTIONS.map((tone) => (
                        <SelectItem key={tone} value={tone}>
                          {tone.charAt(0).toUpperCase() + tone.slice(1)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label
                    htmlFor="strategy-max-per-day"
                    className="text-xs text-foreground"
                  >
                    Max / Day
                  </Label>
                  <Input
                    id="strategy-max-per-day"
                    type="number"
                    value={maxEngagementsPerDay}
                    onChange={(e) =>
                      setMaxEngagementsPerDay(Number(e.target.value))
                    }
                    min={0}
                    max={100}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
