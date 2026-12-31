// Lata do wyboru w filtrach, z rokiem PRZYSZŁYM, gdy są już w nim dane.
// Powód (31.12.2026): spedytor dodał fracht z załadunkiem 04.01.2027 i nie dało się go zobaczyć,
// bo przyciski kończyły się na bieżącym roku.

export const PIERWSZY_ROK = 2024;

/** Najdalszy rok występujący w datach „RRRR-MM-DD” (puste i błędne pomijamy). */
export function najdalszyRok(daty) {
  let max = 0;
  for (const d of daty || []) {
    const m = /^(20\d\d)-\d\d/.exec(String(d || ""));
    if (m && Number(m[1]) > max) max = Number(m[1]);
  }
  return max;
}

/** Lata malejąco: od najdalszego roku z danych (nie wcześniej niż bieżący) do pierwszego roku. */
export function lataZDanych(daty, teraz = new Date()) {
  const biezacy = teraz.getFullYear();
  const gora = Math.max(biezacy, najdalszyRok(daty));
  const lata = [];
  for (let y = gora; y >= PIERWSZY_ROK; y--) lata.push(y);
  return lata;
}

/** Lata późniejsze niż bieżący, w których są dane — rosnąco. */
export function lataPrzyszle(daty, teraz = new Date()) {
  const biezacy = teraz.getFullYear();
  const lata = [];
  for (let y = biezacy + 1; y <= najdalszyRok(daty); y++) lata.push(y);
  return lata;
}
