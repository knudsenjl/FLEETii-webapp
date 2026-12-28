// The standard "are you sure?" Fortryd/Ja confirmation dialog, built on top
// of Modal. Every destructive/confirmable action in the app (deleting a
// vehicle, cancelling a reservation, creating a user, etc.) renders one of
// these instead of a bespoke modal, so behavior (disabling buttons while
// pending, showing an error) stays consistent everywhere.
import type { ReactNode } from "react";
import { Modal } from "./Modal";
import { Button } from "./Button";
import { ButtonRow } from "./ButtonRow";

/** Props for ConfirmDialog. Only message/onCancel/onConfirm are required — labels and pending state are opt-in for callers that need them. */
interface ConfirmDialogProps {
  message: ReactNode;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  cancelLabel?: string;
  confirmLabel?: string;
  /** Label shown on the confirm button while isPending is true (falls back to confirmLabel if omitted). */
  confirmPendingLabel?: string;
  /** Disables both buttons (e.g. while a request is in flight) and swaps in confirmPendingLabel. */
  isPending?: boolean;
  /** Disables just the confirm button (cancel stays enabled) — for a precondition the confirm action itself can't proceed without yet, e.g. CostumerDetailsPage.tsx's type-the-name-to-confirm purge flow. */
  confirmDisabled?: boolean;
}

/** A Fortryd/Ja confirmation modal with an optional error message and pending state. Both buttons render with identical styling — there is no visual "danger" distinction between confirm and cancel, so double-check the message text is clear about what confirming will do. */
export function ConfirmDialog({
  message,
  error,
  onCancel,
  onConfirm,
  cancelLabel = "Fortryd",
  confirmLabel = "Ja",
  confirmPendingLabel,
  isPending = false,
  confirmDisabled = false,
}: ConfirmDialogProps) {
  return (
    // Escape = Fortryd, except while the request is in flight.
    <Modal onDismiss={isPending ? undefined : onCancel}>
      {/* A div, not a <p>: a message may hold block content (e.g. NewVehiclePage's contact details). */}
      <div className="text-sm font-medium text-brand-800">{message}</div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      <ButtonRow className="mt-4">
        <Button variant="secondary" type="button" onClick={onCancel} disabled={isPending}>
          {cancelLabel}
        </Button>
        <Button variant="secondary" type="button" onClick={onConfirm} disabled={isPending || confirmDisabled}>
          {isPending && confirmPendingLabel ? confirmPendingLabel : confirmLabel}
        </Button>
      </ButtonRow>
    </Modal>
  );
}
