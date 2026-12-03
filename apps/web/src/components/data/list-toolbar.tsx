import { FilterIcon, SortVerticalIcon } from "@/components/icons/solar";
import { useId, useRef, useState, type ReactNode, type Ref } from "react";
import { Icon } from "@/components/icons/icon";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { OptionCombobox } from "./option-combobox";
import { cn } from "@/lib/utils";

/**
 * The bar above a list: the search on the left, taking the room; a few compact buttons on the
 * right (Filtros, Ordenar, Baixar…) and, last, the page's own action ("Novo chamado", "Registrar
 * venda manual"). Every other control lives inside those buttons' panels, so the screen shows one
 * row instead of a wall of selects and chips, and no action floats on its own by the title.
 */
export function ListToolbar({
  search,
  children,
  action,
  className,
}: {
  search?: ReactNode;
  children?: ReactNode;
  /** The page's main action, after the list's controls. */
  action?: ReactNode;
  className?: string;
}) {
  const hasControls = children !== undefined || action !== undefined;
  return (
    <div className={cn("flex flex-wrap items-center gap-2", className)}>
      {search === undefined ? null : <div className="min-w-0 flex-1 basis-64">{search}</div>}
      {hasControls ? (
        <div className="ms-auto flex min-w-0 flex-wrap items-center gap-2">
          {children}
          {action}
        </div>
      ) : null}
    </div>
  );
}

/** The toolbar's buttons match the search box: same 44px height and the same corners. */
export const TOOLBAR_BUTTON_CLASSES = "h-11 rounded-xl px-4";

export interface ToolbarOption {
  value: string;
  label: string;
}

/** One single-choice group of the filter panel ("Status": Todas, Abertas, Encerradas). */
export interface FilterGroupSpec {
  key: string;
  label: string;
  options: readonly ToolbarOption[];
  value: string;
  /** What "Limpar" goes back to; also what does not count as an active filter. */
  defaultValue: string;
  /** Shown in place of the choices while another filter must come first ("Escolha um estado primeiro"). */
  lockedHint?: string;
  /** Always a dropdown, even with few choices, to match a related field shown as one. */
  asDropdown?: boolean;
}

/** An on/off filter of the panel ("Só com estoque"). */
export interface FilterToggleSpec {
  key: string;
  label: string;
  checked: boolean;
  /** What "Limpar" goes back to and what does not count as active; off unless set. */
  defaultChecked?: boolean;
}

export interface FilterSelection {
  groups: Readonly<Record<string, string>>;
  toggles: Readonly<Record<string, boolean>>;
}

/** Up to this many options show as buttons; longer lists (suppliers, categories) as a select. */
const MAX_OPTION_BUTTONS = 5;

function selectionOf(groups: readonly FilterGroupSpec[], toggles: readonly FilterToggleSpec[]) {
  return {
    groups: Object.fromEntries(groups.map((group) => [group.key, group.value])),
    toggles: Object.fromEntries(toggles.map((toggle) => [toggle.key, toggle.checked])),
  };
}

function defaultsOf(groups: readonly FilterGroupSpec[], toggles: readonly FilterToggleSpec[]) {
  return {
    groups: Object.fromEntries(groups.map((group) => [group.key, group.defaultValue])),
    toggles: Object.fromEntries(
      toggles.map((toggle) => [toggle.key, toggle.defaultChecked === true]),
    ),
  };
}

/** How many filters differ from their default: the number on the "Filtros" button. */
export function activeFilterCount(
  groups: readonly FilterGroupSpec[],
  toggles: readonly FilterToggleSpec[] = [],
): number {
  const changedGroups = groups.filter((group) => group.value !== group.defaultValue).length;
  const changedToggles = toggles.filter(
    (toggle) => toggle.checked !== (toggle.defaultChecked === true),
  ).length;
  return changedGroups + changedToggles;
}

function OptionButtons({
  group,
  value,
  onChange,
}: {
  group: FilterGroupSpec;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {group.options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className="filter-option"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function FilterGroupField({
  group,
  value,
  onChange,
}: {
  group: FilterGroupSpec;
  value: string;
  onChange: (value: string) => void;
}) {
  const asButtons = group.asDropdown !== true && group.options.length <= MAX_OPTION_BUTTONS;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium text-muted-foreground">{group.label}</legend>
      {asButtons ? (
        <OptionButtons group={group} value={value} onChange={onChange} />
      ) : (
        <OptionCombobox
          label={group.label}
          options={group.options}
          value={value}
          onChange={onChange}
          lockedHint={group.lockedHint}
        />
      )}
    </fieldset>
  );
}

function FilterToggleField({
  toggle,
  checked,
  onChange,
}: {
  toggle: FilterToggleSpec;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex items-center justify-between gap-4 text-subhead">
      {toggle.label}
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </label>
  );
}

function FiltersButton({ count, ref }: { count: number; ref: Ref<HTMLButtonElement> }) {
  return (
    <PopoverTrigger asChild ref={ref}>
      <Button variant="secondary" className={TOOLBAR_BUTTON_CLASSES}>
        <Icon icon={FilterIcon} aria-hidden="true" />
        Filtros
        {count > 0 ? (
          <>
            <span aria-hidden="true" className="filter-count">
              {count}
            </span>
            <span className="sr-only">
              , {count} {count === 1 ? "ativo" : "ativos"}
            </span>
          </>
        ) : null}
      </Button>
    </PopoverTrigger>
  );
}

/**
 * "Filtros": one button that opens every filter of the list, grouped. Choices are a draft until
 * "Ver resultados", so the list does not reload on each tap; "Limpar" goes back to the defaults.
 */
export function FilterPanel({
  groups,
  toggles = [],
  onApply,
  groupsForDraft,
  onDraftChange,
}: {
  groups: readonly FilterGroupSpec[];
  toggles?: readonly FilterToggleSpec[];
  onApply: (selection: FilterSelection) => void;
  /** Groups that change with the choices still in the panel (a city list that follows the state). */
  groupsForDraft?: (draftGroups: FilterSelection["groups"]) => readonly FilterGroupSpec[];
  /** Hears each choice still in the panel, so the page can load what a draft choice needs. */
  onDraftChange?: (draftGroups: FilterSelection["groups"]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraftState] = useState<FilterSelection>(() => selectionOf(groups, toggles));
  const setDraft = (next: FilterSelection) => {
    setDraftState(next);
    onDraftChange?.(next.groups);
  };
  const trigger = useRef<HTMLButtonElement>(null);
  const applied = useRef(false);
  const onOpenChange = (next: boolean) => {
    if (next) setDraft(selectionOf(groups, toggles));
    setOpen(next);
  };
  const apply = () => {
    applied.current = true;
    onApply(draft);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <FiltersButton count={activeFilterCount(groups, toggles)} ref={trigger} />
      <PopoverContent
        align="end"
        className="filter-panel"
        onCloseAutoFocus={(event) => {
          if (!applied.current) {
            return;
          }

          applied.current = false;
          event.preventDefault();
          trigger.current?.focus({ preventScroll: true });
        }}
      >
        <FilterPanelBody
          groups={groupsForDraft?.(draft.groups) ?? groups}
          toggles={toggles}
          draft={draft}
          setDraft={setDraft}
        />
        <Button className="w-full" onClick={apply}>
          Ver resultados
        </Button>
      </PopoverContent>
    </Popover>
  );
}

/** A draft value the group no longer offers (a city of another state) shows as the default. */
function draftValueOf(group: FilterGroupSpec, draft: FilterSelection): string {
  const value = draft.groups[group.key];
  if (value === undefined || !group.options.some((option) => option.value === value)) {
    return group.defaultValue;
  }
  return value;
}

function FilterPanelBody({
  groups,
  toggles,
  draft,
  setDraft,
}: {
  groups: readonly FilterGroupSpec[];
  toggles: readonly FilterToggleSpec[];
  draft: FilterSelection;
  setDraft: (next: FilterSelection) => void;
}) {
  const setGroup = (key: string, value: string) =>
    setDraft({ ...draft, groups: { ...draft.groups, [key]: value } });
  const setToggle = (key: string, checked: boolean) =>
    setDraft({ ...draft, toggles: { ...draft.toggles, [key]: checked } });
  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="section-title">Filtros</h2>
        <Button variant="ghost" size="sm" onClick={() => setDraft(defaultsOf(groups, toggles))}>
          Limpar
        </Button>
      </div>
      {groups.map((group) => (
        <FilterGroupField
          key={group.key}
          group={group}
          value={draftValueOf(group, draft)}
          onChange={(value) => setGroup(group.key, value)}
        />
      ))}
      {toggles.length === 0 ? null : (
        <div className="grid gap-3 border-t border-border pt-4">
          {toggles.map((toggle) => (
            <FilterToggleField
              key={toggle.key}
              toggle={toggle}
              checked={draft.toggles[toggle.key] ?? false}
              onChange={(checked) => setToggle(toggle.key, checked)}
            />
          ))}
        </div>
      )}
    </>
  );
}

/** "Ordenar": the list's order in a short menu instead of a select always on screen. */
export function SortMenu({
  value,
  options,
  onChange,
}: {
  value: string;
  options: readonly ToolbarOption[];
  onChange: (value: string) => void;
}) {
  const current = options.find((option) => option.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="secondary"
          className={TOOLBAR_BUTTON_CLASSES}
          aria-label={`Ordenar: ${current?.label ?? ""}`}
        >
          <Icon icon={SortVerticalIcon} aria-hidden="true" />
          Ordenar
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Ordenar por</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.value} value={option.value}>
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
