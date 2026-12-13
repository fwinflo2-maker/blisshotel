'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { calendarDays, formatFrenchDate, parseFrenchDate, shiftMonth } from './date-input-format';
import styles from './date-input.module.css';

type Props = {
  value: string;
  onChange: (event: { target: { value: string } }) => void;
  min?: string;
  max?: string;
  required?: boolean;
};

const weekDays = ['lu', 'ma', 'me', 'je', 've', 'sa', 'di'];
const monthLabel = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayLabel = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeZone: 'UTC' });

/**
 * Remplace `<input type="date">`, dont la langue suit le navigateur et non la page.
 * La valeur reste au format ISO (AAAA-MM-JJ) ; l’affichage est toujours JJ/MM/AAAA.
 * Rend un fragment pour que les sélecteurs CSS `label > input` continuent de s’appliquer.
 */
export function DateInput({ value, onChange, min, max, required }: Props) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState(() => formatFrenchDate(value));
  const [synced, setSynced] = useState(value);
  const [month, setMonth] = useState('');

  if (synced !== value) {
    setSynced(value);
    if (value || parseFrenchDate(draft)) setDraft(formatFrenchDate(value));
  }

  const allowed = (iso: string) => (!min || iso >= min) && (!max || iso <= max);

  useEffect(() => {
    const iso = parseFrenchDate(draft);
    let message = '';
    if (draft && !iso) message = 'Saisissez une date au format JJ/MM/AAAA.';
    else if (iso && min && iso < min) message = `La date doit être le ${formatFrenchDate(min)} ou après.`;
    else if (iso && max && iso > max) message = `La date doit être le ${formatFrenchDate(max)} ou avant.`;
    inputRef.current?.setCustomValidity(message);
  }, [draft, min, max]);

  function open() {
    const popover = popoverRef.current;
    const input = inputRef.current;
    if (!popover || !input || popover.matches(':popover-open')) return;
    setMonth((value || new Date().toLocaleDateString('en-CA')).slice(0, 7));
    popover.showPopover();
    const rect = input.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = popover;
    const below = rect.bottom + 4;
    popover.style.top = `${below + height <= window.innerHeight ? below : Math.max(8, rect.top - height - 4)}px`;
    popover.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
  }

  function type(text: string) {
    setDraft(text);
    const iso = parseFrenchDate(text);
    const next = iso && allowed(iso) ? iso : '';
    if (next !== value) {
      setSynced(next);
      onChange({ target: { value: next } });
    }
  }

  function pick(iso: string) {
    popoverRef.current?.hidePopover();
    setDraft(formatFrenchDate(iso));
    setSynced(iso);
    onChange({ target: { value: iso } });
  }

  return (
    <>
      <input
        ref={inputRef}
        className={styles.input}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder="JJ/MM/AAAA"
        value={draft}
        required={required}
        aria-haspopup="dialog"
        onClick={open}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') { event.preventDefault(); open(); }
          if (event.key === 'Tab') popoverRef.current?.hidePopover();
        }}
        onChange={(event) => type(event.target.value)}
      />
      <div ref={popoverRef} id={id} popover="auto" role="dialog" aria-label="Choisir une date" className={styles.calendar}>
        {month && (
          <>
            <div className={styles.header}>
              <button type="button" aria-label="Année précédente" onClick={() => setMonth(shiftMonth(month, -12))}>«</button>
              <button type="button" aria-label="Mois précédent" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
              <strong aria-live="polite">{monthLabel.format(new Date(`${month}-01T00:00:00Z`))}</strong>
              <button type="button" aria-label="Mois suivant" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
              <button type="button" aria-label="Année suivante" onClick={() => setMonth(shiftMonth(month, 12))}>»</button>
            </div>
            <div className={styles.grid}>
              {weekDays.map((day) => <abbr key={day}>{day}</abbr>)}
              {calendarDays(month).map((iso, index) => iso ? (
                <button
                  key={iso}
                  type="button"
                  disabled={!allowed(iso)}
                  aria-pressed={iso === value}
                  aria-label={dayLabel.format(new Date(`${iso}T00:00:00Z`))}
                  onClick={() => pick(iso)}
                >
                  {Number(iso.slice(8))}
                </button>
              ) : <i key={`empty-${index}`} />)}
            </div>
          </>
        )}
      </div>
    </>
  );
}
