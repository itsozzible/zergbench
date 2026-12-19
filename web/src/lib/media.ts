export const mediaBase = (process.env.NEXT_PUBLIC_MEDIA_BASE || '/media').replace(/\/+$/, '');

export const mediaOrigin = /^https?:\/\//.test(mediaBase) ? new URL(mediaBase).origin : null;

type Extension = 'webp' | 'mp4';

export const clipPath = (runId: string, clip: string, extension: Extension): string =>
  `${runId}/${clip}.${extension}`;

export const clipUrl = (runId: string, clip: string, extension: Extension): string =>
  `${mediaBase}/${clipPath(runId, clip, extension)}`;
