import { AltArrowDownIcon, CheckIcon } from "@/components/icons/solar";
import { Command } from "cmdk";
import { useState } from "react";
import { Icon } from "@/components/icons/icon";
import { cn } from "@/lib/utils";

interface ComboboxOption {
  value: string;
  label: string;
}

/** The typed search and the matching options; the box takes the focus the moment it opens. */
function OptionList({
  label,
  options,
  value,
  onPick,
}: {
  label: string;
  options: readonly ComboboxOption[];
  value: string;
  onPick: (value: string) => void;
}) {
  return (
    <Command label={label} className="overflow-hidden rounded-xl border border-border bg-card">
      <Command.Input
        ref={(node) => node?.focus()}
        placeholder="Digite para buscar"
        className="h-11 w-full border-b border-border bg-transparent px-3.5 text-sm outline-none"
      />
      <Command.List className="max-h-56 overflow-y-auto p-1">
        <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">
          Nada com esse nome.
        </Command.Empty>
        {options.map((option) => (
          <Command.Item
            key={option.value}
            value={option.label}
            onSelect={() => onPick(option.value)}
            className="flex min-h-10 cursor-pointer items-center justify-between gap-2 rounded-lg px-3 text-sm data-[selected=true]:bg-muted"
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

const TRIGGER_CLASS =
  "flex h-11 w-full items-center justify-between gap-2 rounded-xl border border-field-border bg-field px-3.5 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

function LockedTrigger({ label, hint }: { label: string; hint: string }) {
  return (
    <button
      type="button"
      disabled
      aria-label={`${label}: ${hint}`}
      className={cn(TRIGGER_CLASS, "cursor-not-allowed text-muted-foreground opacity-60")}
    >
      <span className="truncate">{hint}</span>
      <Icon icon={AltArrowDownIcon} className="size-4 shrink-0" aria-hidden="true" />
    </button>
  );
}

/**
 * A long list of choices (suppliers, aspects) that can be typed into: the field opens, right
 * under it, a list that narrows as the name is written. It opens inline rather than in a second
 * floating layer, since it lives inside the "Filtros" panel.
 */
export function OptionCombobox({
  label,
  options,
  value,
  onChange,
  lockedHint,
}: {
  label: string;
  options: readonly ComboboxOption[];
  value: string;
  onChange: (value: string) => void;
  /** Locks the field and says what has to come first. */
  lockedHint?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  if (lockedHint !== undefined) {
    return <LockedTrigger label={label} hint={lockedHint} />;
  }
  const selected = options.find((option) => option.value === value);
  return (
    <div className="grid gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${label}: ${selected?.label ?? "escolher"}`}
        onClick={() => setOpen(!open)}
        className={TRIGGER_CLASS}
      >
        <span className="truncate">{selected?.label ?? label}</span>
        <Icon
          icon={AltArrowDownIcon}
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <OptionList
          label={label}
          options={options}
          value={value}
          onPick={(picked) => {
            onChange(picked);
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
