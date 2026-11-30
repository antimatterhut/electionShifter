/** Reads one page (statewide or county) of the Georgia Secretary of State results service. */
import { gunzipSync } from 'node:zlib';

export interface ResultsOption {
  /** Name as published, without the party and incumbent tags. */
  name: string;
  party: string;
  votes: number;
}

export interface ResultsContest {
  name: string;
  total: number;
  options: ResultsOption[];
}

export interface ResultsPage {
  locality: string;
  official: boolean;
  /** Date of the figures, YYYY-MM-DD (UTC). */
  as_of: string;
  election_date: string;
  /** Addresses of the county pages (statewide page only). */
  localities: string[];
  contests: ResultsContest[];
}

type Text = { text: string }[];
interface Payload {
  jurisdiction: { name: Text; childLocalities?: { shortName: string }[] | null };
  election: { isOfficialResults: boolean; asOf: string; electionDate: string };
  ballotItems: {
    name: Text;
    contestType: string;
    voteTotal: number;
    summaryResults?: { ballotOptions: { name: Text; voteCount: number; party?: { abbreviation: string } | null }[] } | null;
  }[];
}

const count = (v: unknown, where: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new Error(`${where}: "${String(v)}" is not a vote count`);
  return v;
};

/** Accepts the response body, plain or gzip-compressed. Only candidate contests are returned. */
export function parseResultsPage(bytes: Uint8Array): ResultsPage {
  const body = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : Buffer.from(bytes);
  const j = JSON.parse(body.toString('utf8')) as Payload;
  const locality = j.jurisdiction?.name?.[0]?.text;
  if (locality === undefined || !Array.isArray(j.ballotItems) || typeof j.election?.isOfficialResults !== 'boolean') {
    throw new Error('Not a results page: jurisdiction, election or ballotItems is missing');
  }
  const contests = j.ballotItems
    .filter((b) => b.contestType === 'Candidate')
    .map((b): ResultsContest => {
      // A county that publishes two languages writes "<contest>/ <translation>".
      const name = b.name[0]!.text.split('/ ')[0]!.trim();
      const where = `${locality}, ${name}`;
      const options = (b.summaryResults?.ballotOptions ?? []).map((o) => {
        const published = o.name[0]!.text;
        // Counties differ ("Rep", "REP"), and some leave the field blank with the party only in the name.
        const party = o.party?.abbreviation || (/\((Rep|Dem|Lib|Grn|Ind)\)/i.exec(published)?.[1] ?? '');
        const clean = published.replace(/(\s*\((?:I|Rep|Dem|Lib|Grn|Ind)\))+\s*$/i, '').trim();
        return { name: clean, party, votes: count(o.voteCount, where) };
      });
      const total = count(b.voteTotal, where);
      const sum = options.reduce((a, o) => a + o.votes, 0);
      if (sum !== total) throw new Error(`${where}: candidates add to ${sum}, the contest total is ${total}`);
      return { name, total, options };
    });
  return {
    locality,
    official: j.election.isOfficialResults,
    as_of: j.election.asOf.slice(0, 10),
    election_date: j.election.electionDate,
    localities: (j.jurisdiction.childLocalities ?? []).map((c) => c.shortName),
    contests,
  };
}

/** The one contest with this exact name. */
export function contestNamed(page: ResultsPage, name: string): ResultsContest {
  const hits = page.contests.filter((c) => c.name === name);
  if (hits.length !== 1) throw new Error(`${page.locality}: ${hits.length} contests are named "${name}"`);
  return hits[0]!;
}
