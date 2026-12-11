import { AltArrowDownIcon, CheckIcon, CloseIcon } from "@/components/icons/solar";
import { Command } from "cmdk";
import { type ReactElement, useState } from "react";
import { Icon } from "@/components/icons/icon";
import { TOOLBAR_BUTTON_CLASSES } from "@/components/data/list-toolbar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface FilterMenuOption {
  value: string;
  label: string;
}

/** Past this many choices (resellers, stores) the list gets a box to type the name. */
const MAX_OPTIONS_WITHOUT_SEARCH = 8;

function FilterMenuList({
  label,
  options,
  value,
  onPick,
}: {
  label: string;
  options: readonly FilterMenuOption[];
  value: string;
  onPick: (value: string) => void;
}) {
  return (
    <Command label={label} className="overflow-hidden">
      <Command.Input
        placeholder="Digite o nome"
        className="h-11 w-full border-b border-border bg-transparent px-3.5 text-sm outline-none"
      />
      <Command.List className="max-h-72 overflow-y-auto p-1">
        <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
          Nada com esse nome.
        </Command.Empty>
        {options.map((option) => (
          <Command.Item
            key={option.value}
            value={`${option.label} ${option.value}`}
            onSelect={() => onPick(option.value)}
            className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl px-3 text-sm data-[selected=true]:bg-muted"
          >
            <span className="truncate">{option.label}</span>
            <Icon
              icon={CheckIcon}
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0",
                option.value === value ? "opacity-100" : "opacity-0",
              )}
            />
          </Command.Item>
        ))}
      </Command.List>
    </Command>
  );
}

function ShortFilterMenu({
  trigger,
  options,
  value,
  onChange,
}: {
  trigger: ReactElement;
  options: readonly FilterMenuOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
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

/**
 * One filter as its own button ("Canal: Todos"): picking a choice filters the list right away,
 * with no second "apply" step to miss.
 */
export function FilterMenu({
  label,
  options,
  value,
  defaultValue,
  onChange,
}: {
  label: string;
  options: readonly FilterMenuOption[];
  value: string;
  /** The "Todos" choice; any other value marks the button as filtering. */
  defaultValue: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const chosen = options.find((option) => option.value === value) ?? options[0];
  const filtering = value !== defaultValue;
  const trigger = (
    <Button
      variant="secondary"
      className={cn(
        TOOLBAR_BUTTON_CLASSES,
        "max-w-full px-3.5",
        filtering && "ring-2 ring-foreground/70 ring-inset",
      )}
      aria-label={`${label}: ${chosen?.label ?? ""}`}
    >
      <span className="truncate">
        <span className="text-muted-foreground">{label}:</span> {chosen?.label}
      </span>
      <Icon icon={AltArrowDownIcon} aria-hidden="true" className="text-muted-foreground" />
    </Button>
  );
  if (options.length <= MAX_OPTIONS_WITHOUT_SEARCH) {
    return (
      <ShortFilterMenu trigger={trigger} options={options} value={value} onChange={onChange} />
    );
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="w-72 p-1">
        <FilterMenuList
          label={label}
          options={options}
          value={value}
          onPick={(picked) => {
            setOpen(false);
            if (picked !== value) {
              onChange(picked);
            }
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export interface ActiveFilterChip {
  key: string;
  /** What the chip reads: "Canal: Shopee". */
  text: string;
  onRemove: () => void;
}

/** The filters hiding orders right now, each with its own ✕, and one link to clear them all. */
export function ActiveFilterChips({
  chips,
  onClearAll,
}: {
  chips: readonly ActiveFilterChip[];
  onClearAll: () => void;
}) {
  if (chips.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-0">
      {chips.map((chip) => (
        // A 44px target around a small tinted chip, so it stays light to the eye and easy to tap.
        <button
          key={chip.key}
          type="button"
          onClick={chip.onRemove}
          aria-label={`Tirar o filtro ${chip.text}`}
          className="group inline-flex min-h-11 items-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-sky-600/12 px-3 text-sm font-medium text-sky-800 transition-colors group-hover:bg-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300 dark:group-hover:bg-sky-500/25">
            {chip.text}
            <Icon icon={CloseIcon} aria-hidden="true" className="size-3.5" />
          </span>
        </button>
      ))}
      <Button
        variant="ghost"
        className="h-11 rounded-xl px-3 text-muted-foreground"
        onClick={onClearAll}
      >
        Limpar filtros
      </Button>
    </div>
  );
}
