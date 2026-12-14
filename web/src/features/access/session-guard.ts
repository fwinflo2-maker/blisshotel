export const SESSION_USER_HEADER = 'x-bliss-user';

/**
 * Le navigateur ne garde qu'une session : si un autre compte se connecte dans un autre onglet,
 * cet écran ne doit ni afficher ses données ni agir en son nom. Chaque appel API annonce le
 * compte affiché ; le serveur refuse en cas d'écart et la page est rechargée.
 */
export function guardSessionUser(userId: string) {
  const original = window.fetch;
  window.fetch = async (input, init) => {
    if (typeof input !== 'string' || !input.startsWith('/api/')) return original(input, init);
    const headers = new Headers(init?.headers);
    headers.set(SESSION_USER_HEADER, userId);
    const response = await original(input, { ...init, headers });
    if (response.status === 401) window.location.reload();
    return response;
  };
  return () => { window.fetch = original; };
}
