import { aggregateUnits, commonUnits } from '../domain/aggregate.ts';
import { headToHeadSummary } from '../domain/totals.ts';
import { fmtMetric, titleCase } from '../domain/format.ts';
import { defaultPair, lastUpdated, raceLabel } from '../domain/races.ts';
import { stateName, unitLabel, unitNoun, unitTitle } from '../domain/states.ts';
import { colorForScale } from '../domain/scales.ts';
import type { RaceFile, RaceMeta } from '../domain/types.ts';
import {
  defaultCandidate,
  headToHeadSides,
  metricValue,
  notComparable,
  scaleFor,
  turnoutNotice,
  unitDetail,
  type ViewSpec,
} from '../domain/view.ts';
import { nationalMode, parseUrlState, shareUrl, type UrlState } from '../domain/urlState.ts';
import { SCOPE_NOTE, coverageNotice } from './coverage.ts';
import { renderNational } from './national.ts';
import { renderControls } from './controls.ts';
import { mountGroupPanel, type GroupPanel } from './groups.ts';
import { loadManifest, loadRace, loadTopology, loadUnits, type Manifest } from './data.ts';
import { METRICS } from './explain.ts';
import { EXPORT_H, EXPORT_W, buildExportSvg, exportFileName, mapMarkup, mountExport } from './export.ts';
import { legendModel, renderLegend, type LegendModel } from './legend.ts';
import { paintMap, renderMap } from './map.ts';
import { renderRacePicker, type RacePair } from './racepicker.ts';
import { mountShare } from './share.ts';
import { renderTotals } from './totals.ts';
import { renderTable } from './table.ts';
import { matchupTooltip, renderMatchup, type MatchupNames } from './matchup.ts';
import { attachTooltip, nameLookup, tooltipHtml } from './tooltip.ts';

// State shown when the link names none (or an unknown one). The default pair of races comes from the manifest.
const FALLBACK_STATE = 'TX';

function find(races: RaceMeta[], id: string): RaceMeta {
  const m = races.find((r) => r.race_id === id);
  if (!m) throw new Error(`Race not in manifest: ${id}`);
  return m;
}

function candShort(race: RaceFile, id: string | null): string {
  const c = race.candidates.find((x) => x.candidate_id === (id ?? defaultCandidate(race)));
  return c ? titleCase(c.name) : 'the candidate';
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

export async function start(root: HTMLElement): Promise<void> {
  try {
    await render(root);
  } catch (e) {
    root.innerHTML = `<p class="error" role="alert">Could not load the map: ${esc(String(e))}</p>`;
    throw e;
  }
}

interface Pair {
  metaA: RaceMeta;
  metaB: RaceMeta;
  raceA: RaceFile;
  raceB: RaceFile;
  labelA: string;
  labelB: string;
}

/** The State list, in every state view. */
function mountStatePicker(host: HTMLElement, states: readonly string[], current: string): void {
  host.innerHTML = `<label for="state-pick">State</label> <select id="state-pick">${states
    .map((s) => `<option value="${s}"${s === current ? ' selected' : ''}>${esc(stateName(s))}</option>`)
    .join('')}</select>`;
  host.querySelector('select')!.addEventListener('change', (e) => {
    // A new state means new geometry and races: open it fresh with its own default pair.
    const next = new URL(window.location.href);
    next.search = `?state=${(e.target as HTMLSelectElement).value}`;
    window.location.assign(next);
  });
}

const NATIONAL_LINKS = `<nav aria-label="National view">National view: <a href="?mode=president">President</a> · <a href="?mode=mosaic">Midterm mosaic</a></nav>`;

/** A state with no race at all: the reasons, and the way to every other state. */
function renderNoResults(root: HTMLElement, manifest: Manifest, states: readonly string[], state: string): void {
  root.innerHTML = `
    <header>
      <h1 id="title">${esc(stateName(state))}: no results shown</h1>
      <p class="subtitle">This site has no results for this state. The reasons are below.</p>
      <div id="state-pick-wrap"></div>
      ${NATIONAL_LINKS}
    </header>
    ${coverageNotice(manifest.coverage, state, true)}
    <p class="sub">${esc(SCOPE_NOTE)}</p>`;
  mountStatePicker(root.querySelector<HTMLElement>('#state-pick-wrap')!, states, state);
}

async function render(root: HTMLElement): Promise<void> {
  const [manifest, units] = await Promise.all([loadManifest(), loadUnits()]);
  const mode = nationalMode(window.location.search);
  // Every state and DC, in alphabetical order of their names, including those with no race to show.
  const available = [...new Set(units.map((u) => u.state_po))].sort((x, y) => (stateName(x) < stateName(y) ? -1 : 1));
  if (mode !== null) {
    await renderNational(root, manifest, available, mode);
    return;
  }
  const asked = new URLSearchParams(window.location.search).get('state');
  const STATE =
    asked !== null && available.includes(asked) ? asked : available.includes(FALLBACK_STATE) ? FALLBACK_STATE : available[0]!;
  const STATE_NAME = stateName(STATE);
  const noun = unitNoun(STATE);
  const races = manifest.races.filter((r) => r.state_po === STATE);
  const dflt = defaultPair(races);
  if (dflt === null) {
    renderNoResults(root, manifest, available, STATE);
    return;
  }
  const topo = await loadTopology(STATE);
  const stateUnits = units.filter((u) => u.state_po === STATE);
  const names = new Map(stateUnits.map((u) => [u.unit_id, unitLabel(u.name, u.kind)]));
  const titles = new Map(stateUnits.map((u) => [u.unit_id, unitTitle(u.name, u.kind, STATE)]));
  const unitIds = [...names.keys()];
  const unitName = (id: string) => names.get(id) ?? id;
  const unitHeading = (id: string) => titles.get(id) ?? id;

  root.innerHTML = `
    <header>
      <h1 id="title"></h1>
      <p id="subtitle" class="subtitle"></p>
      <span id="badge"></span>
      <div id="state-pick-wrap"></div>
      ${NATIONAL_LINKS}
    </header>
    <section id="picker" aria-label="Choose two races"></section>
    ${coverageNotice(manifest.coverage, STATE)}
    <section id="controls" aria-label="Controls"></section>
    <section id="share" aria-label="Share this view"></section>
    <section id="export" aria-label="Download an image"></section>
    <div id="url-notice" class="notice" role="status" hidden></div>
    <aside id="notice" class="notice" role="note" hidden></aside>
    <p id="not-comparable" class="notice" role="status" hidden></p>
    <a id="skip-map" class="skip" href="#totals">Skip past the map</a>
    <div id="map-row">
      <div id="map-wrap"><div id="tooltip" role="tooltip" hidden></div></div>
      <aside id="side" aria-label="Legend and matchup"><div id="legend-wrap"></div><section id="matchup" hidden></section></aside>
    </div>
    <section id="totals" aria-label="Total votes" tabindex="-1"></section>
    <section id="group" aria-label="${noun.title} group"></section>
    <details id="table-wrap"><summary>Data table</summary><div id="table"></div></details>
    <footer id="source"></footer>
    <p class="sub scope">${esc(SCOPE_NOTE)}</p>`;
  const $ = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;

  mountStatePicker($('#state-pick-wrap'), available, STATE);
  $('#skip-map').addEventListener('click', (e) => {
    // Focus moves past the map's many tab stops without changing the shareable address.
    e.preventDefault();
    $('#totals').focus();
  });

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

  const parsed = parseUrlState(window.location.search, {
    races: races.map((r) => r.race_id),
    units: unitIds,
    states: available,
    defaults: { a: dflt.a, b: dflt.b, state: STATE },
  });
  const urlNotices = [...parsed.notices];
  const initial = parsed.state;
  const share = mountShare($('#share'));
  const exporter = mountExport($('#export'));
  let lastLegend: LegendModel | null = null;
  let lastBlocked: string | null = null;
  const showUrlNotices = () => {
    const el = $('#url-notice');
    el.hidden = urlNotices.length === 0;
    el.textContent = urlNotices.join(' ');
  };
  const writeUrl = () => {
    if (pair === undefined || group === undefined) return;
    const s: UrlState = {
      a: pair.metaA.race_id,
      b: pair.metaB.race_id,
      metric: spec.metric,
      basis: spec.basis,
      which: spec.which,
      state: STATE,
      candA: spec.candA,
      candB: spec.candB,
      group: group.ids(),
      groupName: group.name(),
      mode: initial.mode,
    };
    share.set(shareUrl(s));
  };

  let pair!: Pair;
  let spec: ViewSpec = {
    metric: initial.metric,
    basis: initial.basis,
    which: initial.which,
    candA: initial.candA,
    candB: initial.candB,
  };
  let firstLoad = true;
  let noticeText: string | null = null;
  let syncControls: (s: ViewSpec) => void = () => {};

  const svg = renderMap(topo, () => ({ fill: null, label: '' }), STATE);
  $('#map-wrap').appendChild(svg);
  attachTooltip(svg, $('#tooltip'), (id) =>
    spec.metric === 'head_to_head'
      ? matchupTooltipFor(id)
      : tooltipHtml(unitHeading(id), unitDetail(spec, pair.raceA, pair.raceB, id), {
      a: pair.labelA,
      b: pair.labelB,
      nameA: nameLookup(pair.raceA.candidates),
      nameB: nameLookup(pair.raceB.candidates),
    }),
  );
  const updateTable = renderTable($('#table'), noun.title);

  const groupCtx = () => ({
    spec,
    raceA: pair.raceA,
    raceB: pair.raceB,
    labelA: pair.labelA,
    labelB: pair.labelB,
    unitName,
    noun,
  });
  let group!: GroupPanel;
  const highlight = (ids: string[]) => {
    writeUrl();
    const on = new Set(ids);
    for (const p of svg.querySelectorAll<SVGPathElement>('path[data-unit]')) {
      const sel = on.has(p.dataset.unit!);
      p.toggleAttribute('data-selected', sel);
      p.setAttribute('aria-pressed', String(sel));
      p.setAttribute('stroke', sel ? '#000' : '#fff');
      p.setAttribute('stroke-width', sel ? '2' : '0.5');
    }
  };
  svg.addEventListener('click', (e) => {
    const p = (e.target as Element).closest?.('path[data-unit]') as SVGPathElement | null;
    if (p) group.toggle(p.dataset.unit!);
  });
  svg.addEventListener('keydown', (e) => {
    const p = (e.target as Element).closest?.('path[data-unit]') as SVGPathElement | null;
    if (p && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      group.toggle(p.dataset.unit!);
    }
  });

  let token = 0;
  async function showPair(ids: RacePair): Promise<void> {
    const mine = ++token;
    const metaA = find(races, ids.a);
    const metaB = find(races, ids.b);
    const [raceA, raceB] = await Promise.all([raceFile(metaA), raceFile(metaB)]);
    if (mine !== token) return; // a newer pick superseded this one
    pair = { metaA, metaB, raceA, raceB, labelA: raceLabel(metaA), labelB: raceLabel(metaB) };
    const { labelA, labelB } = pair;

    const sameYear = metaA.year === metaB.year;
    $('#title').textContent = sameYear
      ? `How ${STATE_NAME} voted differently: ${labelB} vs. ${labelA}`
      : `How ${STATE_NAME} shifted: ${labelB} vs. ${labelA}`;

    // Mixed status: unofficial if either race is.
    const unofficial = metaA.status === 'unofficial' || metaB.status === 'unofficial';
    const asOf = [metaA, metaB]
      .filter((m) => m.status === 'unofficial')
      .map((m) => m.as_of)
      .sort()
      .pop();
    $('#badge').innerHTML = unofficial
      ? `<span class="badge unofficial">UNOFFICIAL as of ${esc(asOf ?? '')}</span>`
      : `<span class="badge certified">CERTIFIED</span>`;

    const note = (m: RaceMeta) => (m.method_note ? ` ${esc(m.method_note)}` : '');
    const pending = [...new Set([metaA, metaB])]
      .filter((m) => m.validation.tier2 === 'pending')
      .map((m) => `<p class="pending">${esc(raceLabel(m))}: not yet checked against an independent statewide total (pending).</p>`)
      .join('');
    $('#source').innerHTML = `<p><strong>Sources:</strong> ${esc(labelA)}: ${esc(metaA.source_label)} (${metaA.status}, as of ${esc(metaA.as_of)}).${note(metaA)}
      ${esc(labelB)}: ${esc(metaB.source_label)} (${metaB.status}, as of ${esc(metaB.as_of)}).${note(metaB)}</p>
      ${pending}
      <p id="last-updated">Data last updated: ${esc(lastUpdated([metaA, metaB]) ?? '')} (the newest as-of date of the two races shown).</p>`;

    // Turnout notice depends on the races and units in view, not on the metric.
    const common = commonUnits(raceA, raceB, unitIds);
    noticeText = turnoutNotice(
      metaA,
      metaB,
      aggregateUnits(raceA, common).totals?.t ?? 0,
      aggregateUnits(raceB, common).totals?.t ?? 0,
    );

    if (firstLoad) {
      // Candidates from the link must exist in their race; otherwise fall back to the default.
      const has = (r: RaceFile, c: string | null) => c === null || r.candidates.some((x) => x.candidate_id === c);
      if (!has(raceA, spec.candA) || !has(raceB, spec.candB)) {
        urlNotices.push('Ignored a candidate in the link that is not in these races.');
        spec = { ...spec, candA: has(raceA, spec.candA) ? spec.candA : null, candB: has(raceB, spec.candB) ? spec.candB : null };
      }
    } else {
      spec = { ...spec, candA: null, candB: null };
    }
    syncControls = renderControls($('#controls'), spec, raceA, raceB, { a: labelA, b: labelB }, (next) => {
      spec = next;
      update();
    });
    if (group === undefined) {
      group = mountGroupPanel($('#group'), groupCtx(), highlight, { ids: initial.group, name: initial.groupName });
      highlight(group.ids());
    }
    firstLoad = false;
    showUrlNotices();
    update();
  }

  let shownCounty: string | null = null;
  function matchupNames(): MatchupNames | null {
    const s = headToHeadSides(pair.raceA, pair.raceB, spec);
    if (s === null) return null;
    const lab = (r: RaceFile) => (r === pair.raceA ? pair.labelA : pair.labelB);
    const dShort = candShort(s.d.race, s.d.id);
    const rShort = candShort(s.r.race, s.r.id);
    return { d: `${dShort} (${lab(s.d.race)})`, r: `${rShort} (${lab(s.r.race)})`, dShort, rShort };
  }
  const h2hFor = (ids: string[]) => headToHeadSummary(pair.raceA, pair.raceB, spec, ids);
  function matchupTooltipFor(id: string): string | null {
    const n = matchupNames();
    if (n === null) return null;
    return matchupTooltip(unitHeading(id), h2hFor([id]), n, noun);
  }
  function renderSide(): void {
    const on = spec.metric === 'head_to_head';
    $('#matchup').hidden = !on;
    if (!on) return;
    const names = matchupNames();
    renderMatchup($('#matchup'), {
      noun,
      stateName: STATE_NAME,
      names,
      statewide: names === null ? null : h2hFor(unitIds),
      blockedMessage: notComparable(spec, pair.raceA, pair.raceB, pair.labelA, pair.labelB),
      county: shownCounty === null ? null : { name: unitHeading(shownCounty), summary: h2hFor([shownCounty]) },
    });
  }
  const pointAt = (e: Event) => {
    const p = (e.target as Element).closest?.('path[data-unit]') as SVGPathElement | null;
    if (p && p.dataset.unit !== shownCounty) {
      shownCounty = p.dataset.unit!;
      renderSide();
    }
  };
  svg.addEventListener('mouseover', pointAt);
  svg.addEventListener('focusin', pointAt);
  svg.addEventListener('click', pointAt);

  function h2hNames(): { d?: string; r?: string } {
    const s = headToHeadSides(pair.raceA, pair.raceB, spec);
    if (s === null) return {};
    return { d: candShort(s.d.race, s.d.id), r: candShort(s.r.race, s.r.id) };
  }

  function update(): void {
    const { raceA, raceB, labelA, labelB } = pair;
    syncControls(spec);
    const info = METRICS[spec.metric];
    $('#subtitle').textContent = info.colors;

    const blocked = notComparable(spec, raceA, raceB, labelA, labelB);
    const msg = $('#not-comparable');
    msg.hidden = blocked === null;
    msg.textContent = blocked ?? '';

    const values = new Map<string, number | null>();
    for (const id of unitIds) values.set(id, blocked === null ? metricValue(spec, raceA, raceB, id).value : null);
    const scale = scaleFor(
      spec.metric,
      [...values.values()].filter((v): v is number => v !== null),
    );

    paintMap(svg, (id) => {
      const v = values.get(id);
      const name = unitHeading(id);
      if (blocked !== null) return { fill: null, label: `${name}: ${blocked}` };
      if (v === null || v === undefined) return { fill: null, label: `${name}: missing data` };
      const text = fmtMetric(spec.metric, v);
      return { fill: colorForScale(v, scale), label: `${name}: ${info.short} ${text}` };
    });

    const legendCands = {
      a: candShort(raceA, spec.candA),
      b: candShort(raceB, spec.candB),
      ...h2hNames(),
    };
    lastBlocked = blocked;
    lastLegend = blocked === null ? legendModel(spec.metric, scale, spec.basis, labelA, labelB, legendCands, noun, true) : null;
    $('#legend-wrap').replaceChildren(
      blocked === null
        ? renderLegend(spec.metric, scale, spec.basis, labelA, labelB, legendCands, noun, true)
        : document.createElement('div'),
    );

    const focused = document.activeElement?.id;
    renderTotals(
      $('#totals'),
      { raceA, raceB, labelA, labelB, unitIds, candA: spec.candA, candB: spec.candB, stateName: STATE_NAME, noun },
      (side, id) => {
        spec = side === 'A' ? { ...spec, candA: id } : { ...spec, candB: id };
        update();
        root.querySelector<HTMLElement>(side === 'A' ? '#tot-a' : '#tot-b')?.focus();
      },
    );
    if (focused === 'tot-a' || focused === 'tot-b') root.querySelector<HTMLElement>('#' + focused)?.focus();

    updateTable(
      unitIds.map((id) => {
        const v = values.get(id) ?? null;
        return {
          id,
          name: unitName(id),
          value: v,
          text: blocked !== null ? 'Not comparable' : v === null ? 'Missing' : fmtMetric(spec.metric, v),
        };
      }),
      info.label,
    );

    group.refresh(groupCtx());
    renderSide();
    writeUrl();

    const notice = $('#notice');
    const showNotice = noticeText !== null;
    notice.hidden = !showNotice;
    if (showNotice) {
      const turnoutView = spec.metric === 'turnout_change_pct';
      notice.innerHTML = `${esc(noticeText ?? '')} ${
        turnoutView ? '' : '<button type="button" id="goto-turnout">Show the Turnout view</button>'
      }`;
      notice.querySelector('#goto-turnout')?.addEventListener('click', () => {
        spec = { ...spec, metric: 'turnout_change_pct' };
        update();
      });
    }
  }

  exporter.setSource(() => {
    const { metaA, metaB, labelA, labelB } = pair;
    const unofficial = metaA.status === 'unofficial' || metaB.status === 'unofficial';
    const asOf = [metaA, metaB]
      .filter((m) => m.status === 'unofficial')
      .map((m) => m.as_of)
      .sort()
      .pop();
    const src = (m: RaceMeta, l: string) => `${l}: ${m.source_label} (${m.status}, as of ${m.as_of}).${m.method_note ? ' ' + m.method_note : ''}`;
    return {
      fileName: exportFileName(metaA.race_id, metaB.race_id, spec.metric),
      width: EXPORT_W,
      height: EXPORT_H,
      svg: buildExportSvg({
        title: $('#title').textContent ?? '',
        subtitle: METRICS[spec.metric].colors,
        statusText: unofficial ? `UNOFFICIAL as of ${asOf ?? ''}` : 'CERTIFIED',
        unofficial,
        mapMarkup: mapMarkup(svg),
        legend: lastLegend,
        blockedMessage: lastBlocked,
        races: { a: labelA, b: labelB },
        sources: [src(metaA, labelA), src(metaB, labelB)],
        url: $<HTMLInputElement>('#share-link').value,
      }),
    };
  });

  let ids: RacePair = { a: initial.a, b: initial.b };
  renderRacePicker($('#picker'), races, ids, (next) => {
    ids = next;
    showPair(ids).catch((e) => {
      $('#not-comparable').hidden = false;
      $('#not-comparable').textContent = `Could not load those races: ${String(e)}`;
    });
  });
  await showPair(ids);
}
