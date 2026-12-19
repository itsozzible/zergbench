import type { BallotView, WirePick } from '../../src/arena/wire.ts';
import { getBallot, postBallot, postVerify, postVote } from '../../src/server/handlers.ts';
import type { TestDatabase } from './database.ts';

export const site = 'http://127.0.0.1:4173';

export interface Answer {
  status: number;
  text: string;
  body: { ballot?: BallotView | null; error?: string };
  headers: Headers;
}

export class Browser {
  cookie: string | null = null;
  view: BallotView | null = null;
  readonly ip: string | undefined;
  constructor(ip?: string) {
    this.ip = ip;
  }

  async send(
    handler: (r: Request) => Promise<Response>,
    method: string,
    path: string,
    body?: unknown,
    extra = {},
  ): Promise<Answer> {
    const headers: Record<string, string> = { origin: site, 'content-type': 'application/json', ...extra };
    if (this.cookie) headers.cookie = this.cookie;
    if (this.ip) headers['x-real-ip'] = this.ip;
    const response = await handler(
      new Request(site + path, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );
    const set = response.headers.get('set-cookie');
    if (set) this.cookie = set.includes('Max-Age=0') ? null : (set.split(';')[0] ?? null);
    const text = await response.text();
    const answer = {
      status: response.status,
      text,
      body: JSON.parse(text) as Answer['body'],
      headers: response.headers,
    };
    if (answer.body.ballot) this.view = answer.body.ballot;
    return answer;
  }
  read = (): Promise<Answer> => this.send(getBallot, 'GET', '/api/ballot');
  create = (body: unknown = {}): Promise<Answer> => this.send(postBallot, 'POST', '/api/ballot', body);
  verify = (body: unknown = {}): Promise<Answer> => this.send(postVerify, 'POST', '/api/ballot/verify', body);
  start = async (body: unknown = {}): Promise<Answer> => {
    const created = await this.create(body);
    if (created.status < 300 && created.body.ballot && !created.body.ballot.verified) await this.verify();
    return created;
  };
  shown(match: number): [string, string] {
    return this.view?.matches[match - 1]?.clips ?? ['0'.repeat(16), '1'.repeat(16)];
  }
  vote = (
    match: number,
    pick: WirePick,
    { watched, clips }: { watched?: [number, number]; clips?: [string, string] } = {},
  ): Promise<Answer> =>
    this.send(postVote, 'POST', '/api/ballot/votes', {
      match,
      pick,
      clips: clips ?? this.shown(match),
      ...(watched ? { watched } : {}),
    });
}

export async function wait(db: TestDatabase, seconds: number): Promise<void> {
  const by = `${seconds} seconds`;
  await db.sql`update ballots set created_at = created_at - ${by}::interval, completed_at = completed_at - ${by}::interval`;
  await db.sql`update votes set created_at = created_at - ${by}::interval`;
}

export const count = async (
  db: TestDatabase,
  table: 'ballots' | 'ballot_matches' | 'votes',
): Promise<number> => Number((await db.sql`select count(*)::int as n from ${db.sql(table)}`)[0]?.n);
