// "Not shown" notice for a state view: what is missing, in one line, with the written reason for each.
import { missingResults } from '../domain/coverage.ts';
import type { CoverageNote } from '../domain/mosaic.ts';
import { stateName } from '../domain/states.ts';

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/** Applies to every state, so a race of these kinds is never "missing" without a reason. */
export const SCOPE_NOTE =
  'Not collected for any state: ballot measures, retention questions, U.S. House, state legislature, and district or local races. For 2024, statewide court races are shown for Texas only, and statewide education boards are not shown.';

/**
 * HTML of the notice, or an empty string when nothing is missing. `open` shows the reasons at once (a state with no
 * race at all has nothing else to show).
 */
export function coverageNotice(coverage: readonly CoverageNote[], state: string, open = false): string {
  const { items, summary } = missingResults(coverage, state);
  if (items.length === 0) return '';
  const list = items
    .map((i) => `<li data-year="${i.year}" data-office="${esc(i.office)}"><strong>${esc(i.label)}:</strong> ${esc(i.reason)}</li>`)
    .join('');
  return `<section id="coverage" class="notice" aria-label="Results not shown">
    <p><strong>Not shown for ${esc(stateName(state))}:</strong> ${esc(summary)}.</p>
    <details${open ? ' open' : ''}><summary>Why</summary><ul>${list}</ul></details>
  </section>`;
}
