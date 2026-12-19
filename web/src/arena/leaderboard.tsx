import type { ReactElement } from 'react';
import { ModelTable } from './model-table';
import { models, type PublicBoard } from './scoring';
import { YourResults } from './your-results';

function summary(board: PublicBoard | null): string {
  if (!board) return 'The results of all voters are unavailable right now. They will be back shortly.';
  if (!board.ranked)
    return 'Collecting votes. The ranking of all voters appears once enough people have voted that no single vote shows which model made which edit.';
  return `Win rates from at least ${board.votes.toLocaleString('en-US')} votes, without votes flagged as automated. Updated every ten minutes.`;
}

export function Leaderboard({ board }: { board: PublicBoard | null }): ReactElement {
  const rows = board?.ranked ? board.rows : models.map(({ id }) => ({ id, winRate: null }));
  return (
    <section className="content board">
      <h1>Leaderboard</h1>
      <p>{summary(board)}</p>
      <ModelTable label="Results of all voters" rows={rows} />
      <YourResults />
    </section>
  );
}
