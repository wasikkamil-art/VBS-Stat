// Liczenie Rentowności — czysta logika, bez Reacta i Firebase (audyt zakładki 2026-12-17).
// Wcześniej siedziało w App.jsx i ten sam zysk roczny liczyły trzy miejsca trzema sposobami.
import { kosztEur } from "./kosztEur.js";

// Kategoria z Kosztów → pozycja w Rentowności. Nieznana kategoria idzie do „inne", nigdy nie ginie.
export const KAT_NA_POZYCJE = {
  paliwo: "paliwo", leasing: "leasing", wyplata: "wyplata", zus: "zus",
  naprawa: "serwis", serwis: "serwis",
  ubezpieczenie: "polisa", polisa: "polisa",
  oplaty: "etoll", etoll: "etoll", myto: "etoll", nego: "nego", telepass: "telepass",
  hotele: "hotele", mandaty: "mandaty", slickshift: "slickshift", telefon: "telefon",
  uruchomienie: "uruchomienie", imi: "imi", ocpd: "ocpd", przyczepa: "inne", inne: "inne",
};

/** Pozycja Rentowności dla kosztu. Nego ma w Kosztach kategorię „oplaty" i poznajemy je po notatce. */
export function pozycjaKosztu(c) {
  if (c?.category === "oplaty" && /\bnego\b/i.test(c.note || "")) return "nego";
  return KAT_NA_POZYCJE[c?.category] || "inne";
}

export const PIERWSZY_ROK_DANYCH = 2024;
/** Lata do wyboru: od pierwszego roku danych do bieżącego. */
export function lataAplikacji(teraz = new Date()) {
  const lata = [];
  for (let y = PIERWSZY_ROK_DANYCH; y <= Math.max(teraz.getFullYear(), PIERWSZY_ROK_DANYCH); y++) lata.push(y);
  return lata;
}

// Miesiąc jest ROZLICZONY, gdy ma wypłaty ORAZ paliwo. Dawniej wystarczało samo paliwo albo sam leasing,
// ale od 16.12.2026 paliwo z kart wpada do Kosztów automatycznie — miesiąc bez wypłat pokazywałby
// o kilka tysięcy euro za wysoki zysk. Wypłaty wpisujemy przy zamykaniu miesiąca.
const KAT_ROZLICZENIA = ["paliwo", "wyplata"];

export const miesiacKlucz = (rok, mi) => `${rok}-${String(mi + 1).padStart(2, "0")}`;

/** Zbiór „RRRR-MM" miesięcy rozliczonych według Kosztów. */
export function miesiaceRozliczone(costs) {
  const kat = new Map();
  for (const c of costs || []) {
    if (!c?.date || !KAT_ROZLICZENIA.includes(c.category)) continue;
    const ym = String(c.date).slice(0, 7);
    if (!kat.has(ym)) kat.set(ym, new Set());
    kat.get(ym).add(c.category);
  }
  return new Set([...kat].filter(([, k]) => k.size === KAT_ROZLICZENIA.length).map(([ym]) => ym));
}

/** Stan miesiąca: "przyszly" | "trwa" | "nierozliczony" (minął, brak kosztów) | "zamkniety". */
export function stanMiesiaca(rok, mi, rozliczony, teraz = new Date()) {
  const r = teraz.getFullYear(), m = teraz.getMonth();
  if (rok > r || (rok === r && mi > m)) return "przyszly";
  if (rok === r && mi === m) return "trwa";
  return rozliczony ? "zamkniety" : "nierozliczony";
}

export const sumaKosztow = (rec) => Object.values(rec?.costs || {}).reduce((s, v) => s + (v || 0), 0);

/** Frachty i koszty pogrupowane po `auto_RRRR-MM`. Pełne grosze — zaokrągla dopiero ekran. */
export function indeksRentownosci(frachty, costs, eurRate) {
  const map = new Map(), lataZFrachtami = new Set();
  const wez = (k) => { if (!map.has(k)) map.set(k, { frachty: 0, costs: {} }); return map.get(k); };
  for (const f of frachty || []) {
    const ym = String(f.dataZaladunku || f.dataZlecenia || "").slice(0, 7);
    if (!ym) continue;
    wez(`${f.vehicleId}_${ym}`).frachty += parseFloat(f.cenaEur) || 0;
    lataZFrachtami.add(`${f.vehicleId}_${ym.slice(0, 4)}`);
  }
  for (const c of costs || []) {
    const ym = String(c.date || "").slice(0, 7);
    if (!ym) continue;
    const r = wez(`${c.vehicleId}_${ym}`), poz = pozycjaKosztu(c);
    r.costs[poz] = (r.costs[poz] || 0) + kosztEur(c, eurRate);
  }
  return { map, lataZFrachtami };
}

/** Rekord auta za miesiąc: Frachty i Koszty mają pierwszeństwo, stare wpisy (`records`) tylko gdy ich brak. */
export function rekordMiesiaca(indeks, records, vid, rok, mi) {
  const stary = (records || []).find(r => r.vehicleId === vid && r.year === rok && r.month === mi);
  const d = indeks.map.get(`${vid}_${miesiacKlucz(rok, mi)}`);
  if (!stary && !d) return null;
  const zFrachtow = indeks.lataZFrachtami.has(`${vid}_${rok}`);
  return {
    vehicleId: vid, year: rok, month: mi,
    frachty: zFrachtow ? Math.max(0, d?.frachty || 0) : (stary?.frachty || 0),
    costs: d && Object.keys(d.costs).length ? d.costs : (stary?.costs || {}),
  };
}

/**
 * Suma roku dla jednego auta.
 *  - frachty: wszystkie, także z miesiąca trwającego i jeszcze nierozliczonego,
 *  - koszty i zysk: tylko miesiące zamknięte, oba z TYCH SAMYCH miesięcy.
 * `frachtyZamkniete` to podstawa marży (zysk ÷ frachty z tych samych miesięcy).
 */
export function sumaRoku(getRecord, isSettled, vid, rok, teraz = new Date()) {
  const s = { frachty: 0, frachtyZamkniete: 0, koszty: 0, zysk: 0, zamkniete: 0, bezKosztow: 0 };
  for (let mi = 0; mi < 12; mi++) {
    const stan = stanMiesiaca(rok, mi, isSettled(rok, mi), teraz);
    if (stan === "przyszly") continue;
    const r = getRecord(vid, rok, mi);
    if (!r) continue;
    s.frachty += r.frachty;
    if (stan !== "zamkniety") { if (r.frachty) s.bezKosztow++; continue; }
    const k = sumaKosztow(r);
    s.frachtyZamkniete += r.frachty; s.koszty += k; s.zysk += r.frachty - k; s.zamkniete++;
  }
  return s;
}

/** Średnia na miesiąc z miesięcy z danymi. Miesiąc na MINUSIE to też dane (dawniej odpadał i zawyżał). */
export function sredniaMiesieczna(vals) {
  const z = (vals || []).filter(v => typeof v === "number" && Number.isFinite(v) && v !== 0);
  return z.length ? { srednia: z.reduce((s, v) => s + v, 0) / z.length, miesiecy: z.length } : null;
}

/** Cena litra: wpisana ręcznie, a bez niej koszt paliwa ÷ litry. */
export function cenaLitra(op, kosztPaliwa) {
  if (op?.cenaPaliwa > 0) return op.cenaPaliwa;
  return op?.paliwoL > 0 && kosztPaliwa > 0 ? kosztPaliwa / op.paliwoL : null;
}
