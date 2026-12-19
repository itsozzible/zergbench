import Link from 'next/link';
import type { ReactElement } from 'react';
import { count, number } from '@/lib/format';
import { matchCount, matchesPerModel, models, prompts, run } from './scoring';
import { Icon } from '@/lib/icons';

const list = new Intl.ListFormat('en', { type: 'disjunction' });

function promptSummary(): string {
  const first = prompts[0];
  if (!first) return run.description;
  if (prompts.length === 1) return `Every model got the same prompt: “${first.text}” ${run.description}`;
  const template = first.text.replace(first.name, 'X');
  const shared =
    template !== first.text && prompts.every(({ name, text }) => template.replace('X', name) === text);
  if (shared)
    return `Every model got the same prompt: “${template}” where X is ${list.format(prompts.map(({ name }) => name))}. ${run.description}`;
  return `Every model got the same ${count(prompts.length)} prompts: ${prompts.map(({ text }) => `“${text}”`).join(' ')} ${run.description}`;
}

const steps: [string, string][] = [
  ['Same prompt', promptSummary()],
  [
    'Blind review',
    `Every model faces ${models.length === 2 ? 'the other' : `each of the other ${count(models.length - 1)}`} once${prompts.length === 1 ? '' : ' per prompt'}. The server shuffles A and B and keeps model identities hidden until you finish all ${matchCount} matchups.`,
  ],
  [
    'Your vote',
    'Pick A or B for the stronger edit, choose Both mid if neither works, or skip a match and come back later.',
  ],
  [
    'Win rate',
    `Each model plays ${count(matchesPerModel)} matchups per ballot. Win rate is the share of matchups won; Both mid adds a matchup for both models and a win for neither.`,
  ],
];

export function Methodology(): ReactElement {
  return (
    <section className="content method">
      <h1>Methodology</h1>
      {steps.map(([heading, text], i) => (
        <article key={heading}>
          <span>{number(i + 1)}</span>
          <h2>{heading}</h2>
          <p>{text}</p>
        </article>
      ))}
      <div className="fineprint">
        <Link href="/">
          <Icon name="back" size={16} /> Back to arena
        </Link>
      </div>
    </section>
  );
}
