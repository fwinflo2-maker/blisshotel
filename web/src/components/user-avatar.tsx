'use client';

import { useState } from 'react';

/** Photo de profil avec initiale de repli si aucune image n'est définie. */
export default function UserAvatar({ userId, name, size = 34 }: { userId: string; name: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const style = { width: size, height: size, borderRadius: '50%', objectFit: 'cover' as const, flexShrink: 0 };
  if (failed) {
    return <span style={{ ...style, display: 'inline-grid', placeItems: 'center', background: '#e3edf7', color: '#2f6da3', fontWeight: 800, fontSize: size * 0.42 }}>{name.slice(0, 1).toUpperCase()}</span>;
  }
  const src = userId === 'me' ? '/api/users/me/avatar' : `/api/avatar/${encodeURIComponent(userId)}`;
  return <img src={src} alt={`Photo de ${name}`} style={style} onError={() => setFailed(true)} />;
}
