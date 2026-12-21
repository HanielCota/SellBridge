import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  pendingLabel: string;
  isPending: boolean;
  onConfirm: () => void;
  destructive?: boolean;
  /** The button that closes without acting; "Cancelar" unless that clashes with the action. */
  cancelLabel?: string;
  /** Extra fields shown between the text and the buttons (e.g. a reason). */
  children?: ReactNode;
  /** Widens the window when the button labels carry amounts. */
  className?: string;
}

/** Asks before an action that is hard to undo; the confirm button names the action. */
export function ConfirmDialog(props: ConfirmDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className={props.className}>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
        </DialogHeader>
        {props.children}
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {props.cancelLabel ?? "Cancelar"}
          </Button>
          <Button
            variant={props.destructive ? "destructive" : "default"}
            disabled={props.isPending}
            onClick={props.onConfirm}
          >
            {props.isPending ? props.pendingLabel : props.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
