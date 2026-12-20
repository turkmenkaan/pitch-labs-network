"use client";

import { useEffect, useRef, type ReactNode } from "react";

// The Members "Edit" pop-up: a <details> that also closes on Escape or a
// click anywhere outside it. What was typed stays in the form while closed.
export function EditPopover({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const details = ref.current;
    if (!details) return;

    const onPointerDown = (e: PointerEvent) => {
      if (details.open && !details.contains(e.target as Node)) details.open = false;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !details.open) return;
      details.open = false;
      details.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  return (
    <details className="adm-edit" ref={ref}>
      <summary className="btn btn-ghost btn-sm">Edit</summary>
      <div className="adm-edit-panel">{children}</div>
    </details>
  );
}
