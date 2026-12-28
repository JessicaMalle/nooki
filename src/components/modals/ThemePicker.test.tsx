// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThemePicker } from '@/components/modals/ThemePicker';
import { THEME_PRESETS } from '@/lib/themes';

afterEach(() => {
  cleanup();
});

describe('ThemePicker', () => {
  it('renders all 24 curated themes across 3 categories, supports filtering and Surprise Me', () => {
    const onChange = vi.fn();
    render(<ThemePicker value="nooki" isDark={true} locale="fr" onChange={onChange} />);

    expect(screen.getByRole('radiogroup')).toBeTruthy();
    expect(screen.getByText('Classiques & Cosy')).toBeTruthy();
    expect(screen.getByText('Cultes & Dev')).toBeTruthy();
    expect(screen.getByText('Fun & Pop')).toBeTruthy();

    const allRadios = screen.getAllByRole('radio');
    expect(allRadios).toHaveLength(THEME_PRESETS.length);
    expect(THEME_PRESETS).toHaveLength(24);
    expect(allRadios[0].getAttribute('aria-checked')).toBe('true');

    // Filter to Iconic & Dev (7 themes)
    fireEvent.click(screen.getByRole('button', { name: /Cultes & Dev \(7\)/i }));
    const devRadios = screen.getAllByRole('radio');
    expect(devRadios).toHaveLength(7);

    fireEvent.click(screen.getByRole('radio', { name: /Catppuccin/i }));
    expect(onChange).toHaveBeenCalledWith('catppuccin');

    // Surprise Me picks a valid theme different from current value ("nooki")
    onChange.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Surprends-moi/i }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const picked = onChange.mock.calls[0][0] as string;
    expect(picked).not.toBe('nooki');
    expect(THEME_PRESETS.some((p) => p.id === picked)).toBe(true);
  });
});
