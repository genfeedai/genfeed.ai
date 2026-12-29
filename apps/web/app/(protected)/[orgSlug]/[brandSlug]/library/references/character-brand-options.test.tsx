// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { toBrandOptions } from './character-brand-options';

describe('toBrandOptions', () => {
  it('keeps the name as written and draws initials when there is no logo', () => {
    const [option] = toBrandOptions([
      { id: 'org-1', label: 'vincent OnChain', logoUrl: null },
    ]);

    expect(option).toMatchObject({
      isLiteral: true,
      label: 'vincent OnChain',
      value: 'org-1',
    });
    render(<div>{option?.icon}</div>);
    expect(screen.getByText('VO')).toBeInTheDocument();
  });
});
