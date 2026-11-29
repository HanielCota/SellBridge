import { CheckIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useTheme, type Theme } from "@/components/theme/theme-provider";

interface ThemeOption {
  value: Theme;
  label: string;
}

const THEME_OPTIONS: readonly ThemeOption[] = [
  { value: "light", label: "Claro" },
  { value: "dark", label: "Escuro" },
];

/** A small drawing of the app in that theme: the gray frame, the menu panel and the page card. */
function ThemePreview({ value }: { value: Theme }) {
  return (
    <span className="theme-preview" data-preview={value} aria-hidden="true">
      <span className="theme-preview-rail" />
      <span className="theme-preview-panel">
        <span className="theme-preview-line theme-preview-line-active" />
        <span className="theme-preview-line" />
        <span className="theme-preview-line" />
      </span>
      <span className="theme-preview-page">
        <span className="theme-preview-title" />
        <span className="theme-preview-card" />
      </span>
    </span>
  );
}

/** Light or dark, as a two-option segment with a small preview; applies at once and is kept. */
export function ThemeChoice() {
  const { theme, setTheme } = useTheme();
  return (
    <fieldset className="theme-choice">
      <legend className="sr-only">Tema</legend>
      {THEME_OPTIONS.map((option) => {
        const checked = theme === option.value;
        return (
          <label key={option.value} className="theme-option">
            <input
              type="radio"
              name="theme"
              value={option.value}
              checked={checked}
              onChange={() => setTheme(option.value)}
              className="sr-only"
            />
            <ThemePreview value={option.value} />
            <span className="theme-option-label">
              {option.label}
              {checked ? (
                <Icon icon={CheckIcon} aria-hidden="true" className="theme-option-check" />
              ) : null}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
