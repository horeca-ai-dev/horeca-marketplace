"use client";

/**
 * A section that turns into an inline form and back (company profile, bank details): the "edit" button
 * disappears while the form is shown, so keyboard focus would be lost twice — when the form opens and when
 * it closes (WCAG 2.4.3). The form takes focus itself on mount (its first field); this hook gives focus
 * back to the button when the form closes.
 *
 *   const edit = useInlineEdit();
 *   {edit.editing ? <Form onDone={edit.close} /> : <Button ref={edit.trigger} onClick={edit.open}>…</Button>}
 */
import { useCallback, useEffect, useRef, useState } from "react";

export function useInlineEdit() {
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  // Set only by close(): the first render must not move focus to the button.
  const returnFocus = useRef(false);

  useEffect(() => {
    if (editing || !returnFocus.current) return;
    returnFocus.current = false;
    trigger.current?.focus();
  }, [editing]);

  const open = useCallback(() => setEditing(true), []);
  const close = useCallback(() => {
    returnFocus.current = true;
    setEditing(false);
  }, []);
  return { editing, open, close, trigger };
}
