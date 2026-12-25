"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "@/components/Icon";

/** Long enough to be read without hurry. */
const SHOWN_FOR = 12_000;

/**
 * "Saved: …" at the foot of the screen, where it is seen however far the page
 * is scrolled. Goes away by itself.
 */
export function SavedNote({ text, action, onClose }: { text: string; action?: ReactNode; onClose: () => void }) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const timer = setTimeout(() => close.current(), SHOWN_FOR);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <div
      role="status"
      className="no-print fixed inset-x-3 bottom-3 z-40 flex items-start gap-3 rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-900 shadow-lg sm:left-auto sm:right-6 sm:bottom-6 sm:w-96"
    >
      <Icon name="check" className="mt-0.5 h-5 w-5 shrink-0 text-green-700" />
      <div className="min-w-0 flex-1">
        <p className="break-words font-medium">{text}</p>
        {action && <div className="mt-2">{action}</div>}
      </div>
      <button type="button" className="btn btn-ghost btn-icon btn-sm -mr-2 -mt-2" aria-label="Close this message" onClick={onClose}>
        <Icon name="x" />
      </button>
    </div>
  );
}
