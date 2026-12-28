import { useState } from 'react';
import { Check, Dices } from 'lucide-react';
import {
  THEME_PRESETS,
  getThemePresetDescription,
  getThemePresetLabel,
  type ThemePresetGroup,
  type ThemePresetMeta,
} from '@/lib/themes';
import type { Locale, ThemePresetId } from '@/types';

type FilterValue = 'all' | ThemePresetGroup;

interface ThemePickerProps {
  value: ThemePresetId;
  isDark: boolean;
  locale: Locale;
  ariaLabel?: string;
  allGroupLabel?: string;
  classicGroupLabel?: string;
  devGroupLabel?: string;
  funGroupLabel?: string;
  surpriseLabel?: string;
  onChange: (next: ThemePresetId) => void;
}

export function ThemePicker({
  value,
  isDark,
  locale,
  ariaLabel = 'Palette de couleurs',
  allGroupLabel,
  classicGroupLabel,
  devGroupLabel,
  funGroupLabel,
  surpriseLabel,
  onChange,
}: ThemePickerProps) {
  const [filter, setFilter] = useState<FilterValue>('all');

  const classicPresets = THEME_PRESETS.filter((p) => p.group === 'classic');
  const devPresets = THEME_PRESETS.filter((p) => p.group === 'dev');
  const funPresets = THEME_PRESETS.filter((p) => p.group === 'fun');

  const resolvedAllLabel = allGroupLabel ?? (locale === 'en' ? 'All' : 'Tous');
  const resolvedClassicLabel =
    classicGroupLabel ?? (locale === 'en' ? 'Classic & Cozy' : 'Classiques & Cosy');
  const resolvedDevLabel = devGroupLabel ?? (locale === 'en' ? 'Iconic & Dev' : 'Cultes & Dev');
  const resolvedFunLabel = funGroupLabel ?? 'Fun & Pop';
  const resolvedSurpriseLabel = surpriseLabel ?? (locale === 'en' ? 'Surprise me' : 'Surprends-moi');

  const handleSurpriseMe = () => {
    const candidates = THEME_PRESETS.filter((p) => p.id !== value);
    if (candidates.length === 0) return;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    onChange(pick.id);
  };

  const renderCard = (preset: ThemePresetMeta) => {
    const selected = value === preset.id;
    const swatch = isDark ? preset.dark : preset.light;
    const label = getThemePresetLabel(preset, locale);
    const description = getThemePresetDescription(preset, locale);

    return (
      <button
        key={preset.id}
        type="button"
        role="radio"
        aria-checked={selected}
        title={description}
        onClick={() => onChange(preset.id)}
        className={`group text-left rounded-2xl border p-2 flex flex-col gap-2 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
          selected
            ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg-canvas)] shadow-sm'
            : 'hover:border-[var(--border-strong)] opacity-95 hover:opacity-100'
        }`}
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: selected ? 'var(--accent)' : 'var(--border-subtle)',
        }}
      >
        {/* Mini UI preview rendered in the active light/dark mode */}
        <div
          className="relative h-14 w-full rounded-xl border overflow-hidden flex"
          style={{
            backgroundColor: swatch.canvas,
            borderColor: swatch.border,
          }}
          aria-hidden="true"
        >
          {/* Mini Rail */}
          <div
            className="w-5 h-full flex flex-col items-center justify-between py-1.5 shrink-0 border-r"
            style={{
              backgroundColor: swatch.rail,
              borderColor: swatch.border,
            }}
          >
            <span
              className="w-2.5 h-2.5 rounded-[5px]"
              style={{ background: swatch.gradient }}
            />
            <div className="flex flex-col gap-1">
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: swatch.accent }}
              />
              <span
                className="w-2 h-2 rounded-full opacity-45"
                style={{ backgroundColor: swatch.textMuted }}
              />
            </div>
          </div>

          {/* Mini Surface Card */}
          <div className="flex-1 p-1.5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-1">
              <span
                className="h-1.5 w-10 rounded-full"
                style={{ backgroundColor: swatch.textPrimary, opacity: 0.85 }}
              />
              <span
                className="h-2.5 w-6 rounded-full"
                style={{ backgroundColor: swatch.accentStrong }}
              />
            </div>

            <div
              className="flex-1 mt-1 rounded-lg border p-1.5 flex flex-col gap-1 justify-center"
              style={{
                backgroundColor: swatch.surface,
                borderColor: swatch.border,
              }}
            >
              <span
                className="h-1 w-3/4 rounded-full"
                style={{ backgroundColor: swatch.textMuted, opacity: 0.55 }}
              />
              <span
                className="h-1 w-1/2 rounded-full"
                style={{ backgroundColor: swatch.accent, opacity: 0.7 }}
              />
            </div>
          </div>

          {/* Accent Gradient Strip */}
          <span
            className="absolute inset-x-0 bottom-0 h-[3px]"
            style={{ background: swatch.gradient }}
          />

          {selected && (
            <span
              className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full flex items-center justify-center text-white shadow-xs"
              style={{ backgroundColor: swatch.accentStrong }}
            >
              <Check className="w-2.5 h-2.5 stroke-[3]" aria-hidden="true" />
            </span>
          )}
        </div>

        <div className="px-0.5 min-w-0">
          <div className="flex items-center justify-between gap-1.5">
            <span
              className={`text-xs truncate inline-flex items-center gap-1 ${
                selected
                  ? 'font-semibold text-[var(--text-primary)]'
                  : 'font-medium text-[var(--text-primary)]'
              }`}
            >
              {preset.emoji && (
                <span className="leading-none shrink-0" aria-hidden="true">
                  {preset.emoji}
                </span>
              )}
              <span className="truncate">{label}</span>
            </span>
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/10"
              style={{ backgroundColor: swatch.accent }}
              aria-hidden="true"
            />
          </div>
          <p className="text-[10.5px] text-[var(--text-muted)] truncate mt-0.5">
            {description}
          </p>
        </div>
      </button>
    );
  };

  const groups: Array<{ id: ThemePresetGroup; label: string; items: ThemePresetMeta[] }> = [
    { id: 'classic', label: resolvedClassicLabel, items: classicPresets },
    { id: 'dev', label: resolvedDevLabel, items: devPresets },
    { id: 'fun', label: resolvedFunLabel, items: funPresets },
  ];

  const filterButtons: Array<{ id: FilterValue; label: string; count: number }> = [
    { id: 'all', label: resolvedAllLabel, count: THEME_PRESETS.length },
    { id: 'classic', label: resolvedClassicLabel, count: classicPresets.length },
    { id: 'dev', label: resolvedDevLabel, count: devPresets.length },
    { id: 'fun', label: resolvedFunLabel, count: funPresets.length },
  ];

  const visibleGroups = filter === 'all' ? groups : groups.filter((g) => g.id === filter);

  return (
    <div className="space-y-3.5">
      {/* Filter Pills + Surprise Me */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtres">
          {filterButtons.map((btn) => {
            const active = filter === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(btn.id)}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                }`}
                style={{
                  borderColor: active ? 'var(--accent)' : 'var(--border-subtle)',
                }}
              >
                {btn.label} ({btn.count})
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleSurpriseMe}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] transition-colors cursor-pointer shrink-0"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <Dices className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span>{resolvedSurpriseLabel}</span>
        </button>
      </div>

      {/* Theme Radio Cards */}
      <div role="radiogroup" aria-label={ariaLabel} className="space-y-4">
        {visibleGroups.map((group) =>
          filter === 'all' ? (
            <div key={group.id} className="space-y-2">
              <div className="text-[11px] font-medium text-[var(--text-muted)] px-0.5">
                {group.label}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {group.items.map(renderCard)}
              </div>
            </div>
          ) : (
            <div key={group.id} className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {group.items.map(renderCard)}
            </div>
          )
        )}
      </div>
    </div>
  );
}
