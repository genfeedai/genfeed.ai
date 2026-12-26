import { getActionDefinition } from '@genfeedai/actions';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ActionSchemaFields } from './ActionSchemaFields';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const schema = {
  type: 'object',
  properties: {
    name: { type: 'string', title: 'Name' },
    count: { type: 'integer', title: 'Count' },
    enabled: { type: 'boolean', title: 'Enabled' },
    prompt: { type: 'string', title: 'Prompt' },
    mode: { type: 'string', title: 'Mode', enum: ['draft', 'live'] },
    settings: { type: 'object', title: 'Settings' },
  },
};

describe('ActionSchemaFields with shared controls', () => {
  it.each([
    [{}, '', 'aspectRatio'],
    [{ aspectRatio: '16:9' }, '16:9', 'aspectRatio'],
    [{ aspect_ratio: '9:16' }, '9:16', 'aspect_ratio'],
    [{ aspectRatio: '16:9', aspect_ratio: '1:1' }, '1:1', 'aspect_ratio'],
  ] as const)(
    'shows and edits just the effective aspect ratio for %j',
    (values, expected, field) => {
      const onChange = vi.fn();
      const action = getActionDefinition('videoGen');
      if (!action) throw new Error('Missing video action');
      render(
        <ActionSchemaFields
          schema={action.inputSchema}
          values={values}
          onChange={onChange}
        />,
      );
      const input = screen.getByLabelText('Aspect Ratio');
      expect(input).toHaveValue(expected);
      fireEvent.change(input, { target: { value: '4:3' } });
      expect(onChange.mock.calls).toEqual([[field, '4:3']]);
    },
  );

  it('keeps a single spelling when that is all the schema exposes', () => {
    render(
      <ActionSchemaFields
        schema={{
          type: 'object',
          properties: { aspect_ratio: { type: 'string' } },
        }}
        values={{ aspect_ratio: '9:16' }}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Aspect Ratio')).toHaveValue('9:16');
  });

  it('preserves text, numeric, checkbox and textarea changes', () => {
    const onChange = vi.fn();
    render(
      <ActionSchemaFields
        schema={schema}
        values={{ name: 'Draft', count: 2, enabled: false, prompt: 'Hello' }}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Published' },
    });
    fireEvent.change(screen.getByLabelText('Count'), {
      target: { value: '3' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Enabled' }));
    fireEvent.change(screen.getByLabelText('Prompt'), {
      target: { value: 'New prompt' },
    });
    expect(onChange.mock.calls).toEqual([
      ['name', 'Published'],
      ['count', 3],
      ['enabled', true],
      ['prompt', 'New prompt'],
    ]);
  });

  it('keeps all controls disabled while an action is locked', () => {
    render(
      <ActionSchemaFields
        disabled
        schema={schema}
        values={{}}
        onChange={vi.fn()}
      />,
    );
    for (const name of ['Name', 'Count', 'Enabled', 'Prompt', 'Settings']) {
      expect(screen.getByLabelText(name)).toBeDisabled();
    }
    expect(screen.getByRole('combobox', { name: 'Mode' })).toBeDisabled();
  });

  it('keeps JSON drafts until blur and rejects malformed JSON', () => {
    const onChange = vi.fn();
    render(
      <ActionSchemaFields
        schema={schema}
        values={{ settings: { retries: 1 } }}
        onChange={onChange}
      />,
    );
    const settings = screen.getByLabelText('Settings');
    fireEvent.change(settings, { target: { value: '{"retries":2}' } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(settings);
    expect(onChange).toHaveBeenCalledWith('settings', { retries: 2 });
    onChange.mockClear();
    fireEvent.change(settings, { target: { value: '{' } });
    fireEvent.blur(settings);
    expect(onChange).not.toHaveBeenCalled();
    expect(settings).toHaveAttribute('aria-invalid', 'true');
  });

  it('hides scoped identity fields from the generic schema form', () => {
    render(
      <ActionSchemaFields
        hiddenFields={new Set(['brandId'])}
        schema={{
          type: 'object',
          properties: {
            brandId: { type: 'string', title: 'Brand Id' },
            prompt: { type: 'string', title: 'Prompt' },
          },
        }}
        values={{}}
        onChange={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText('Brand Id')).toBeNull();
    expect(screen.getByLabelText('Prompt')).toBeTruthy();
  });

  it('opens the shared select by keyboard and commits the selected value', () => {
    const onChange = vi.fn();
    render(
      <ActionSchemaFields
        schema={schema}
        values={{ mode: 'draft' }}
        onChange={onChange}
      />,
    );
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Mode' }), {
      key: 'ArrowDown',
    });
    fireEvent.click(screen.getByRole('option', { name: 'live' }));
    expect(onChange).toHaveBeenCalledWith('mode', 'live');
  });
  it('renders host controls beside the matching field label only', () => {
    render(
      <ActionSchemaFields
        fieldActions={{ prompt: <button type="button">Pick prompt</button> }}
        schema={schema}
        values={{}}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getAllByRole('button', { name: 'Pick prompt' })).toHaveLength(
      1,
    );
    expect(
      screen.getByLabelText('Prompt').parentElement?.querySelector('button'),
    ).toBeTruthy();
  });
});
