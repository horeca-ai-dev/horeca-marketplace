import { useState } from "react";

/**
 * The value, or — while it is null — the last one it had. For a dialog that is open while its target is set
 * (`open={target !== null}`): it fades out for 200 ms AFTER the target became null, and without this its title
 * lost the name (or its whole body went) for that moment (D20-A1).
 */
export function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  // Adjusting state while rendering (React: "storing information from previous renders") — no effect needed.
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}
