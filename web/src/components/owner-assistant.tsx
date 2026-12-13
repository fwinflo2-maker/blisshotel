'use client';

// Assistant Bliss : même présentation que le robot Azi d'AZsellpro+, avec en plus
// les déplacements sur l'écran. Les réponses viennent de /api/assistant.

import Link from 'next/link';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { Globe, RotateCcw, SendHorizontal, X } from 'lucide-react';
import styles from './owner-assistant.module.css';
import { ORB_SIZE, useRoamingPosition, type Point } from './use-roaming-position';

type Entry = { role: 'user' | 'assistant'; content: string; error?: boolean };

const suggestions = ['Bilan du mois', 'Commissions du mois', 'Qui me doit de l’argent ?', 'Qui est logé ?', 'Mes réceptionnistes', 'Articles les plus vendus', 'Caisses ouvertes'];

/** Rendu minimal : **gras**, [lien](adresse), listes et paragraphes. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) out.push(text.slice(last, match.index));
    const id = `${key}-${match.index}`;
    if (match[3]) out.push(<b key={id}>{match[3]}</b>);
    else if (/^\/(?!\/)/.test(match[2])) out.push(<Link key={id} href={match[2]}>{match[1]}</Link>);
    else if (/^https:\/\/(fr\.wikipedia\.org|www\.google\.com)\//.test(match[2])) out.push(<a key={id} href={match[2]} target="_blank" rel="noopener noreferrer">{match[1]}</a>);
    else out.push(match[1]);
    last = pattern.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const marker = /^\s*([-*•]|\d+[.)])\s+/;

function Rich({ text }: { text: string }) {
  return <>{text.split(/\n{2,}/).map((block, blockIndex) => {
    const lines = block.split('\n').filter((line) => line.trim());
    if (lines.length && lines.every((line) => marker.test(line))) {
      const items = lines.map((line, index) => <li key={index}>{inline(line.replace(marker, ''), `${blockIndex}-${index}`)}</li>);
      return /^\s*\d/.test(lines[0]) ? <ol key={blockIndex}>{items}</ol> : <ul key={blockIndex}>{items}</ul>;
    }
    return <p key={blockIndex}>{lines.map((line, index) => <Fragment key={index}>{index > 0 && <br />}{inline(line, `${blockIndex}-${index}`)}</Fragment>)}</p>;
  })}</>;
}

function RobotFace({ talking = false }: { talking?: boolean }) {
  return <svg viewBox="0 0 64 64" className={`${styles.bot} ${talking ? styles.talking : ''}`} aria-hidden="true">
    <line x1="32" y1="6" x2="32" y2="14" className={styles.antenna} />
    <circle cx="32" cy="5" r="3.2" className={styles.bulb} />
    <rect x="10" y="14" width="44" height="34" rx="12" className={styles.head} />
    <rect x="16" y="21" width="32" height="18" rx="8" className={styles.screen} />
    <g className={styles.eyes}><ellipse cx="25" cy="29" rx="3.4" ry="3.8" /><ellipse cx="39" cy="29" rx="3.4" ry="3.8" /></g>
    <path d="M26 35 Q32 39 38 35" className={styles.mouth} />
    <rect x="5" y="26" width="5" height="11" rx="2.5" className={styles.ear} />
    <rect x="54" y="26" width="5" height="11" rx="2.5" className={styles.ear} />
    <rect x="22" y="48" width="20" height="9" rx="4" className={styles.ear} />
  </svg>;
}

/** Ouvre le panneau du côté où il y a de la place, près du robot. */
function panelPlace(orb: Point) {
  const width = Math.min(380, window.innerWidth - 24);
  const height = Math.min(540, window.innerHeight - 24);
  const beside = orb.x + ORB_SIZE / 2 > window.innerWidth / 2 ? orb.x - width - 12 : orb.x + ORB_SIZE + 12;
  return {
    left: Math.min(Math.max(beside, 12), window.innerWidth - width - 12),
    top: Math.min(Math.max(orb.y + ORB_SIZE - height, 12), window.innerHeight - height - 12),
  };
}


export default function OwnerAssistant({ userId, name }: { userId: string; name: string }) {
  const [opened, setOpened] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  const [web, setWeb] = useState(false);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState(false);
  const [hovered, setHovered] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  const { ref, position, dragging, handlers, isClick } = useRoamingPosition(opened || hovered || hint);
  const store = `bliss-assistant-history-${userId}`;
  const firstName = name.split(/\s+/)[0] || name;

  useEffect(() => {
    const restore = window.setTimeout(() => {
      try {
        const saved = sessionStorage.getItem(store);
        if (saved) setEntries(JSON.parse(saved) as Entry[]);
      } catch { /* historique illisible : on repart de zéro */ }
      restored.current = true;
    }, 0);
    let dismiss = 0;
    const invite = localStorage.getItem('bliss-assistant-seen') ? 0 : window.setTimeout(() => {
      setHint(true);
      dismiss = window.setTimeout(() => setHint(false), 10_000);
    }, 2500);
    return () => { window.clearTimeout(restore); window.clearTimeout(invite); window.clearTimeout(dismiss); };
  }, [store]);

  useEffect(() => {
    if (restored.current) sessionStorage.setItem(store, JSON.stringify(entries.slice(-30)));
    end.current?.scrollIntoView({ block: 'end' });
  }, [entries, busy, opened, store]);

  function open() {
    setHovered(false);
    setHint(false);
    setOpened(true);
    localStorage.setItem('bliss-assistant-seen', '1');
  }

  async function ask(question: string) {
    const content = question.trim();
    if (!content || busy) return;
    const next: Entry[] = [...entries.filter((entry) => !entry.error), { role: 'user', content }];
    setEntries(next);
    setText('');
    setBusy(true);
    try {
      const response = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: next.slice(-12).map((entry) => ({ role: entry.role, content: entry.content })), web }),
      });
      const data = await response.json().catch(() => ({})) as { reply?: string; error?: string };
      setEntries((current) => [...current, data.reply
        ? { role: 'assistant', content: data.reply }
        : { role: 'assistant', content: data.error ?? 'Je n’arrive pas à répondre pour le moment.', error: true }]);
    } catch {
      setEntries((current) => [...current, { role: 'assistant', content: 'Connexion impossible. Vérifiez votre accès internet.', error: true }]);
    } finally {
      setBusy(false);
    }
  }

  // La position dépend de l'écran : rien à afficher avant de l'avoir mesurée.
  if (!position) return null;

  if (!opened) {
    const onRight = position.x + ORB_SIZE / 2 > window.innerWidth / 2;
    return <>
      {hint && <button type="button" className={styles.hint} style={{ top: Math.max(position.y - 44, 8), ...(onRight ? { right: window.innerWidth - position.x - ORB_SIZE } : { left: position.x }) }} onClick={open}>Besoin d’aide ? Je suis là 👋</button>}
      <button
        ref={ref}
        type="button"
        className={`${styles.orb} ${dragging ? styles.dragging : ''}`}
        style={{ transform: `translate3d(${position.x}px, ${position.y}px, 0)` }}
        onClick={() => { if (isClick()) open(); }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        aria-label="Ouvrir l’assistant (glisser ou flèches pour le déplacer)"
        title="Cliquez pour me parler, glissez pour me déplacer"
        {...handlers}
      ><span className={styles.fab}><RobotFace talking={busy} /><span className={styles.name}>Bliss</span></span></button>
    </>;
  }

  return <section className={styles.panel} style={panelPlace(position)} role="dialog" aria-label="Assistant Bliss" onKeyDown={(event) => { if (event.key === 'Escape') setOpened(false); }}>
    <header className={styles.header}>
      <RobotFace talking={busy} />
      <div><b>Bliss</b><small>{busy ? 'réfléchit…' : 'Votre assistant Bliss Hotel'}</small></div>
      <button type="button" className={styles.icon} onClick={() => setEntries([])} title="Nouvelle conversation" aria-label="Nouvelle conversation"><RotateCcw size={15} /></button>
      <button type="button" className={styles.icon} onClick={() => setOpened(false)} aria-label="Fermer"><X size={16} /></button>
    </header>
    <div className={styles.thread} role="log">
      {entries.length === 0 && <div className={`${styles.msg} ${styles.reply}`}><p>Bonjour {firstName} ! Je suis <b>Bliss</b>. Je réponds sur vos comptes, vos chambres, vos clients, le bar et l’équipe, je vous guide dans le logiciel et je peux chercher sur internet.</p></div>}
      {entries.map((entry, index) => <div key={index} className={`${styles.msg} ${entry.role === 'user' ? styles.own : styles.reply} ${entry.error ? styles.error : ''}`}>
        {entry.role === 'user' ? <p>{entry.content}</p> : <Rich text={entry.content} />}
      </div>)}
      {busy && <div className={`${styles.msg} ${styles.reply} ${styles.typing}`} aria-label="Je cherche"><i /><i /><i /></div>}
      {entries.length === 0 && <div className={styles.suggest}>{suggestions.map((suggestion) => <button key={suggestion} type="button" onClick={() => void ask(suggestion)}>{suggestion}</button>)}</div>}
      <div ref={end} />
    </div>
    <form className={styles.input} onSubmit={(event) => { event.preventDefault(); void ask(text); }}>
      <button type="button" className={`${styles.web} ${web ? styles.webOn : ''}`} onClick={() => setWeb((value) => !value)} title={web ? 'Recherche internet activée (encyclopédie)' : 'Activer la recherche internet (encyclopédie)'} aria-label="Recherche internet" aria-pressed={web}><Globe size={15} /></button>
      <textarea autoFocus rows={1} aria-label="Votre question" value={text} maxLength={300} placeholder={web ? 'Question (recherche internet)…' : 'Posez votre question…'} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void ask(text); } }} />
      <button type="submit" className={styles.send} disabled={!text.trim() || busy} aria-label="Envoyer"><SendHorizontal size={15} /></button>
    </form>
  </section>;
}
