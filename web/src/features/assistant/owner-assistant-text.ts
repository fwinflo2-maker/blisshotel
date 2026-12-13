/** Minuscules, sans accents ni apostrophes, pour reconnaître les questions. */
export const plain = (text: string) => text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’'-]/g, ' ');

// Mots clés des questions : une faute de frappe proche de l'un d'eux est corrigée.
const vocabulary = ['receptionniste', 'receptionnistes', 'caissier', 'caissiers', 'caissiere', 'serveur', 'serveurs', 'comptable', 'directeur', 'administrateur', 'employes', 'personnel', 'equipe', 'chambre', 'chambres', 'reservation', 'reservations', 'encaisse', 'encaissement', 'encaissements', 'depense', 'depenses', 'facture', 'factures', 'benefice', 'resultat', 'impayes', 'commission', 'commissions', 'restaurant', 'boissons', 'rapport', 'rapports', 'occupation', 'disponibles', 'clients'];

function distance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

export const correctTypos = (question: string) => plain(question).replace(/[a-z]{6,}/g, (word) =>
  vocabulary.includes(word) ? word : vocabulary.find((known) => distance(word, known) <= (known.length > 8 ? 2 : 1)) ?? word);
