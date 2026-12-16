import DateTimePicker from '@genfeedai/ui/primitives/date-time-picker';
import { OptionSelect } from '@genfeedai/ui/primitives/option-select';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@genfeedai/ui/primitives/select';
import { Clock } from 'lucide-react';
import { NextIntlClientProvider } from 'next-intl';
import { expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import messages from '../../../../apps/web/messages/en/ui.json';
import '../../tests/fixtures/select-trigger.browser.css';

const LONG_LABEL = 'A label far too long for the width this control is given';

/** Where the text is painted, whichever element holds it. */
function getTextRect(trigger: Element): DOMRect {
  const walker = document.createTreeWalker(trigger, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  const text = walker.nextNode();
  if (!text) {
    throw new Error('The trigger shows no text.');
  }
  range.selectNodeContents(text);
  return range.getBoundingClientRect();
}

function expectIconBesideText(trigger: Element) {
  const icon = trigger.querySelector('svg');
  if (!icon) {
    throw new Error('The trigger shows no icon.');
  }
  const box = trigger.getBoundingClientRect();
  const iconRect = icon.getBoundingClientRect();
  const textRect = getTextRect(trigger);
  const middle = (rect: DOMRect) => rect.top + rect.height / 2;

  expect(iconRect.right).toBeLessThanOrEqual(textRect.left);
  expect(Math.abs(middle(iconRect) - middle(textRect))).toBeLessThanOrEqual(2);
  expect(iconRect.top).toBeGreaterThanOrEqual(box.top);
  expect(iconRect.bottom).toBeLessThanOrEqual(box.bottom);
}

it('shows the date and time icons beside their text', async () => {
  await render(
    <NextIntlClientProvider locale="en" messages={{ ui: messages }}>
      <div className="w-96 p-4">
        <DateTimePicker
          onChange={() => {}}
          timezone="UTC"
          value="2026-11-05T15:00:00.000Z"
        />
      </div>
    </NextIntlClientProvider>,
  );

  await page.screenshot({
    path: '../../dist/vitest/screenshots/select-trigger-date-time.png',
  });
  expectIconBesideText(page.getByRole('button', { name: 'Date' }).element());
  expectIconBesideText(page.getByRole('combobox', { name: 'Time' }).element());
});

it('shows the icon of a chosen option beside its label', async () => {
  await render(
    <OptionSelect
      ariaLabel="Voice"
      onValueChange={() => {}}
      options={[
        { icon: <Clock className="size-4" />, label: 'Calm', value: 'calm' },
      ]}
      value="calm"
    />,
  );

  expectIconBesideText(page.getByRole('combobox', { name: 'Voice' }).element());
});

it('cuts a long value to one line with an ellipsis before the chevron', async () => {
  await render(
    <div className="w-48">
      <Select value="long">
        <SelectTrigger aria-label="Length">
          <SelectValue>{LONG_LABEL}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="long">{LONG_LABEL}</SelectItem>
        </SelectContent>
      </Select>
    </div>,
  );

  const trigger = page.getByRole('combobox', { name: 'Length' }).element();
  const value = page.getByText(LONG_LABEL).element();
  const chevron = trigger.querySelector('svg');
  const valueRect = value.getBoundingClientRect();

  expect(trigger.getBoundingClientRect().width).toBe(192);
  expect(valueRect.right).toBeLessThanOrEqual(
    chevron?.getBoundingClientRect().left ?? 0,
  );
  expect(value.scrollWidth).toBeGreaterThan(value.clientWidth);
  expect(getComputedStyle(value).textOverflow).toBe('ellipsis');
});
