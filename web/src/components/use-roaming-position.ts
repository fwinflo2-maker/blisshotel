'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react';

export type Point = { x: number; y: number };

export const ORB_SIZE = 58;
const MARGIN = 16;
const IDLE_BEFORE_PATROL = 25_000;
const REST_AFTER_DRAG = 120_000;
const STORAGE_KEY = 'bliss-assistant-position';
const INTERACTIVE = 'a[href],button,input,select,textarea,label,summary,[role="button"],[role="tab"],[contenteditable="true"]';

const clamp = (point: Point): Point => ({
  x: Math.min(Math.max(point.x, MARGIN), window.innerWidth - ORB_SIZE - MARGIN),
  y: Math.min(Math.max(point.y, MARGIN), window.innerHeight - ORB_SIZE - MARGIN),
});

/** Vrai si le robot, posé là, ne masque aucun bouton, lien ou champ. */
function isFree(point: Point, self: Element | null) {
  const probes = [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]];
  return probes.every(([dx, dy]) => document
    .elementsFromPoint(point.x + ORB_SIZE * dx, point.y + ORB_SIZE * dy)
    .every((element) => self?.contains(element) || !element.closest(INTERACTIVE)));
}

/** Emplacements de repos : le long des bords, jamais au milieu de l'écran. */
function edgeSpots(): Point[] {
  const right = window.innerWidth - ORB_SIZE - MARGIN;
  const bottom = window.innerHeight - ORB_SIZE - MARGIN;
  return [1, 0.82, 0.64, 0.46].flatMap((ratio) => [{ x: right, y: bottom * ratio }, { x: MARGIN, y: bottom * ratio }])
    .concat([0.8, 0.6, 0.4, 0.2].map((ratio) => ({ x: right * ratio, y: bottom })))
    .map(clamp);
}

/**
 * Position du robot : déplaçable à la souris, au doigt ou aux flèches du clavier ;
 * il se pousse quand il masque une commande et change parfois de place quand
 * l'utilisateur est inactif. `paused` le fige (panneau ouvert, survol).
 */
export function useRoamingPosition(paused: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<Point | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ offset: Point; start: Point; moved: boolean; last: Point } | null>(null);
  const justDragged = useRef(false);
  const restUntil = useRef(0);
  const lastActivity = useRef(0);

  const remember = (point: Point) => {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(point)); } catch { /* stockage indisponible : la position n'est pas retenue */ }
  };

  useEffect(() => {
    let stored: Point | null = null;
    try { stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null') as Point | null; } catch { stored = null; }
    const frame = window.requestAnimationFrame(() => setPosition(clamp(stored ?? { x: window.innerWidth, y: window.innerHeight })));
    const onResize = () => setPosition((current) => current && clamp(current));
    window.addEventListener('resize', onResize);
    return () => { window.cancelAnimationFrame(frame); window.removeEventListener('resize', onResize); };
  }, []);

  const moveToFreeSpot = useCallback((patrol: boolean) => {
    setPosition((current) => {
      if (!current || drag.current) return current;
      if (!patrol && isFree(current, ref.current)) return current;
      const free = edgeSpots().filter((spot) => Math.hypot(spot.x - current.x, spot.y - current.y) > ORB_SIZE && isFree(spot, ref.current));
      if (!free.length) return current;
      // Pour se pousser : au plus près. En balade : un voisin au hasard.
      free.sort((a, b) => Math.hypot(a.x - current.x, a.y - current.y) - Math.hypot(b.x - current.x, b.y - current.y));
      return patrol ? free[Math.floor(Math.random() * Math.min(3, free.length))] : free[0];
    });
  }, []);

  useEffect(() => {
    if (paused) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    lastActivity.current = Date.now();
    let settle = 0;
    const onActivity = () => {
      lastActivity.current = Date.now();
      window.clearTimeout(settle);
      settle = window.setTimeout(() => moveToFreeSpot(false), 600);
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'focusin', 'scroll'] as const;
    events.forEach((name) => window.addEventListener(name, onActivity, { capture: true, passive: true }));
    const patrol = window.setInterval(() => {
      const now = Date.now();
      if (calm || document.hidden || now < restUntil.current || now - lastActivity.current < IDLE_BEFORE_PATROL) return;
      moveToFreeSpot(true);
      lastActivity.current = now;
    }, 5000);
    settle = window.setTimeout(() => moveToFreeSpot(false), 1200);
    return () => {
      events.forEach((name) => window.removeEventListener(name, onActivity, { capture: true }));
      window.clearInterval(patrol);
      window.clearTimeout(settle);
    };
  }, [paused, moveToFreeSpot]);

  const handlers = {
    onPointerDown(event: ReactPointerEvent<HTMLButtonElement>) {
      if (!position || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const box = event.currentTarget.getBoundingClientRect();
      justDragged.current = false;
      drag.current = { offset: { x: event.clientX - box.left, y: event.clientY - box.top }, start: { x: event.clientX, y: event.clientY }, moved: false, last: position };
    },
    onPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
      const state = drag.current;
      if (!state) return;
      if (!state.moved && Math.hypot(event.clientX - state.start.x, event.clientY - state.start.y) < 6) return;
      state.moved = true;
      state.last = clamp({ x: event.clientX - state.offset.x, y: event.clientY - state.offset.y });
      setDragging(true);
      setPosition(state.last);
    },
    onPointerUp() {
      const state = drag.current;
      drag.current = null;
      setDragging(false);
      if (!state?.moved) return;
      justDragged.current = true;
      restUntil.current = Date.now() + REST_AFTER_DRAG;
      remember(state.last);
    },
    onPointerCancel() {
      drag.current = null;
      setDragging(false);
    },
    onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
      const step: Record<string, Point> = { ArrowLeft: { x: -32, y: 0 }, ArrowRight: { x: 32, y: 0 }, ArrowUp: { x: 0, y: -32 }, ArrowDown: { x: 0, y: 32 } };
      const move = step[event.key];
      if (!move || !position) return;
      event.preventDefault();
      const next = clamp({ x: position.x + move.x, y: position.y + move.y });
      restUntil.current = Date.now() + REST_AFTER_DRAG;
      setPosition(next);
      remember(next);
    },
  };

  /** À appeler au clic : faux si ce « clic » terminait un déplacement. */
  const isClick = () => {
    const dragged = justDragged.current;
    justDragged.current = false;
    return !dragged;
  };

  return { ref, position, dragging, handlers, isClick };
}
