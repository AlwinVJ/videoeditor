import { useEffect, useState } from "react";
import { AlertTriangle, Loader2, Trash2, X } from "lucide-react";
import { Button } from "@/components/common/Button";

export interface ConfirmDialogProps {
  open: boolean;
  title?: string;
  description?: string;
  confirmLabel?: string;
  confirmingLabel?: string;
  cancelLabel?: string;
  confirmVariant?: "danger" | "destructive";
  requireConfirmText?: string;
  confirmInputLabel?: string;
  confirmPlaceholder?: string;
  confirming?: boolean;
  errorMessage?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  title = "Clear Current Video?",
  description = "This will permanently delete the original video, processed output, and associated files from cloud storage. This action cannot be undone.",
  confirmLabel = "Delete Video",
  confirmingLabel = "Deleting...",
  cancelLabel = "Cancel",
  confirmVariant = "danger",
  requireConfirmText,
  confirmInputLabel,
  confirmPlaceholder,
  confirming = false,
  errorMessage = null,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  const [typedConfirmation, setTypedConfirmation] = useState("");

  useEffect(() => {
    if (!open) {
      setTypedConfirmation("");
      return;
    }
    setTypedConfirmation("");
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !confirming) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, confirming, onCancel]);

  if (!open) return null;

  const requiresText = Boolean(requireConfirmText);
  const textMatches = !requiresText || typedConfirmation.trim() === requireConfirmText;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="presentation"
      onClick={() => {
        if (!confirming) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-desc"
        className="w-full max-w-md rounded-xl border border-[#29231F] bg-[#141210] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-red-500/30 bg-red-500/10 text-red-400">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <h2 id="confirm-dialog-title" className="font-editorial text-2xl leading-tight text-[#F2EEE8]">
                {title}
              </h2>
              <button
                type="button"
                aria-label="Close confirmation dialog"
                disabled={confirming}
                onClick={onCancel}
                className="rounded-md p-1 text-[#7D756C] transition-colors hover:bg-[#1E1A16] hover:text-[#F2EEE8] disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p id="confirm-dialog-desc" className="mt-2 text-sm leading-relaxed text-[#A49B91]">
              {description}
            </p>
          </div>
        </div>

        {requiresText && (
          <div className="mt-4 space-y-1.5">
            <label
              htmlFor="confirm-dialog-type-input"
              className="block text-xs font-medium text-[#D9D0C5]"
            >
              {confirmInputLabel || `Type ${requireConfirmText} to enable confirmation`}
            </label>
            <input
              id="confirm-dialog-type-input"
              type="text"
              value={typedConfirmation}
              disabled={confirming}
              placeholder={confirmPlaceholder || requireConfirmText}
              onChange={(e) => setTypedConfirmation(e.target.value)}
              className="h-9 w-full rounded-lg border border-[#322B26] bg-[#0D0B09] px-3 font-mono text-sm text-[#F2EEE8] placeholder-[#6E665E] focus:border-red-500 focus:outline-none focus:ring-1 focus:ring-red-500 disabled:opacity-50"
            />
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
          >
            {errorMessage}
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
          <Button variant="outline" size="sm" disabled={confirming} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={confirmVariant}
            size="sm"
            disabled={confirming || !textMatches}
            onClick={onConfirm}
          >
            {confirming ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {confirmingLabel}
              </>
            ) : (
              <>
                <Trash2 className="h-3.5 w-3.5" />
                {confirmLabel}
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
