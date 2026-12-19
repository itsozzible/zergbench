export interface Model {
  id: string;
  name: string;
  logo: string;
}

export const registry: readonly Model[] = [
  { id: 'claude-opus-5-5', name: 'Opus 5.5', logo: 'claude-color' },
  { id: 'claude-fable-5-2', name: 'Fable 5.2', logo: 'claude-color' },
  { id: 'gpt-6.3-astra', name: 'GPT 6.3 Astra', logo: 'openai' },
  { id: 'gpt-6.2-sol', name: 'GPT 6.2 Sol', logo: 'openai' },
  { id: 'gemini-4-neon', name: 'Gemini Neon', logo: 'gemini-color' },
];
