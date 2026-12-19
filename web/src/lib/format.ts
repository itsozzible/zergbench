export const number = (n: number): string => String(n).padStart(2, '0');

export const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${number(Math.floor(seconds % 60))}`;

const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
export const count = (n: number): string => words[n] ?? n.toLocaleString('en-US');
