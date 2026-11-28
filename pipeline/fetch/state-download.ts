/** Download helpers shared by the state election office fetchers (Phases 16 and 17). */
import { download, type FetchedFile } from '../lib/snapshot.ts';

export interface StateSource {
  notes: string;
  files: () => Promise<FetchedFile[]>;
}

/**
 * One of the ASP.NET results sites' export links: load the page, then post it back for the file. `fields` are the
 * form's visible choices (for example the export format); `startsWith` is how the wanted file begins.
 */
export async function postbackDownload(pageUrl: string, target: string, fields: Record<string, string> = {}, startsWith = 'PK'): Promise<Uint8Array> {
  const page = await fetch(pageUrl);
  if (!page.ok) throw new Error(`GET ${pageUrl} -> HTTP ${page.status}`);
  const html = await page.text();
  const decode = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const body = new URLSearchParams();
  for (const m of html.matchAll(/<input type="hidden" name="([^"]+)"[^>]*?value="([^"]*)"/g)) body.set(m[1]!, decode(m[2]!));
  body.set('__EVENTTARGET', target);
  body.set('__EVENTARGUMENT', '');
  for (const [k, v] of Object.entries(fields)) body.set(k, v);
  const cookie = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const res = await fetch(pageUrl, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie }, body });
  if (!res.ok) throw new Error(`POST ${pageUrl} ${target} -> HTTP ${res.status}`);
  const data = new Uint8Array(await res.arrayBuffer());
  // A failed postback answers 200 with an HTML page, so require the file's first bytes (a spreadsheet is a zip container).
  if (new TextDecoder().decode(data.subarray(0, startsWith.length)) !== startsWith) throw new Error(`POST ${pageUrl} ${target} did not return the wanted file`);
  return data;
}

export const get = async (name: string, url: string): Promise<FetchedFile> => ({ name, url, data: await download(url) });
export const post = async (name: string, url: string, target: string, fields?: Record<string, string>, startsWith?: string): Promise<FetchedFile> => ({
  name, url, data: await postbackDownload(url, target, fields, startsWith),
});
export const json = <T>(data: Uint8Array) => JSON.parse(new TextDecoder().decode(data)) as T;
