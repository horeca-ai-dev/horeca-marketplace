/**
 * Where the keyboard focus goes after a line is removed on the cart page (D8-A1). Pure, no DOM.
 *
 * The removed line's controls disappear at once, so the focus must not be left on nothing. In this order:
 *
 *   1. the NEXT line of the same group       → its remove control
 *   2. else the PREVIOUS line of that group  → its remove control
 *   3. else the NEXT group                   → its heading (the group itself: the supplier's name is read)
 *   4. else the PREVIOUS group               → its heading (the removed line was in the page's last group)
 *   5. else nothing is left                  → the empty state's "Otvorite katalog", once the page shows it
 *
 * A line that is itself being removed (its controls are gone) cannot take the focus, and a group whose lines
 * are all being removed is about to disappear, so both are skipped.
 */
export type FocusTarget =
  | { kind: "line"; group: number; line: number }
  | { kind: "group"; group: number }
  | { kind: "empty" };

/**
 * `groups[g][l]` = whether line `l` of group `g` can take the focus (it still has its remove control), in
 * the page's order; the lines that are no longer on offer are the last group. `group` / `line` = the line
 * being removed.
 */
export function focusAfterRemove(
  groups: readonly (readonly boolean[])[],
  group: number,
  line: number,
): FocusTarget {
  const lines = groups[group] ?? [];
  for (let l = line + 1; l < lines.length; l++) {
    if (lines[l]) return { kind: "line", group, line: l };
  }
  for (let l = line - 1; l >= 0; l--) {
    if (lines[l]) return { kind: "line", group, line: l };
  }
  const stays = (g: number) => groups[g]!.some(Boolean);
  for (let g = group + 1; g < groups.length; g++) {
    if (stays(g)) return { kind: "group", group: g };
  }
  for (let g = group - 1; g >= 0; g--) {
    if (stays(g)) return { kind: "group", group: g };
  }
  return { kind: "empty" };
}
