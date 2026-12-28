import { APP_ICON_ALTERNATES, APP_ICON_ASSETS } from '@/lib/appIcons';
import type { AppIconId } from '@/types';

interface AppIconPickerProps {
  value: AppIconId;
  onChange: (next: AppIconId) => void;
}

const BACKDROP_STYLE: React.CSSProperties = {
  background:
    'radial-gradient(circle at 22% 18%, rgba(92, 146, 232, 0.55), transparent 58%), radial-gradient(circle at 82% 85%, rgba(124, 92, 232, 0.45), transparent 55%), linear-gradient(135deg, #163063 0%, #0d1d3d 52%, #193b75 100%)',
};

export function AppIconPicker({ value, onChange }: AppIconPickerProps) {
  const isDynamic = value === 'dynamic';

  return (
    <div
      className="p-3.5 rounded-2xl border bg-[var(--bg-canvas)] space-y-2.5"
      style={{ borderColor: 'var(--border-subtle)' }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-[var(--text-secondary)]">
          Icône de l’application (Dock & interface)
        </span>
        <span className="text-[11px] text-[var(--text-muted)]">Aperçu en direct</span>
      </div>

      <div
        role="radiogroup"
        aria-label="Icône de l'application Nooki"
        className="flex items-start gap-3 overflow-x-auto pb-1 scroller"
      >
        {/* Dynamic Section */}
        <div className="flex flex-col gap-1.5 shrink-0">
          <span className="text-[11px] font-medium text-[var(--text-muted)] pl-0.5">Dynamic</span>
          <button
            type="button"
            role="radio"
            aria-checked={isDynamic}
            title="S'adapte automatiquement entre Clair et Sombre selon le thème"
            onClick={() => onChange('dynamic')}
            className="group flex flex-col items-center gap-1.5 cursor-pointer focus:outline-none"
          >
            <div
              className={`relative h-[68px] px-2.5 rounded-2xl flex items-center gap-1.5 transition-all ${
                isDynamic
                  ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg-canvas)] shadow-md'
                  : 'ring-1 ring-white/10 opacity-90 group-hover:opacity-100'
              }`}
              style={BACKDROP_STYLE}
            >
              <img
                src={APP_ICON_ASSETS.bright}
                alt="Nooki Clair"
                className="w-11 h-11 rounded-[11px] object-cover shadow-md ring-1 ring-black/10"
              />
              <img
                src={APP_ICON_ASSETS.defaultDark}
                alt="Nooki Sombre"
                className="w-11 h-11 rounded-[11px] object-cover shadow-md ring-1 ring-white/15"
              />
              <img
                src={APP_ICON_ASSETS.glass}
                alt="Nooki Verre"
                className="w-11 h-11 rounded-[11px] object-cover shadow-md ring-1 ring-white/20 opacity-90"
              />
            </div>
            <span
              className={`text-[11px] transition-colors ${
                isDynamic
                  ? 'font-semibold text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]'
              }`}
            >
              Nooki – Auto
            </span>
          </button>
        </div>

        {/* Subtle Vertical Divider */}
        <div
          className="w-px h-14 self-center mt-2 shrink-0"
          style={{ backgroundColor: 'var(--border-subtle)' }}
          aria-hidden="true"
        />

        {/* Alternates Section */}
        <div className="flex flex-col gap-1.5 shrink-0">
          <span className="text-[11px] font-medium text-[var(--text-muted)] pl-0.5">
            Alternates
          </span>
          <div className="flex items-start gap-2">
            {APP_ICON_ALTERNATES.map((item) => {
              const selected = value === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  title={item.description}
                  onClick={() => onChange(item.id)}
                  className="group flex flex-col items-center gap-1.5 cursor-pointer focus:outline-none"
                >
                  <div
                    className={`w-[78px] h-[68px] rounded-2xl flex items-center justify-center transition-all ${
                      selected
                        ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg-canvas)] shadow-md'
                        : 'ring-1 ring-white/10 opacity-90 group-hover:opacity-100'
                    }`}
                    style={BACKDROP_STYLE}
                  >
                    <img
                      src={item.src}
                      alt={item.label}
                      className="w-12 h-12 rounded-[12px] object-cover shadow-md ring-1 ring-white/15 transition-transform group-hover:scale-[1.03]"
                    />
                  </div>
                  <span
                    className={`text-[11px] transition-colors ${
                      selected
                        ? 'font-semibold text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] group-hover:text-[var(--text-secondary)]'
                    }`}
                  >
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
