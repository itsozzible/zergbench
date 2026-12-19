'use client';

import Link from 'next/link';
import { useEffect, useRef, type ReactElement } from 'react';
import { arena, useArena, type Theme } from '@/arena/store';
import { Icon } from '@/lib/icons';
import { useStage } from '@/stage/context';
import { makeMetal, type Metal } from './metal';
import { pageBackground } from './palette';

const repository = 'https://github.com/itsozzible/zergbench';
const markIcon = '/icon.svg';
const ramps: Record<Theme, string[]> = {
  light: ['000631', '071790', '203aee', '87b2ff', 'ffffff'],
  dark: ['284114', '709f16', 'caff37', 'eeffa3', 'ffffff'],
};

export function Brand(): ReactElement {
  const home = useRef<HTMLAnchorElement>(null);
  const small = useRef<HTMLCanvasElement>(null);
  const metal = useRef<Metal | null>(null);
  const theme = useArena((s) => s.theme);

  useEffect(() => {
    const link = home.current;
    const mark = small.current;
    if (!link || !mark) return;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const stamp = mark.getContext('2d');
    let size: number | undefined;
    function transfer() {
      if (!link || !mark || !stamp) return;
      size ??= Math.ceil(link.clientWidth * devicePixelRatio);
      if (mark.width !== size) mark.width = mark.height = size;
      stamp.clearRect(0, 0, size, size);
      stamp.imageSmoothingQuality = 'high';
      stamp.drawImage(canvas, 0, 0, size, size);
      mark.hidden = false;
    }
    const observer = new ResizeObserver(() => {
      size = undefined;
      if (link.clientWidth && !canvas.hidden) transfer();
    });
    observer.observe(link);
    const shine = makeMetal(canvas, transfer);
    metal.current = shine;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const reset = () => {
      shine.aim(0, 0);
    };
    motion.addEventListener('change', reset, { signal });
    document.documentElement.addEventListener('pointerleave', reset, { signal });
    window.addEventListener('blur', reset, { signal });
    window.addEventListener(
      'pointermove',
      (e) => {
        if (canvas.hidden) return;
        if (
          motion.matches ||
          e.pointerType !== 'mouse' ||
          e.clientY > 350 ||
          e.clientX > 470 ||
          document.body.classList.contains('playing') ||
          link.closest('[inert]')
        ) {
          reset();
          return;
        }
        const box = link.getBoundingClientRect();
        const x = e.clientX - box.x - box.width / 2,
          y = e.clientY - box.y - box.height / 2;
        const strength = Math.max(0, 1 - Math.hypot(x, y) / 290);
        shine.aim(0.48 * Math.tanh(x / 70) * strength, 0.55 * Math.tanh(y / 56) * strength);
      },
      { passive: true, signal },
    );
    return () => {
      lifetime.abort();
      observer.disconnect();
      shine.dispose();
      metal.current = null;
    };
  }, []);

  // Defer the reflection solve until after first paint.
  useEffect(() => {
    if (!theme) return;
    const colors = ramps[theme].map((hex) => (hex.match(/../g) ?? []).map((pair) => parseInt(pair, 16)));
    const timer = setTimeout(() => {
      void metal.current?.set(new URL(markIcon, location.href).href, colors);
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [theme]);

  return (
    <Link className="brand" href="/" aria-label="ZergBench home" ref={home}>
      <i aria-hidden="true">
        <canvas hidden ref={small}></canvas>
      </i>
    </Link>
  );
}

export function ThemeToggle(): ReactElement {
  const stage = useStage();
  const theme = useArena((s) => s.theme);
  const label = theme === 'dark' ? 'Light mode' : 'Dark mode';
  return (
    <>
      <meta name="theme-color" content={pageBackground[theme ?? 'light']} />
      <button
        id="theme"
        type="button"
        aria-label={theme ? 'Switch to ' + label.toLowerCase() : 'Toggle theme'}
        title={theme ? 'Switch to ' + label.toLowerCase() : undefined}
        onClick={() => {
          arena.toggleTheme();
          stage.recolor();
        }}
      >
        {theme && <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={20} />}
      </button>
    </>
  );
}

export function RepositoryLink(): ReactElement {
  return (
    <a
      className="repository"
      href={repository}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="GitHub (opens in a new tab)"
      title="ZergBench on GitHub"
    >
      <i aria-hidden="true"></i>
    </a>
  );
}
