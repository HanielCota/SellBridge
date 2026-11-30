import { LayersIcon, ShopIcon } from "@/components/icons/solar";
import { Icon, type IconData } from "@/components/icons/icon";
import type { ProfileKind } from "@sellbridge/shared/profile-kind";
import { cn } from "@/lib/utils";

interface ProfileOption {
  readonly kind: ProfileKind;
  readonly title: string;
  readonly summary: string;
  readonly icon: IconData;
}

const PROFILE_OPTIONS: readonly ProfileOption[] = [
  {
    kind: "supplier",
    title: "Quero fornecer",
    summary: "Cadastre seus produtos para revendedores.",
    icon: LayersIcon,
  },
  {
    kind: "seller",
    title: "Quero vender",
    summary: "Venda produtos de fornecedores nas suas lojas.",
    icon: ShopIcon,
  },
];

interface SignUpProfileChoiceProps {
  readonly value: ProfileKind;
  readonly onChange: (kind: ProfileKind) => void;
}

/** Seller or supplier, picked before the form: the rest of the sign-up follows this choice. */
export function SignUpProfileChoice({ value, onChange }: SignUpProfileChoiceProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Tipo de conta"
      className="grid grid-cols-2 gap-3 md:grid-cols-1"
    >
      {PROFILE_OPTIONS.map((option) => (
        <ProfileOptionCard
          key={option.kind}
          option={option}
          checked={option.kind === value}
          onChange={onChange}
        />
      ))}
    </div>
  );
}

function ProfileOptionCard({
  option,
  checked,
  onChange,
}: {
  option: ProfileOption;
  checked: boolean;
  onChange: (kind: ProfileKind) => void;
}) {
  const OptionIcon = option.icon;
  return (
    <label
      className={cn(
        "surface-card relative flex cursor-pointer flex-col gap-2 rounded-3xl bg-card p-4 transition-[box-shadow,transform] duration-100 ease-out active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100",
        "has-[input:focus-visible]:ring-4 has-[input:focus-visible]:ring-ring/30",
        checked ? "ring-2 ring-selected" : "hover:ring-1 hover:ring-border",
      )}
    >
      <input
        type="radio"
        name="profileKind"
        value={option.kind}
        checked={checked}
        onChange={() => onChange(option.kind)}
        className="sr-only"
      />
      <span className="flex items-center justify-between">
        <Icon
          icon={OptionIcon}
          aria-hidden="true"
          className={cn("size-6", checked ? "text-foreground" : "text-muted-foreground")}
        />
        <ChoiceMark checked={checked} />
      </span>
      <span className="text-body font-semibold">{option.title}</span>
      <span className="text-footnote text-muted-foreground">{option.summary}</span>
    </label>
  );
}

/** A radio dot beside the icon, so the picked card reads as picked without relying on the ring. */
function ChoiceMark({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-5 items-center justify-center rounded-full border-2 transition-colors duration-150",
        checked ? "border-selected bg-selected" : "border-foreground/25",
      )}
    >
      <span
        className={cn(
          "size-2 rounded-full bg-selected-foreground transition-transform duration-200 ease-[var(--ease-out-strong)] motion-reduce:transition-none",
          checked ? "scale-100" : "scale-0",
        )}
      />
    </span>
  );
}
