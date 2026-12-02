import { PendingSubmitButton } from "@/components/form/form-feedback";

/** Large centered title + subtitle used by every page of the sign-in flow. */
export function AuthPageHeader({ title, description }: { title: string; description: string }) {
  return (
    <div className="space-y-2 text-center">
      <h1 className="page-title text-balance">{title}</h1>
      <p key={description} className="motion-swap-in page-description text-balance">
        {description}
      </p>
    </div>
  );
}

interface AuthSubmitButtonProps {
  isPending: boolean;
  idleLabel: string;
  pendingLabel: string;
}

/** Full-width large button, the same size as every other action of the sign-in flow. */
export function AuthSubmitButton(props: AuthSubmitButtonProps) {
  return <PendingSubmitButton {...props} size="lg" className="mt-3 w-full" />;
}
