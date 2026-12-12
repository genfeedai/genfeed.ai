import { Input } from '@ui/primitives/input';
import { Label } from '@ui/primitives/label';
import { Text } from '@ui/typography/text';
import type { ReactElement } from 'react';

type Props = {
  dailyCreditBudget: number;
  setDailyCreditBudget: (value: number) => void;
  weeklyCreditBudget: number;
  setWeeklyCreditBudget: (value: number) => void;
};

export function AgentStrategyBudgetSection({
  dailyCreditBudget,
  setDailyCreditBudget,
  weeklyCreditBudget,
  setWeeklyCreditBudget,
}: Props): ReactElement {
  return (
    <section className="space-y-4 border border-border p-4">
      <Text as="h3" variant="eyebrow" size="xs">
        Budget
      </Text>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label
            htmlFor="strategy-daily-budget"
            className="text-xs text-foreground"
          >
            Daily Credit Budget
          </Label>
          <Input
            id="strategy-daily-budget"
            type="number"
            value={dailyCreditBudget}
            onChange={(e) => setDailyCreditBudget(Number(e.target.value))}
            min={0}
          />
        </div>

        <div className="space-y-1">
          <Label
            htmlFor="strategy-weekly-budget"
            className="text-xs text-foreground"
          >
            Weekly Credit Budget
          </Label>
          <Input
            id="strategy-weekly-budget"
            type="number"
            value={weeklyCreditBudget}
            onChange={(e) => setWeeklyCreditBudget(Number(e.target.value))}
            min={0}
          />
        </div>
      </div>
    </section>
  );
}
