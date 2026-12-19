type ElementType<T extends Element> = abstract new (...args: never[]) => T;

export function $(selector: string): HTMLElement;
export function $<T extends Element>(selector: string, type: ElementType<T>): T;
export function $(selector: string, type: ElementType<Element> = HTMLElement): Element {
  const element = document.querySelector(selector);
  if (!(element instanceof type)) throw new Error(`Missing ${selector}`);
  return element;
}

export const targetOf = (event: Event): Element => event.target as Element;
