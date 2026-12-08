import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { AdminPanel } from "@/components/admin-console";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { unlockAiCosts } from "@/features/admin-ai-costs/listing-ai-costs.functions";
import { unlockMessage } from "@/features/admin-ai-costs/unlock-message";
import { errorMessage } from "@/lib/errors";

/** Asks for the tab password; the costs are only fetched after the server accepts it. */
export function AiCostsUnlockForm({ onUnlocked }: { onUnlocked: () => void }) {
  const inputId = useId();
  const errorId = `${inputId}-error`;
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const unlock = useMutation({
    mutationFn: (typed: string) => unlockAiCosts({ data: { password: typed } }),
    onSuccess: (answer) => {
      const message = unlockMessage(answer);
      setError(message);
      if (message === null) {
        onUnlocked();
      }
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.trim() === "") {
      setError("Digite a senha para ver os custos.");
      return;
    }
    unlock.mutate(password);
  }

  return (
    <AdminPanel
      title="Digite a senha para ver os custos"
      description="Os valores só aparecem depois da senha. A aba fica aberta por 30 minutos."
    >
      <form className="grid max-w-sm gap-1.5" onSubmit={submit} noValidate>
        <label htmlFor={inputId} className="text-sm font-medium">
          Senha da aba
        </label>
        <Input
          id={inputId}
          type="password"
          autoComplete="off"
          value={password}
          aria-invalid={error === null ? undefined : true}
          aria-describedby={error === null ? undefined : errorId}
          onChange={(event) => setPassword(event.target.value)}
        />
        <div className="min-h-5">
          {error === null ? null : (
            <p id={errorId} role="alert" className="text-footnote text-destructive">
              {error}
            </p>
          )}
        </div>
        <Button type="submit" className="justify-self-start" disabled={unlock.isPending}>
          {unlock.isPending ? "Conferindo..." : "Ver custos"}
        </Button>
      </form>
    </AdminPanel>
  );
}
