import { DoubleAltArrowUpIcon, EyeClosedIcon, EyeIcon } from "@/components/icons/solar";
import { Icon, type IconData } from "@/components/icons/icon";
import { cn } from "@/lib/utils";
import { type ComponentProps, type KeyboardEvent, type ReactNode, useState } from "react";
import { keyboardDefaultsForType } from "@/lib/input-keyboard";
import { firstErrorMessage } from "./form-field";
import { PasswordStrengthMeter } from "./password-strength-meter";

type NativeInputProps = Omit<ComponentProps<"input">, "id" | "onChange" | "value" | "placeholder">;

interface FloatingFieldProps extends NativeInputProps {
  id: string;
  label: string;
  value: string;
  errors: readonly unknown[];
  onValueChange: (value: string) => void;
  /** Guidance shown below the field while there is no error (e.g. password rules). */
  hint?: string | undefined;
  /** Marks the field invalid without a message of its own (the message lives elsewhere). */
  invalid?: boolean | undefined;
  /** Keeps one empty line under the field, so a message that shows up later pushes nothing down. */
  reserveFootnote?: boolean | undefined;
}

interface FloatingInputProps extends FloatingFieldProps {
  /** Icon at the start of the field; the label moves over to clear it. */
  leading?: ReactNode;
  trailing?: ReactNode;
  notice?: ReactNode;
}

function FieldFootnote({
  id,
  message,
  hint,
  reserve,
}: {
  id: string;
  message: string | null;
  hint?: string | undefined;
  reserve: boolean;
}) {
  if (message) {
    return (
      <p id={id} className="motion-field-error px-1 text-footnote text-destructive">
        {message}
      </p>
    );
  }
  if (hint) {
    return (
      <p id={id} className="px-1 text-footnote text-muted-foreground">
        {hint}
      </p>
    );
  }
  if (reserve) {
    return (
      <span aria-hidden="true" className="px-1 text-footnote">
        {"\u00a0"}
      </span>
    );
  }
  return null;
}

/**
 * Tall field whose label sits inside it and moves up once the field is focused or filled.
 * The label stays a real <label>, so screen readers and getByLabel keep working.
 */
function FloatingInput({
  id,
  label,
  value,
  errors,
  onValueChange,
  hint,
  invalid,
  leading,
  trailing,
  notice,
  reserveFootnote = false,
  className,
  ...inputProps
}: FloatingInputProps) {
  const message = firstErrorMessage(errors);
  const footnoteId = `${id}-footnote`;
  const isInvalid = Boolean(message) || Boolean(invalid);
  return (
    <div className="grid gap-1.5">
      <div className="relative">
        <input
          {...keyboardDefaultsForType(inputProps.type)}
          id={id}
          value={value}
          placeholder=" "
          onChange={(event) => onValueChange(event.target.value)}
          aria-invalid={isInvalid ? true : undefined}
          aria-describedby={message || hint ? footnoteId : undefined}
          className={cn(
            "peer h-14 w-full rounded-xl border border-field-border bg-field px-4 pt-6 pb-2 text-body tracking-tight text-foreground transition-[border-color,box-shadow] duration-150 outline-none",
            "focus:border-brand-strong focus:ring-4 focus:ring-brand/20",
            "aria-invalid:border-destructive aria-invalid:focus:ring-destructive/15",
            leading ? "pl-11" : null,
            trailing ? "pr-12" : null,
            className,
          )}
          {...inputProps}
        />
        {leading ? (
          <span className="pointer-events-none absolute inset-y-0 left-0 flex w-11 items-center justify-center text-muted-foreground transition-colors duration-150 peer-focus:text-brand-text">
            {leading}
          </span>
        ) : null}
        <label
          htmlFor={id}
          className={cn(
            // The label rises by transform only (no layout per frame): its center moves from the field's
            // middle (28px) to 0.8rem from the top, and 13/17 scales 17px body text to the 13px caption.
            "pointer-events-none absolute top-1/2 origin-left -translate-y-1/2 text-body text-muted-foreground transition-[translate,scale,color] duration-150 ease-out-strong peer-focus:-translate-y-[calc(50%+0.95rem)] peer-focus:scale-[0.7647] peer-[:not(:placeholder-shown)]:-translate-y-[calc(50%+0.95rem)] peer-[:not(:placeholder-shown)]:scale-[0.7647] motion-reduce:transition-none",
            leading ? "left-11" : "left-4",
          )}
        >
          {label}
        </label>
        {trailing}
      </div>
      {notice}
      <FieldFootnote id={footnoteId} message={message} hint={hint} reserve={reserveFootnote} />
    </div>
  );
}

export function FloatingTextField(
  props: FloatingFieldProps & Pick<FloatingInputProps, "leading" | "trailing">,
) {
  return <FloatingInput {...props} />;
}

function usePasswordFieldState() {
  const [isVisible, setIsVisible] = useState(false);
  const [isCapsLockOn, setIsCapsLockOn] = useState(false);
  function trackCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    setIsCapsLockOn(event.getModifierState("CapsLock"));
  }
  return {
    isVisible,
    isCapsLockOn,
    toggleVisibility: () => setIsVisible((visible) => !visible),
    trackCapsLock,
    clearCapsLock: () => setIsCapsLockOn(false),
  };
}

function CapsLockNotice() {
  return (
    <output className="flex items-center gap-1 px-1 text-footnote text-muted-foreground">
      <Icon icon={DoubleAltArrowUpIcon} className="size-4" aria-hidden="true" />
      Caps Lock está ativado
    </output>
  );
}

interface FloatingPasswordFieldProps extends Omit<FloatingFieldProps, "type"> {
  /** Shows the weak / medium / strong bars under the field; for a new password only. */
  showStrength?: boolean | undefined;
}

/** Floating-label password field with a show/hide toggle and a Caps Lock warning. */
/** Both eyes stay mounted and cross-fade, so the toggle morphs instead of blinking. */
function SwapIcon({ icon, shown }: { icon: IconData; shown: boolean }) {
  return (
    <Icon
      icon={icon}
      aria-hidden="true"
      className={cn(
        "absolute inset-0 size-[18px] transition-[opacity,scale,filter] duration-200 ease-out-strong motion-reduce:transition-none",
        shown ? "blur-none scale-100 opacity-100" : "blur-[4px] scale-25 opacity-0",
      )}
    />
  );
}

export function FloatingPasswordField({
  onBlur,
  showStrength = false,
  ...props
}: FloatingPasswordFieldProps) {
  const state = usePasswordFieldState();
  const toggle = (
    <button
      type="button"
      onClick={state.toggleVisibility}
      aria-label={state.isVisible ? "Ocultar senha" : "Mostrar senha"}
      aria-pressed={state.isVisible}
      className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
    >
      <span className="relative size-[18px]">
        <SwapIcon icon={EyeIcon} shown={!state.isVisible} />
        <SwapIcon icon={EyeClosedIcon} shown={state.isVisible} />
      </span>
    </button>
  );
  return (
    <FloatingInput
      {...props}
      type={state.isVisible ? "text" : "password"}
      onKeyDown={state.trackCapsLock}
      onKeyUp={state.trackCapsLock}
      onBlur={(event) => {
        state.clearCapsLock();
        onBlur?.(event);
      }}
      trailing={toggle}
      notice={
        <>
          {showStrength ? <PasswordStrengthMeter password={props.value} /> : null}
          {state.isCapsLockOn ? <CapsLockNotice /> : null}
        </>
      }
    />
  );
}
