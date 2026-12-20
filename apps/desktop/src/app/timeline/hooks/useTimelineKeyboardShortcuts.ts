import { useEffect, useRef } from "react";

export interface TimelineKeyboardShortcutHandlers {
  onKeyDownCapture?: (event: KeyboardEvent) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  onKeyUp?: (event: KeyboardEvent) => void;
}

/** Inputs, editors, and modal surfaces keep their own keyboard controls. */
export function isTimelineShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const element = target as Element & { isContentEditable?: boolean };
  return Boolean(
    element.isContentEditable
      || element.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu], [role=listbox]"),
  );
}

/** Keep one window listener per phase while always dispatching the latest handlers. */
export function useTimelineKeyboardShortcuts(handlers: TimelineKeyboardShortcutHandlers): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const onKeyDownCapture = (event: KeyboardEvent) => handlersRef.current.onKeyDownCapture?.(event);
    const onKeyDown = (event: KeyboardEvent) => handlersRef.current.onKeyDown?.(event);
    const onKeyUp = (event: KeyboardEvent) => handlersRef.current.onKeyUp?.(event);
    window.addEventListener("keydown", onKeyDownCapture, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDownCapture, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);
}
