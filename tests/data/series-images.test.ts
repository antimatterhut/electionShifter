import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildImages, type Image } from '../../pipeline/series/build.ts';
import { loadSeries } from '../../pipeline/series/load.ts';
import { overlaps, type Box } from '../../pipeline/series/render/geometry.ts';
import { pngRenderer } from '../../pipeline/series/render/png.ts';
import { loadFonts } from '../../pipeline/series/render/theme.ts';
import { BLUE_RAMP, RED_RAMP } from '../../src/domain/scales.ts';

const root = process.cwd();
const series = loadSeries(root, 'GA');
const PAIRS: [string, string][] = [['2020P', '2024P'], ['2024P', '2026S']];
let images: Image[] = [];
const image = (name: string) => images.find((i) => i.name === name)!;

beforeAll(async () => {
  images = [
    ...(await buildImages(root, series, { pairs: PAIRS })),
    ...(await buildImages(root, series, { pairs: [PAIRS[0]!], only: ['swing'], labels: 'outside_metro' })),
    ...(await buildImages(root, loadSeries(root, 'NC'))),
  ];
}, 120_000);

const paths = (svg: string) =>
  new Map([...svg.matchAll(/<path d="[^"]*" fill="(#[0-9a-f]{6})" data-fips="(\d{5})" data-value="(-?[\d.]+)"/g)].map((m) => [m[2]!, { fill: m[1]!, value: Number(m[3]) }]));
const roleText = (svg: string, role: string) => {
  const open = new RegExp(`<(text|g)[^>]*data-role="${role}"[^>]*>`).exec(svg);
  if (open === null) return null;
  const end = svg.indexOf(`</${open[1]}>`, open.index);
  return svg.slice(open.index + open[0].length, end).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
};
const labels = (svg: string) =>
  [...svg.matchAll(/<g data-label="(\d{5})" data-box="([^"]+)">/g)].map((m) => {
    const [x, y, width, height] = m[2]!.split(' ').map(Number) as [number, number, number, number];
    return { fips: m[1]!, box: { x, y, width, height } as Box };
  });

describe('Georgia sample maps', () => {
  it('names each image by state, kind and years', () => {
    expect(images.map((i) => `${i.type}/${i.name}`)).toEqual([
      'swing/ga_swing_2020_2024', 'metro_swing/ga_swing_metro_2020_2024',
      'swing/ga_swing_2024_2026', 'metro_swing/ga_swing_metro_2024_2026',
      'swing/ga_swing_2020_2024_labels_outside_metro', 'swing/nc_swing_2020_2024',
    ]);
  });

  it('draws all 159 counties statewide and only the 29 metro counties on the metro map', () => {
    expect([...paths(image('ga_swing_2020_2024').svg).keys()].sort()).toEqual(series.counties.map((c) => c.fips));
    expect([...paths(image('ga_swing_metro_2020_2024').svg).keys()].sort()).toEqual(series.metros.msa29!.counties);
  });

  it('colors hand-checked counties by their bin', () => {
    const first = paths(image('ga_swing_2020_2024').svg);
    // Gwinnett R+1.8 (bin 1 to 3), Henry D+9.2 (6 to 10), Washington R+2.6 (1 to 3).
    expect(first.get('13135')!.fill).toBe(RED_RAMP[0]);
    expect(first.get('13151')!.fill).toBe(BLUE_RAMP[2]);
    expect(first.get('13303')!.fill).toBe(RED_RAMP[0]);
    const second = paths(image('ga_swing_2024_2026').svg);
    // Gwinnett: 42.599 minus 16.717 = +25.882 (bin 20 to 30).
    expect(second.get('13135')!.value).toBeCloseTo(25.882, 3);
    expect(second.get('13135')!.fill).toBe(BLUE_RAMP[5]);
    expect(paths(image('ga_swing_metro_2024_2026').svg).get('13135')).toEqual(second.get('13135'));
  });

  it('carries title, subtitle, legend, source and status', () => {
    const svg = image('ga_swing_2024_2026').svg;
    expect(roleText(svg, 'title')).toBe('Georgia: county swing, 2024 to 2026');
    expect(roleText(svg, 'subtitle')).toBe('Change in two-party margin, 2024 President to 2026 U.S. Senate. Statewide: D+20.3 points.');
    expect(svg).toContain('data-role="legend"');
    expect(roleText(svg, 'source')).toContain('MIT Election Data and Science Lab (2024); Georgia Secretary of State (2026)');
    expect(roleText(svg, 'status')).toContain('certified by the Georgia Secretary of State on 2026-11-20');
    expect(svg).not.toContain('UNOFFICIAL');
  });

  it('says that a midterm is being compared with a presidential race, and only then', () => {
    expect(image('ga_swing_2024_2026').svg).toContain('a midterm in which 80% as many votes');
    expect(image('ga_swing_metro_2024_2026').svg).toContain('a midterm in which 80% as many votes');
    expect(image('ga_swing_2020_2024').svg).not.toContain('midterm');
  });

  it('marks every image that uses unofficial figures, and no other', async () => {
    const changed = structuredClone(series);
    delete changed.elections.find((e) => e.config.id === '2026S')!.config.certification;
    const drawn = await buildImages(root, changed, { pairs: PAIRS });
    for (const i of drawn) {
      const unofficial = i.name.includes('2026');
      expect(i.svg.includes('data-role="badge"'), i.name).toBe(unofficial);
      expect(roleText(i.svg, 'status')!.startsWith(unofficial ? 'Status: UNOFFICIAL' : 'Status: certified'), i.name).toBe(true);
    }
  }, 60_000);

  it('labels the ten highlighted counties statewide, all 29 on the metro map, or only the four outside it', () => {
    const highlighted = [...series.config.highlights!].sort();
    expect(labels(image('ga_swing_2020_2024').svg).map((l) => l.fips).sort()).toEqual(highlighted);
    expect(labels(image('ga_swing_metro_2020_2024').svg).map((l) => l.fips).sort()).toEqual(series.metros.msa29!.counties);
    const outside = image('ga_swing_2020_2024_labels_outside_metro').svg;
    expect(labels(outside).map((l) => l.fips).sort()).toEqual(highlighted.filter((f) => !series.metros.msa29!.counties.includes(f)));
    expect(labels(outside)).toHaveLength(4);
    expect(outside).toContain('are labeled on its own map');
  });

  it('puts labels in the same places on every statewide map', () => {
    expect(labels(image('ga_swing_2024_2026').svg)).toEqual(labels(image('ga_swing_2020_2024').svg));
  });

  it('outlines the metro and names it', () => {
    const svg = image('ga_swing_2020_2024').svg;
    expect(svg).toContain('data-role="region-outline"');
    expect(roleText(svg, 'outline-key')).toBe('Outline: Atlanta metro (29 counties)');
  });

  it('draws another metro definition under its own name', async () => {
    const [metro] = await buildImages(root, series, { pairs: [PAIRS[0]!], only: ['metro_swing'], metro: 'arc11' });
    expect(metro!.name).toBe('ga_swing_metro_2020_2024_arc11');
    expect(paths(metro!.svg).size).toBe(11);
    expect(metro!.svg).toContain('atlantaregional.org');
  }, 60_000);

  it('is byte-identical when built again', async () => {
    const again = await buildImages(root, loadSeries(root, 'GA'), { pairs: PAIRS });
    expect(again.map((i) => i.svg)).toEqual(images.slice(0, 4).map((i) => i.svg));
  }, 60_000);

  it('places the labels of every configured pair without overlap', async () => {
    const all = await buildImages(root, series);
    expect(all).toHaveLength(2 * series.config.pairs.length);
    for (const i of all) {
      const found = labels(i.svg);
      for (const [k, a] of found.entries()) for (const b of found.slice(k + 1)) expect(overlaps(a.box, b.box), `${i.name} ${a.fips} ${b.fips}`).toBe(false);
    }
  }, 120_000);
});

describe('a state with no regions or highlights', () => {
  it('draws its 100 counties with no outline or labels', () => {
    const svg = image('nc_swing_2020_2024').svg;
    expect(paths(svg).size).toBe(100);
    expect(svg).not.toContain('data-role="region-outline"');
    expect(labels(svg)).toEqual([]);
    expect(roleText(svg, 'title')).toBe('North Carolina: county swing, 2020 to 2024');
  });
});

describe('in the browser', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium.launch();
    page = await browser.newPage();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  const NAMES = ['ga_swing_2020_2024', 'ga_swing_metro_2020_2024', 'ga_swing_2024_2026', 'ga_swing_metro_2024_2026', 'ga_swing_2020_2024_labels_outside_metro', 'nc_swing_2020_2024'];

  it.each(NAMES)('%s: text is as wide as measured, stays on the page, and labels stay in their boxes', async (name) => {
    const svg = image(name).svg;
    await page.setContent(svg.replace(/^<\?xml[^>]*>\s*/, ''));
    const drawn = await page.evaluate(async () => {
      await Promise.all([document.fonts.load('400 13px SeriesSans'), document.fonts.load('600 13px SeriesSans')]);
      const root = document.querySelector('svg')!;
      return {
        width: root.viewBox.baseVal.width,
        height: root.viewBox.baseVal.height,
        texts: [...root.querySelectorAll('text')].map((t) => {
          const b = t.getBBox();
          return {
            content: t.textContent!, size: Number(t.getAttribute('font-size')), weight: Number(t.getAttribute('font-weight')),
            measured: t.getComputedTextLength(), x: b.x, y: b.y, w: b.width, h: b.height,
            label: t.closest('[data-label]')?.getAttribute('data-label') ?? null,
          };
        }),
      };
    });
    const fonts = loadFonts(root);
    const boxes = new Map(labels(svg).map((l) => [l.fips, l.box]));
    expect(drawn.texts.length).toBeGreaterThan(10);
    for (const t of drawn.texts) {
      expect(Math.abs(t.measured - fonts.width(t.content, t.size, t.weight as 400 | 600)), t.content).toBeLessThan(0.6);
      expect(t.x, t.content).toBeGreaterThanOrEqual(0);
      expect(t.x + t.w, t.content).toBeLessThanOrEqual(drawn.width);
      expect(t.y + t.h, t.content).toBeLessThanOrEqual(drawn.height);
      if (t.label !== null) {
        const box = boxes.get(t.label)!;
        expect(t.x, t.content).toBeGreaterThanOrEqual(box.x - 0.6);
        expect(t.x + t.w, t.content).toBeLessThanOrEqual(box.x + box.width + 0.6);
      }
    }
    // Footer and header lines do not run into each other.
    const rows = drawn.texts.filter((t) => t.label === null && t.x < 40).sort((a, b) => a.y - b.y);
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.y + rows[i]!.h / 2, rows[i]!.content).toBeGreaterThan(rows[i - 1]!.y + rows[i - 1]!.h / 2 + 8);
  }, 60_000);

  it('exports a PNG 1600 pixels wide with the embedded font', async () => {
    const png = await pngRenderer();
    try {
      const bytes = Buffer.from(await png.render(image('ga_swing_2020_2024').svg));
      expect(bytes.subarray(1, 4).toString()).toBe('PNG');
      expect(bytes.readUInt32BE(16)).toBe(1600);
      const height = Number(/height="(\d+)"/.exec(image('ga_swing_2020_2024').svg)![1]);
      expect(bytes.readUInt32BE(20)).toBe(height * 2);
    } finally {
      await png.close();
    }
  }, 90_000);
});
