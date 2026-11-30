/** The Federal Election Commission's presidential results by state: the independent official totals of the series. */
import { download, writeSnapshot, type FetchedFile } from '../lib/snapshot.ts';

export const FEC_SOURCE_ID = 'fec-federal-elections';
const BASE = 'https://www.fec.gov/resources/cms-content/documents/';
export const FEC_FILES: Record<number, string> = {
  2008: 'federalelections2008.xls',
  2012: 'federalelections2012.xls',
  2016: 'federalelections2016.xlsx',
  2020: 'federalelections2020.xlsx',
  2024: '2024presgeresults.xlsx',
};

export async function fetchFec(rawRoot: string, today: string): Promise<string> {
  const files: FetchedFile[] = [];
  for (const name of Object.values(FEC_FILES)) files.push({ name, url: BASE + name, data: await download(BASE + name) });
  return writeSnapshot(
    rawRoot,
    {
      source_id: FEC_SOURCE_ID,
      snapshot: today,
      upstream_commit: null,
      license: 'Public domain (U.S. government work); not confirmed in writing',
      notes: 'Federal Election Commission: "Federal Elections" workbooks 2008 to 2020 and the official 2024 presidential general election results.',
    },
    files,
  );
}
