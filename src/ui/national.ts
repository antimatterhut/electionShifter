// National view (MASTER_PLAN §7): President mode and the midterm Mosaic mode.
import { unitTotals } from '../domain/aggregate.ts';
import { fmtCount, fmtMetric, fmtPts } from '../domain/format.ts';
import { margin, rawMargin } from '../domain/metrics.ts';
import {
  MOSAIC_LABEL,
  midtermYear,
  mustDisclose,
  nationalStatus,
  nationalTotals,
  noteLines,
  presidentYear,
  raceLines,
  selectRaces,
  sourceLines,
  type NationalMode,
  type NationalTotals,
  type Prefer,
  type StatePick,
} from '../domain/mosaic.ts';
import { lastUpdated, raceLabel } from '../domain/races.ts';
import { colorForScale } from '../domain/scales.ts';
import { COUNTY_NOUN, isUnallocated, stateName, unitLabel, unitTitle } from '../domain/states.ts';
import type { Basis, RaceFile, RaceMeta } from '../domain/types.ts';
import {
  NATIONAL_METRICS,
  nationalShareUrl,
  parseNationalUrl,
  type NationalMetric,
  type NationalUrlState,
} from '../domain/urlState.ts';
import { NOT_COMPARABLE, hasDrContest, scaleFor } from '../domain/view.ts';
import { loadNationalTopology, loadRace, loadUnits, type Manifest, type UnitRow } from './data.ts';
import { BASIS_NOTE, METRICS } from './explain.ts';
import { buildNationalExportSvg, mapMarkup, mountExport } from './export.ts';
import { legendModel, renderLegend, type LegendModel } from './legend.ts';
import { paintMap } from './map.ts';
import { renderNationalMap } from './nationalmap.ts';
import { mountShare } from './share.ts';
import { renderTable } from './table.ts';
import { attachTooltip } from './tooltip.ts';

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

const DEFINITIONS: Record<NationalMetric, string> = {
  margin: 'Democratic votes minus Republican votes, as points of the vote, in the race each state shows.',
  raw_margin: 'Democratic votes minus Republican votes, counted in votes, in the race each state shows.',
};

interface Cell {
  value: number | null;
  /** Short text for the table and the accessible name. */
  text: string;
}

export async function renderNational(
  root: HTMLElement,
  manifest: Manifest,
  stateChoices: readonly string[],
  mode: NationalMode,
): Promise<void> {
  const [units, topo] = await Promise.all([loadUnits(), loadNationalTopology()]);
  const unitById = new Map(units.map((u) => [u.unit_id, u]));
  const byState = new Map<string, UnitRow[]>();
  for (const u of units) byState.set(u.state_po, [...(byState.get(u.state_po) ?? []), u]);
  const allStates = [...byState.keys()];
  const stateOfFips = new Map(units.map((u) => [u.unit_id.slice(0, 2), u.state_po]));

  const parsed = parseNationalUrl(window.location.search, mode);
  let view: NationalUrlState = parsed.state;

  root.classList.add('national');
  root.innerHTML = `
    <header>
      <h1 id="title"></h1>
      <p id="subtitle" class="subtitle"></p>
      <span id="badge"></span> <span id="badge-note" class="sub"></span>
      <div><label for="state-pick">Open one state</label> <select id="state-pick"><option value="">Choose a state…</option>${stateChoices
        .map((s) => `<option value="${s}">${esc(stateName(s))}</option>`)
        .join('')}</select></div>
    </header>
    <p id="mosaic-label" class="mosaic-label" role="note" hidden>${esc(MOSAIC_LABEL)}</p>
    <section id="controls" aria-label="Controls">
      <fieldset class="row">
        <legend>National view</legend>
        <label><input type="radio" name="mode" value="president"> President</label>
        <label><input type="radio" name="mode" value="mosaic"> Midterm mosaic</label>
      </fieldset>
      <fieldset class="row" id="prefer-group">
        <legend>Race shown in each state</legend>
        <label><input type="radio" name="prefer" value="senate"> U.S. Senate first, else Governor</label>
        <label><input type="radio" name="prefer" value="governor"> Governor first, else U.S. Senate</label>
      </fieldset>
      <div class="row">
        <label for="metric">Metric</label>
        <select id="metric">${NATIONAL_METRICS.map((m) => `<option value="${m}">${esc(METRICS[m].label)}</option>`).join('')}</select>
      </div>
      <p id="definition" class="definition"></p>
      <fieldset id="basis-group" class="row">
        <legend>Vote basis</legend>
        <label><input type="radio" name="basis" value="total"> All votes</label>
        <label><input type="radio" name="basis" value="two_party"> Two-party (D + R)</label>
      </fieldset>
    </section>
    <section id="share" aria-label="Share this view"></section>
    <section id="export" aria-label="Download an image"></section>
    <div id="url-notice" class="notice" role="status" hidden></div>
    <p id="load-status" role="status">Loading results…</p>
    <p id="load-error" class="notice" role="alert" hidden></p>
    <div id="legend-wrap"></div>
    <p class="sub">Alaska (by state House district) and Hawaii are insets. On the keyboard, Tab into the map, use the arrow keys to move between counties and Page Up or Page Down to move between states.</p>
    <div id="map-wrap"><div id="tooltip" role="tooltip" hidden></div></div>
    <div id="national-totals-wrap"></div>
    <section id="shown" aria-label="Races shown"></section>
    <details id="table-wrap"><summary>Data table</summary><div id="table"></div></details>
    <footer id="source"></footer>`;
  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;

  $<HTMLSelectElement>('#state-pick').addEventListener('change', (e) => {
    const st = (e.target as HTMLSelectElement).value;
    if (st === '') return;
    const next = new URL(window.location.href);
    next.search = `?state=${st}`;
    window.location.assign(next);
  });
  const notice = $('#url-notice');
  notice.hidden = parsed.notices.length === 0;
  notice.textContent = parsed.notices.join(' ');

  const share = mountShare($('#share'));
  const exporter = mountExport($('#export'));
  const download = $<HTMLButtonElement>('#download-png');

  const svg = renderNationalMap(topo, stateOfFips);
  $('#map-wrap').appendChild(svg);

  const cache = new Map<string, Promise<RaceFile>>();
  const raceFile = (m: RaceMeta) => {
    let p = cache.get(m.race_id);
    if (p === undefined) {
      p = loadRace(m);
      cache.set(m.race_id, p);
      p.catch(() => cache.delete(m.race_id));
    }
    return p;
  };

  // What is on screen. `ready` is false while the chosen races are still loading.
  let picks: StatePick[] = [];
  let pickOf = new Map<string, StatePick>();
  let files = new Map<string, RaceFile>();
  let failed: string[] = [];
  let ready = false;
  let cells = new Map<string, Cell>();
  let legend: LegendModel | null = null;

  const year = () => (view.mode === 'president' ? presidentYear(manifest.races) : midtermYear(manifest.races));

  function cellFor(unitId: string, state: string): Cell {
    const p = pickOf.get(state);
    if (p === undefined || p.race === null) return { value: null, text: 'No data' };
    const file = files.get(state);
    if (file === undefined) return { value: null, text: 'Could not load' };
    if (!hasDrContest(file)) return { value: null, text: NOT_COMPARABLE };
    const totals = unitTotals(file, unitId);
    const result = view.metric === 'margin' ? margin(totals, view.basis) : rawMargin(totals);
    return result.value === null ? { value: null, text: 'Missing' } : { value: result.value, text: fmtMetric(view.metric, result.value) };
  }

  function tooltip(unitId: string): string | null {
    const u = unitById.get(unitId);
    if (u === undefined) return null;
    const head = `<h3>${esc(unitTitle(u.name, u.kind, u.state_po))}</h3><p>${esc(stateName(u.state_po))}</p>`;
    const p = pickOf.get(u.state_po);
    if (!ready || p === undefined) return `${head}<p>Loading results…</p>`;
    if (p.race === null) return `${head}<p class="missing">No data</p><p>${esc(p.reason ?? '')}</p>`;
    const m = p.race;
    const label = `<p><strong>${esc(raceLabel(m))}</strong> (${m.status}, as of ${esc(m.as_of)})</p>`;
    const file = files.get(u.state_po);
    if (file === undefined) return `${head}${label}<p class="missing">Could not load this result.</p>`;
    const t = unitTotals(file, unitId);
    if (t === null) return `${head}${label}<p class="missing">Missing in ${esc(raceLabel(m))}</p>`;
    const comparable = hasDrContest(file);
    const pct = margin(t, view.basis).value;
    const raw = rawMargin(t).value;
    const body = comparable
      ? `<table class="tt-votes"><thead><tr><th scope="col">D</th><th scope="col">R</th><th scope="col">Total</th><th scope="col">Margin</th></tr></thead>
        <tbody><tr><td>${fmtCount(t.d)}</td><td>${fmtCount(t.r)}</td><td>${fmtCount(t.t)}</td><td>${pct === null ? 'n/a' : fmtPts(pct)}</td></tr></tbody></table>
        <p><strong>Raw margin:</strong> ${raw === null ? 'n/a' : fmtMetric('raw_margin', raw)}</p>`
      : `<p class="missing">${esc(NOT_COMPARABLE)}</p><p>Total votes: ${fmtCount(t.t)}</p>`;
    return `${head}${label}${body}${m.method_note ? `<p class="sub">${esc(m.method_note)}</p>` : ''}`;
  }
  attachTooltip(svg, $('#tooltip'), tooltip);

  const updateTable = renderTable($('#table'), 'County or district');
  const tableWrap = $<HTMLDetailsElement>('#table-wrap');
  /** The table has thousands of rows, so it is built only while open. */
  function drawTable(): void {
    if (!tableWrap.open || !ready) return;
    const rows = units
      // The unit for votes tied to no county appears only when the state's race reports it.
      .filter((u) => !isUnallocated(u.unit_id) || (files.get(u.state_po)?.units.includes(u.unit_id) ?? false))
      .map((u) => {
        const c = cells.get(u.unit_id)!;
        return { id: u.unit_id, name: `${unitLabel(u.name, u.kind)}, ${u.state_po}`, value: c.value, text: c.text };
      });
    updateTable(rows, METRICS[view.metric].label);
  }
  tableWrap.addEventListener('toggle', drawTable);

  function totalsHtml(t: NationalTotals): string {
    const totals = { d: t.d, r: t.r, t: t.t, hasD: true, hasR: true };
    const pct = margin(totals, view.basis).value;
    const raw = rawMargin(totals).value;
    const left = t.excluded.length === 0 ? '' : ` Not included: ${t.excluded.map(stateName).join(', ')} (no result shown here), so these are not the full national result.`;
    return `<section id="national-totals" aria-label="National totals">
      <h2>National totals, ${year()} President</h2>
      <table class="totals-table"><tbody>
        <tr><th scope="row">Democratic votes</th><td id="nat-d">${fmtCount(t.d)}</td></tr>
        <tr><th scope="row">Republican votes</th><td id="nat-r">${fmtCount(t.r)}</td></tr>
        <tr><th scope="row">All votes</th><td id="nat-t">${fmtCount(t.t)}</td></tr>
        <tr><th scope="row">Margin</th><td id="nat-margin">${pct === null ? 'n/a' : fmtPts(pct)}</td></tr>
        <tr><th scope="row">Raw margin</th><td id="nat-raw">${raw === null ? 'n/a' : fmtMetric('raw_margin', raw)}</td></tr>
      </tbody></table>
      <p id="nat-coverage">Sum of the votes for ${t.states.length} of ${picks.length} states (counting DC).${esc(left)}</p>
    </section>`;
  }

  const totalLines = (t: NationalTotals): string[] => {
    const totals = { d: t.d, r: t.r, t: t.t, hasD: true, hasR: true };
    const pct = margin(totals, view.basis).value;
    return [
      `Democratic ${fmtCount(t.d)}; Republican ${fmtCount(t.r)}; all votes ${fmtCount(t.t)}.`,
      `Margin ${pct === null ? 'n/a' : fmtPts(pct)} (${fmtMetric('raw_margin', t.d - t.r)}).`,
      `Sum of ${t.states.length} of ${picks.length} states (counting DC).${t.excluded.length === 0 ? '' : ` Not included: ${t.excluded.join(', ')}.`}`,
    ];
  };

  /** Text and choices that need only the manifest, so they show before the results load. */
  function drawHeadings(): void {
    const isMosaic = view.mode === 'mosaic';
    $('#title').textContent = isMosaic
      ? `${year()} midterm mosaic: the race shown differs by state`
      : `How the country voted: ${year()} President`;
    $('#subtitle').textContent = METRICS[view.metric].colors;
    $('#mosaic-label').hidden = !isMosaic;
    $('#prefer-group').hidden = !isMosaic;
    $('#basis-group').hidden = view.metric !== 'margin';
    $('#definition').textContent = DEFINITIONS[view.metric];
    root.querySelector<HTMLInputElement>(`input[name="mode"][value="${view.mode}"]`)!.checked = true;
    root.querySelector<HTMLInputElement>(`input[name="prefer"][value="${view.prefer}"]`)!.checked = true;
    root.querySelector<HTMLInputElement>(`input[name="basis"][value="${view.basis}"]`)!.checked = true;
    $<HTMLSelectElement>('#metric').value = view.metric;

    const status = nationalStatus(picks);
    $('#badge').innerHTML = status.unofficial
      ? `<span class="badge unofficial">UNOFFICIAL as of ${esc(status.asOf)}</span>`
      : `<span class="badge certified">CERTIFIED</span>`;
    const pending = picks.filter((p) => p.race?.validation.tier2 === 'pending').length;
    $('#badge-note').textContent = status.unofficial
      ? `${status.count} of ${status.total} state results shown are unofficial; ${pending} are still waiting for an independent total check (pending).`
      : '';

    const lines = raceLines(picks)
      .map((l) => `<li><strong>${esc(l.label)} (${l.states.length}):</strong> ${esc(l.states.join(', '))}</li>`)
      .join('');
    const none = picks.filter((p) => p.race === null);
    $('#shown').innerHTML = `<h2>Which race each state shows</h2><ul id="race-lines">${lines}</ul>${
      none.length === 0
        ? ''
        : `<h3>States with no data</h3><ul id="no-data">${none.map((p) => `<li data-state="${p.state}"><strong>${esc(stateName(p.state))}:</strong> ${esc(p.reason ?? '')}</li>`).join('')}</ul>`
    }`;

    const notes = noteLines(picks);
    $('#source').innerHTML = `<p><strong>Sources:</strong></p><ul id="source-list">${sourceLines(picks)
      .map((s) => `<li>${esc(s)}</li>`)
      .join('')}</ul>${notes.length === 0 ? '' : `<p><strong>Notes on states shown:</strong></p><ul id="note-list">${notes.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`}
      <p id="last-updated">Data last updated: ${esc(lastUpdated(picks.flatMap((p) => (p.race === null ? [] : [p.race]))) ?? 'no data')} (the newest as-of date of the races shown).</p>`;

    share.set(nationalShareUrl(view));
  }

  /** Paints the loaded results. */
  function draw(): void {
    drawHeadings();
    cells = new Map(units.map((u) => [u.unit_id, cellFor(u.unit_id, u.state_po)]));
    // The scale reads only what is on the map; votes tied to no county are not drawn.
    const values = [...cells].flatMap(([id, c]) => (c.value === null || isUnallocated(id) ? [] : [c.value]));
    const scale = scaleFor(view.metric, values);
    paintMap(svg, (id) => {
      const c = cells.get(id)!;
      const u = unitById.get(id)!;
      return {
        fill: c.value === null ? null : colorForScale(c.value, scale),
        label: `${unitTitle(u.name, u.kind, u.state_po)}, ${stateName(u.state_po)}: ${c.text}`,
      };
    });
    // National raw margins reach the millions, so the vote ticks are abbreviated.
    legend = legendModel(view.metric, scale, view.basis, '', '', undefined, COUNTY_NOUN, true);
    $('#legend-wrap').replaceChildren(renderLegend(view.metric, scale, view.basis, '', '', undefined, COUNTY_NOUN, true));
    // Totals exist only in President mode; in the mosaic the element is not on the page at all.
    const totals = nationalTotals(view.mode, picks, files);
    $('#national-totals-wrap').innerHTML = totals === null ? '' : totalsHtml(totals);
    drawTable();
  }

  let token = 0;
  /** Chooses each state's race, loads only those files, then paints. */
  async function show(): Promise<void> {
    const mine = ++token;
    ready = false;
    picks = selectRaces(view.mode, manifest.races, allStates, manifest.coverage, view.prefer);
    pickOf = new Map(picks.map((p) => [p.state, p]));
    svg.removeAttribute('data-ready');
    download.disabled = true;
    $('#load-status').hidden = false;
    $('#load-error').hidden = true;
    $('#legend-wrap').replaceChildren();
    $('#national-totals-wrap').innerHTML = '';
    paintMap(svg, () => ({ fill: null, label: 'Loading' }));
    drawHeadings();

    const wanted = picks.filter((p): p is StatePick & { race: RaceMeta } => p.race !== null);
    const loaded = await Promise.allSettled(wanted.map((p) => raceFile(p.race)));
    if (mine !== token) return; // a newer choice superseded this one
    files = new Map();
    failed = [];
    loaded.forEach((r, i) => {
      const state = wanted[i]!.state;
      if (r.status === 'fulfilled') files.set(state, r.value);
      else failed.push(state);
    });
    ready = true;
    draw();
    const error = $('#load-error');
    error.hidden = failed.length === 0;
    error.textContent = failed.length === 0 ? '' : `Could not load results for ${failed.map(stateName).join(', ')}; those states are blank.`;
    $('#load-status').hidden = true;
    download.disabled = false;
    // Milliseconds since the page was opened, for the performance test.
    svg.setAttribute('data-ready', String(Math.round(performance.now())));
  }

  /** A change that needs no new files. While loading, the pending paint will pick it up. */
  function change(patch: Partial<NationalUrlState>): void {
    view = { ...view, ...patch };
    if (ready) draw();
    else drawHeadings();
  }
  const radios = (name: string, f: (v: string) => void) =>
    root.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`).forEach((i) => i.addEventListener('change', () => f(i.value)));
  radios('mode', (v) => {
    view = { ...view, mode: v as NationalMode };
    void show();
  });
  radios('prefer', (v) => {
    view = { ...view, prefer: v as Prefer };
    void show();
  });
  radios('basis', (v) => change({ basis: v as Basis }));
  $<HTMLSelectElement>('#metric').addEventListener('change', (e) => change({ metric: (e.target as HTMLSelectElement).value as NationalMetric }));

  exporter.setSource(() => {
    const isMosaic = view.mode === 'mosaic';
    const status = nationalStatus(picks);
    const totals = nationalTotals(view.mode, picks, files);
    const notes = noteLines(mustDisclose(picks, files));
    if (view.metric === 'margin') notes.unshift(BASIS_NOTE[view.basis]);
    if (failed.length > 0) notes.unshift(`Could not load results for ${failed.join(', ')}; those states are blank.`);
    const shown = { heading: 'Which race each state shows', lines: raceLines(picks).map((l) => `${l.label} (${l.states.length}): ${l.states.join(', ')}`) };
    const parts = ['electionshifter', 'national', view.mode, String(year())];
    if (isMosaic) parts.push(`${view.prefer}-first`);
    parts.push(view.metric.replace('_', '-'));
    return {
      fileName: `${parts.join('-')}.png`,
      ...buildNationalExportSvg({
        title: $('#title').textContent ?? '',
        subtitle: METRICS[view.metric].colors,
        banner: isMosaic ? MOSAIC_LABEL : null,
        statusText: status.unofficial ? `UNOFFICIAL as of ${status.asOf}` : 'CERTIFIED',
        unofficial: status.unofficial,
        mapMarkup: mapMarkup(svg),
        legend: legend!,
        blocks: totals === null ? [shown] : [{ heading: `National totals, ${year()} President`, lines: totalLines(totals) }, shown],
        notes,
        sources: sourceLines(picks),
        url: $<HTMLInputElement>('#share-link').value,
      }),
    };
  });

  await show();
}
