'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, FileUp, ScanLine } from 'lucide-react';
import styles from './id-scan-capture.module.css';

type Props = {
  file: File | null;
  onChange: (file: File | null) => void;
  existingName?: string | null;
  emptyHint?: string;
};

function ScannerDialog({ onCapture, close }: { onCapture: (file: File) => void; close: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    async function start() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 2048 } }, audio: false });
        if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return; }
        streamRef.current = stream;
        const video = videoRef.current;
        if (video) { video.srcObject = stream; await video.play().catch(() => undefined); }
      } catch {
        setError('Caméra inaccessible. Autorisez l’accès dans le navigateur ou utilisez « Choisir un fichier » (scannez d’abord avec le logiciel de votre scanner).');
      }
    }
    void start();
    return () => { cancelled = true; streamRef.current?.getTracks().forEach((track) => track.stop()); };
  }, []);

  const capture = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) return;
      onCapture(new File([blob], `piece-identite-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      close();
    }, 'image/jpeg', 0.92);
  }, [onCapture, close]);

  return <div className={styles.backdrop} role="dialog" aria-modal="true" aria-label="Scanner la pièce d’identité">
    <div className={styles.dialog}>
      <div className={styles.dialogHead}><strong>Scanner la pièce d’identité</strong><button type="button" onClick={close}>Fermer</button></div>
      {error ? <p className={styles.dialogError}>{error}</p> : <video ref={videoRef} className={styles.video} playsInline muted />}
      {!error && <div className={styles.dialogActions}><button type="button" className={styles.primary} onClick={capture}><Camera size={15} />Capturer</button></div>}
    </div>
  </div>;
}

export default function IdScanCapture({ file, onChange, existingName, emptyHint }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const acceptFile = useCallback((candidate: File | null | undefined) => {
    if (candidate) onChange(candidate);
  }, [onChange]);

  const status = file
    ? `Fichier sélectionné : ${file.name}`
    : existingName
      ? `Scan déjà enregistré : ${existingName}`
      : (emptyHint ?? 'Photo ou scan · JPEG, PNG, WebP ou PDF · 5 Mo max.');

  return <div className={styles.wrap}>
    <div
      className={`${styles.dropzone}${dragOver ? ` ${styles.dragOver}` : ''}`}
      onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => { event.preventDefault(); setDragOver(false); acceptFile(event.dataTransfer.files?.[0]); }}
    >
      <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp,application/pdf" className={styles.fileInput} onChange={(event) => { acceptFile(event.target.files?.[0]); event.target.value = ''; }} />
      <div className={styles.dropzoneInner}>
        <ScanLine size={20} />
        <div><strong>Glissez un scan ici ou choisissez la source</strong><span>Fonctionne avec tout scanner via « scan vers fichier », appareil photo ou PDF.</span></div>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} onClick={() => inputRef.current?.click()}><FileUp size={15} />Choisir un fichier</button>
        <button type="button" className={styles.primary} onClick={() => setCameraOpen(true)}><Camera size={15} />Scanner avec la caméra</button>
      </div>
    </div>
    <small className={styles.hint}>{status}</small>
    {cameraOpen && <ScannerDialog onCapture={(captured) => onChange(captured)} close={() => setCameraOpen(false)} />}
  </div>;
}
