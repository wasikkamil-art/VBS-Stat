// Suma z kart paliwowych → Koszty i arkusz Total_26 (user, 16.12.2026: „trafia do paliwo i trafia do
// kosztów, ale trzeba będzie sumować z tankpoolem i E100”). Jedna kwota na auto i miesiąc, ze WSZYSTKICH kart.
//
// Podział jak w arkuszu (decyzja usera 3.08.2026): „Paliwo” = sam diesel, AdBlue osobno w „inne” z notatką.
// Nigdy nie wpisujemy drugi raz tego, co już jest w Kosztach (np. z importu z Excela): liczy się tylko
// brakująca różnica, a gdy w Kosztach jest WIĘCEJ niż na kartach — nic nie dopisujemy, tylko pokazujemy.
import { kosztEur } from "./kosztEur.js";

const gr = n => Math.round((Number(n) || 0) * 100) / 100;
const pl = n => gr(n).toFixed(2).replace(".", ",");
const TOLERANCJA = 1;   // € — drobne różnice zaokrągleń/kursu nie są „brakiem”
// Paliwo płacone poza kartami (BLIK, gotówka) — prawdziwy koszt, ale żadna karta go nie pokaże.
const pozaKartami = c => /poza kart/i.test(c?.note || "");
// „inne” z miesięcznego importu arkusza zawiera AdBlue, choć opis brzmi tylko „Import Total_26 2026-10”.
const inneZArkusza = c => c?.category === "inne" && /^import total_26/i.test(c?.note || "");
export const toAdblue = c => c?.category === "adblue" || (c?.category === "inne" && /ad\s?blue/i.test(c?.note || ""));

export function ostatniDzien(miesiac) {
  const [r, m] = miesiac.split("-").map(Number);
  return `${miesiac}-${String(new Date(Date.UTC(r, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

/**
 * Co trzeba dopisać do Kosztów za `miesiac`. `txs` = tankowania miesiąca, `costs` = wszystkie koszty.
 * Zwraca wiersze per auto: { vid, on, adblue, stan: "nowe"|"brakuje"|"wpisane"|"sprawdz", doWpisania: [...] }.
 */
export function planKosztowPaliwa({ txs, costs, miesiac }) {
  const auta = new Map();
  for (const t of txs) {
    if (!auta.has(t.vehicleId)) auta.set(t.vehicleId, { on: { e: 0, l: 0, karty: new Set() }, adblue: { e: 0, l: 0, karty: new Set() } });
    const k = auta.get(t.vehicleId)[t.product === "adblue" ? "adblue" : "on"];
    k.e += t.netEUR || 0; k.l += t.liters || 0; k.karty.add(t.card);
  }
  return [...auta].map(([vid, a]) => {
    const wMiesiacu = costs.filter(c => c.vehicleId === vid && String(c.date || "").slice(0, 7) === miesiac);
    const suma = warunek => gr(wMiesiacu.filter(warunek).reduce((s, c) => s + kosztEur(c), 0));
    const ma = { on: gr(a.on.e), adblue: gr(a.adblue.e) };
    const poza = suma(c => c.category === "paliwo" && pozaKartami(c));
    const jest = { on: suma(c => c.category === "paliwo" && !pozaKartami(c)), adblue: suma(toAdblue) };
    const zArkusza = suma(c => inneZArkusza(c) && !toAdblue(c));
    let niejasne = false;
    if (!jest.adblue && zArkusza && ma.adblue) {
      // Pozycja „inne” mieści AdBlue (bywa większa o parking itp.) → wpisany. Mniejsza → nie zgadujemy.
      if (zArkusza >= ma.adblue - TOLERANCJA) jest.adblue = ma.adblue; else niejasne = true;
    }
    const wiersz = { vid, on: { kwota: ma.on, litry: gr(a.on.l), wKosztach: jest.on, poza },
      adblue: { kwota: ma.adblue, litry: gr(a.adblue.l), wKosztach: jest.adblue }, doWpisania: [] };
    // Za dużo w Kosztach: albo AdBlue wpisany razem z dieslem, albo brakuje raportu którejś karty.
    if (niejasne || jest.on > ma.on + TOLERANCJA || jest.adblue > ma.adblue + TOLERANCJA) return { ...wiersz, stan: "sprawdz" };
    for (const p of ["on", "adblue"]) {
      const brak = gr(ma[p] - jest[p]);
      if (brak > (jest[p] ? TOLERANCJA : 0)) {
        wiersz.doWpisania.push({ produkt: p, kwota: brak, bylo: jest[p], przed: gr(jest[p] + (p === "on" ? poza : 0)), litry: jest[p] ? null : gr(a[p].l), karty: [...a[p].karty].sort() });
      }
    }
    const cos = wiersz.doWpisania.length > 0;
    return { ...wiersz, stan: !cos ? "wpisane" : jest.on || jest.adblue ? "brakuje" : "nowe" };
  }).sort((x, y) => y.on.kwota - x.on.kwota);
}

/** Karty, które były w poprzednim miesiącu, a w tym nie mają żadnej transakcji — zwykle niewgrany raport. */
export function brakujaceKarty(txs, txsPoprzedni) {
  const teraz = new Set(txs.map(t => t.card));
  return [...new Set(txsPoprzedni.map(t => t.card))].filter(k => !teraz.has(k)).sort();
}

/** Dokumenty kosztów do zapisu. Id wynika z auta, miesiąca i kwoty już wpisanej — podwójny klik nie zrobi duplikatu. */
export function rekordyKosztow(plan, { miesiac, nazwaKarty = k => k, dodal = "", teraz }) {
  return plan.flatMap(w => w.doWpisania.map(d => {
    const karty = d.karty.map(nazwaKarty).join(", ");
    const opis = d.produkt === "adblue"
      ? `AdBlue: ${pl(d.kwota)} €${d.litry ? ` · ${pl(d.litry)} L · ${(d.kwota / d.litry).toFixed(3).replace(".", ",")} €/L` : ""}`
      : `Paliwo z kart${d.litry ? ` · ${pl(d.litry)} L` : ""}`;
    return {
      id: `karty-${w.vid}-${miesiac}-${d.produkt}-${Math.round(d.bylo * 100)}`,
      vehicleId: w.vid, category: d.produkt === "adblue" ? "inne" : "paliwo",
      currency: "EUR", amountEUR: d.kwota, amountPLN: null, date: ostatniDzien(miesiac),
      note: `${opis} · ${karty}${d.bylo ? ` · dopłata do ${pl(d.bylo)} €` : ""}`,
      ...(d.produkt === "on" && d.litry ? { liters: d.litry } : {}),
      zrodlo: "karty", produkt: d.produkt, wKosztachPrzed: d.przed, arkusz: false, dodal, dodano: teraz,
    };
  }));
}
