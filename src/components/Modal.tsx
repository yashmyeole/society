"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "@/components/Icon";

/** The dialogs open now, the one on top last: Escape closes only that one. */
const openDialogs: symbol[] = [];

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  /** Optional line under the title. */
  description?: ReactNode;
  /**
   * Something was typed that isn't saved: a click beside the dialog, Escape or
   * the X then ask first. The form's own Cancel button closes it straight away.
   */
  unsaved?: boolean;
  /** "md" (default) for forms, "lg" for wider content. */
  size?: "md" | "lg" | "xl";
  children: ReactNode;
}

export function Modal({
  isOpen,
  onClose,
  title,
  description,
  unsaved = false,
  size = "md",
  children,
}: ModalProps) {
  const dismiss = () => {
    if (!unsaved || window.confirm("Close without saving what you typed?")) onClose();
  };
  // Callers pass a new onClose on every render; keep the latest in a ref
  // so the effect below only runs when the modal opens or closes.
  const onCloseRef = useRef(dismiss);
  useEffect(() => {
    onCloseRef.current = dismiss;
  });

  useEffect(() => {
    if (!isOpen) return;
    const self = Symbol();
    openDialogs.push(self);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openDialogs[openDialogs.length - 1] === self) onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      openDialogs.splice(openDialogs.indexOf(self), 1);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="absolute inset-0 bg-slate-900/40"
        onClick={dismiss}
        aria-hidden="true"
      />
      <div
        className={`relative flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl ${
          size === "xl" ? "sm:max-w-4xl" : size === "lg" ? "sm:max-w-2xl" : "sm:max-w-lg"
        }`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
            {description && (
              <p className="mt-0.5 text-sm text-slate-500">{description}</p>
            )}
          </div>
          <button
            onClick={dismiss}
            className="btn btn-ghost btn-icon btn-sm -mr-2"
            aria-label="Close"
            type="button"
          >
            <Icon name="x" className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-5">{children}</div>
      </div>
    </div>
  );
}
