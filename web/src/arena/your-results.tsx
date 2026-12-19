'use client';

import Link from 'next/link';
import { useEffect, type ReactElement } from 'react';
import { count, number } from '@/lib/format';
import { Icon } from '@/lib/icons';
import { ModelTable } from './model-table';
import { matchCount, matchHref, matchesPerModel, models, resultsFor, winRate, type Vote } from './scoring';
import { ballot, getState, useArena } from './store';
import type { Reveal } from './wire';

export function YourResults(): ReactElement {
  const ready = useArena((s) => s.ready);
  const sync = useArena((s) => s.sync);
  const picks = useArena((s) => s.picks);
  const reveal = useArena((s) => s.reveal);
  useEffect(() => {
    if (getState().sync === 'ready') void ballot.refresh();
    else void ballot.load(false);
  }, []);
  const cast = Object.keys(picks).length;
  const remaining = Array.from({ length: matchCount }, (_, i) => i).find((i) => picks[i] === undefined);
  const complete = !!reveal;
  let status: string | null = null;
  if (ready && sync === 'none')
    status = `You have not voted yet. Finish all ${matchCount} blind matchups to see your own ranking.`;
  else if (ready && sync === 'ready' && !complete)
    status =
      cast === matchCount
        ? 'Saving your last vote…'
        : `${cast} of ${matchCount} votes cast. Finish the blind comparisons to reveal your rankings.`;
  else if (complete) status = `You have voted on all ${matchCount} matchups. Your own results are below.`;
  return (
    <>
      {status && <p>{status}</p>}
      <div className="fineprint">
        <Link href={matchHref(remaining ?? 0)}>
          <Icon name="back" size={16} /> {complete ? 'Replay edits' : 'Back to arena'}
        </Link>
        <Link href="/methodology">
          How scoring works <Icon name="arrow" size={16} />
        </Link>
      </div>
      {reveal && <Review reveal={reveal} />}
    </>
  );
}

function Review({ reveal }: { reveal: Reveal }): ReactElement {
  const { votes } = reveal;
  const { rows } = resultsFor(votes);
  const name = (edit: Vote['A']) => {
    const model = models.find(({ id }) => id === edit.model);
    if (!model) throw new Error(`Unknown model ${edit.model}`);
    return model.name;
  };
  return (
    <>
      <h2>Your results</h2>
      <p>Each model played {count(matchesPerModel)} matchups.</p>
      <ModelTable
        label="Your model results"
        rows={rows.map((row) => ({ id: row.id, winRate: winRate(row) }))}
      />
      <h2>Your votes</h2>
      <table aria-label="Match replays">
        <thead>
          <tr>
            <th scope="col">Replay</th>
            <th scope="col">Edit A</th>
            <th scope="col">Edit B</th>
            <th scope="col">Pick</th>
          </tr>
        </thead>
        <tbody>
          {votes.map(({ match, subject, A, B, pick }) => (
            <tr key={match}>
              <th scope="row">
                <Link href={matchHref(match - 1)}>
                  <Icon name="play" size={14} />
                  {` ${number(match)} ${subject}`}
                </Link>
              </th>
              <td>{name(A)}</td>
              <td>{name(B)}</td>
              <td>{pick}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
