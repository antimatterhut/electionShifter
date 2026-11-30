/**
 * Draws finished SVG documents to PNG in the Chromium the tests already use, at twice the logical size. PNG bytes
 * can differ between machines; the SVG is the reproducible original.
 */
import { chromium } from '@playwright/test';
import { FONT_FAMILY, SCALE, WIDTH } from './theme.ts';

export interface PngRenderer {
  render(svg: string): Promise<Uint8Array>;
  close(): Promise<void>;
}

export async function pngRenderer(): Promise<PngRenderer> {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: WIDTH, height: WIDTH }, deviceScaleFactor: SCALE });
  return {
    async render(svg) {
      const height = Number(/<svg [^>]*height="(\d+)"/.exec(svg)?.[1]);
      if (!height) throw new Error('The SVG has no height');
      await page.setViewportSize({ width: WIDTH, height });
      await page.setContent(`<!doctype html><style>html,body{margin:0}svg{display:block}</style>${svg.replace(/^<\?xml[^>]*>\s*/, '')}`);
      // The embedded fonts must be in use, or every measured width is wrong.
      const loaded = await page.evaluate(async (family) => {
        await Promise.all([document.fonts.load(`400 13px ${family}`), document.fonts.load(`600 13px ${family}`)]);
        await document.fonts.ready;
        return [...document.fonts].filter((f) => f.family.replace(/['"]/g, '') === family && f.status === 'loaded').length;
      }, FONT_FAMILY);
      if (loaded !== 2) throw new Error(`Only ${loaded} of 2 embedded fonts loaded`);
      return await page.screenshot({ type: 'png' });
    },
    close: () => browser.close(),
  };
}
