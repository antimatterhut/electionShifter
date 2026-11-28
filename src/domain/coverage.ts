// What a state view does not show, and why. Pure; no DOM. Everything comes from the manifest's coverage rows.
import type { CoverageNote } from './mosaic.ts';

export interface MissingResult {
  year: number;
  /** Office slug from the coverage row, or `all`. */
  office: string;
  label: string;
  reason: string;
}

const WORDS: Readonly<Record<string, string>> = { 'us-senate': 'U.S. Senate', 'lt-governor': 'Lt. Governor' };

/** "secretary-of-state" -> "Secretary of State". */
function officeName(slug: string): string {
  return (
    WORDS[slug] ??
    slug
      .split('-')
      .map((w) => (w === 'of' ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ')
  );
}

const ALL = 'statewide races';

/**
 * The state's results that are not on the site, newest year first, and a one-line summary naming them. A year is
 * named as a whole only when its rows name no single office.
 */
export function missingResults(coverage: readonly CoverageNote[], state: string): { items: MissingResult[]; summary: string } {
  const items = coverage
    .filter((c) => c.state_po === state && c.state !== 'ok')
    .sort((a, b) => b.year - a.year || (a.office === 'all' ? -1 : b.office === 'all' ? 1 : a.office < b.office ? -1 : 1))
    .map((c) => ({
      year: c.year,
      office: c.office,
      label: `${c.year} ${c.office === 'all' ? ALL : officeName(c.office)}`,
      reason: c.note,
    }));
  const summary = [...new Set(items.map((i) => i.year))]
    .map((year) => {
      const named = items.filter((i) => i.year === year && i.office !== 'all').map((i) => officeName(i.office));
      return `${year} ${named.length === 0 ? ALL : named.join(', ')}`;
    })
    .join('; ');
  return { items, summary };
}
