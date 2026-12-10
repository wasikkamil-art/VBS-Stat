// Jedna definicja „ile ten koszt wynosi w euro" dla całej aplikacji — lista Kosztów,
// Rentowność i Ranking liczyły to trzema różnymi wzorami (audyt 2026-12, W35):
// Ranking brał wartość bezwzględną, więc korekta ujemna (zwrot, nota) ZWIĘKSZAŁA koszt
// i zysk auta różnił się między zakładkami.
//
// Zasady:
//  - kwota w euro zapisana przy koszcie jest prawdą (policzona kursem NBP z dnia kosztu),
//  - znak zostaje: korekta ujemna zmniejsza koszt,
//  - koszt wyłącznie w złotych (stary import bez kwoty EUR) przeliczamy kursem awaryjnym
//    tylko wtedy, gdy wywołujący go poda; bez kursu zwracamy 0, a nie zgadujemy.

export function kosztEur(c, kursAwaryjny = null) {
  const eur = parseFloat(c?.amountEUR);
  if (Number.isFinite(eur) && eur !== 0) return eur;
  const pln = parseFloat(c?.amountPLN);
  if (Number.isFinite(pln) && pln !== 0 && kursAwaryjny > 0) return pln / kursAwaryjny;
  return 0;
}

/**
 * Przeliczenie pary kwot kosztu kursem EUR z dnia kosztu. `waluta` mówi, która kwota
 * jest wpisana przez człowieka; druga jest pochodna. Bez kursu pochodna zostaje pusta —
 * lepiej brak liczby niż liczba policzona byle czym.
 */
export function przeliczKwoty({ waluta, amountPLN, amountEUR }, kursEur) {
  const liczba = (x) => { const n = parseFloat(String(x ?? "").replace(",", ".")); return Number.isFinite(n) ? n : null; };
  const ok = kursEur > 0;
  if (waluta === "PLN") {
    const pln = liczba(amountPLN);
    return { amountPLN: amountPLN ?? "", amountEUR: pln != null && ok ? (pln / kursEur).toFixed(2) : "" };
  }
  const eur = liczba(amountEUR);
  return { amountEUR: amountEUR ?? "", amountPLN: eur != null && ok ? (eur * kursEur).toFixed(2) : "" };
}
