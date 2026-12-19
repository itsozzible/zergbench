import Image from 'next/image';
import type { ReactElement } from 'react';
import { models, type Rate } from './scoring';

export function ModelTable({ label, rows }: { label: string; rows: readonly Rate[] }): ReactElement {
  return (
    <table aria-label={label}>
      <thead>
        <tr>
          <th scope="col">Model</th>
          <th scope="col">Win rate</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const model = models.find(({ id }) => id === row.id);
          if (!model) throw new Error(`Unknown model ${row.id}`);
          return (
            <tr key={row.id}>
              <th scope="row">
                <span>
                  <Image
                    src={`/logos/${model.logo}.svg`}
                    className={`logo-${model.logo}`}
                    alt=""
                    width={27}
                    height={27}
                    unoptimized
                  />
                  {model.name}
                </span>
              </th>
              <td>{row.winRate === null ? '—' : `${row.winRate}%`}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
