// wyplatyKierowcow — zestawienie wynagrodzeń i czasu pracy kierowców (etap 6 panelu kierowców, XII.2026).
// Czysta logika, bez Reacta i Firebase.
//
// WZÓR wskazał user (30.11.2026): „tu masz zestawienie, jak będziemy pilnować ich czasu pracy i wypłat” —
// `Zestawienie_wynagrodzen_kierowcy_IX-X_2026.pdf`. Jeden wiersz = kierowca × miesiąc:
//   • godziny z karty (jazda, inna praca, dyspozycyjność) — AUTOMATYCZNIE z plików DDD (`raportMiesiaca`),
//   • stawka zł/h brutto — z umowy zlecenia,
//   • wynagrodzenie brutto, składki zleceniobiorcy, netto do wypłaty — wpisuje RĘCZNIE admin (z rachunku),
//   • łącznie godzin = brutto ÷ stawka (do pełnej minuty); gotowość do świadczenia usług = łącznie − karta.
// Gotowość jest WYŁĄCZNIE sumą miesięczną „poza zapisem karty” — nie rozpisujemy jej na dni (nie ma
// takiego zapisu, nie zmyślamy rekordu). Brutto = kwota ze składkami zleceniobiorcy (na rachunku: poz. 3 + poz. 2).
//
// Dane: `kierowcyWyplaty/{kierowcaId_RRRR-MM}` — tylko admin. Kierowca na FAKTURĘ nie ma stawki godzinowej
// ani gotowości: u niego wpisuje się kwotę faktury, a na wydruk zestawienia zleceń nie trafia.
import { poprawnaData } from "./kierowcy.js";
import { KIND_UMOWA } from "./umowyKierowcy.js";

// Nazwa zleceniodawcy w nagłówku wydruku — jak we wzorze usera.
export const ZLECENIODAWCA = "VBS Daniel Wrona";

const NAZWY_MIES = ["styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec", "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień"];
export const nazwaMiesiaca = (klucz) => { const [r, m] = String(klucz).split("-").map(Number); return `${NAZWY_MIES[m - 1] || "?"} ${r}`; };
export const idWyplaty = (kierowcaId, miesiac) => `${kierowcaId}_${miesiac}`;

const dwa = (n) => String(n).padStart(2, "0");
/** Minuty → „68:21” (zero jako „0:00”; puste jako „—”). */
export const fmtHM = (min) => (min == null || !Number.isFinite(min) ? "—" : `${min < 0 ? "−" : ""}${Math.floor(Math.abs(Math.round(min)) / 60)}:${dwa(Math.abs(Math.round(min)) % 60)}`);
/** Kwota → „4 706,92” (puste jako „—”). */
export const fmtKwota = (n) => (n === "" || n == null || !Number.isFinite(Number(n)) ? "—" : Number(n).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[\u00a0\u202f]/g, " "));
const fmtData = (d) => (d ? d.split("-").reverse().join(".") : "");

/** „4 706,92 zł” → 4706.92; pusty albo nieczytelny wpis → "" (nie zero!). */
export function kwota(x) {
  if (typeof x === "number") return Number.isFinite(x) && x >= 0 ? Math.round(x * 100) / 100 : "";
  const s = String(x ?? "").replace(/\s/g, "").replace(/[^\d,.-]/g, "").replace(",", ".");
  if (s === "") return "";
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : "";
}

/** Formularz → pola do bazy; bez `undefined`. */
export function daneWyplaty(f) {
  return { brutto: kwota(f.brutto), skladki: kwota(f.skladki), netto: kwota(f.netto), faktura: kwota(f.faktura), umowaId: String(f.umowaId || ""), uwagi: String(f.uwagi ?? "").trim() };
}

export function bladWyplaty(f, naFakture) {
  const d = daneWyplaty(f);
  const wpisano = (x) => String(x ?? "").trim() !== "";
  for (const [pole, nazwa] of [["brutto", "Brutto"], ["skladki", "Składki"], ["netto", "Netto"], ["faktura", "Kwota faktury"]]) {
    if (wpisano(f[pole]) && d[pole] === "") return `${nazwa}: wpisz kwotę liczbą, np. 4706,92.`;
  }
  if (naFakture) return "";
  if (d.brutto !== "" && d.netto !== "" && d.netto > d.brutto) return "Netto nie może być większe niż brutto.";
  if (d.brutto !== "" && d.skladki !== "" && d.skladki > d.brutto) return "Składki nie mogą być większe niż brutto.";
  return "";
}

const granice = (miesiac) => { const [r, m] = miesiac.split("-").map(Number); return { od: `${r}-${dwa(m)}-01`, do: `${r}-${dwa(m)}-${dwa(new Date(r, m, 0).getDate())}` }; };

/** Umowy kierowcy, które obowiązują choć jeden dzień w miesiącu — najwcześniej zaczęta pierwsza. */
export function umowyWMiesiacu(docs = [], kierowcaId, miesiac) {
  const g = granice(miesiac);
  return docs.filter(d => d.kind === KIND_UMOWA && d.kierowcaId === kierowcaId && poprawnaData(d.od) && d.od <= g.do && (!poprawnaData(d.do) || d.do >= g.od))
    .sort((a, b) => a.od.localeCompare(b.od));
}

/**
 * Umowa, do której liczymy miesiąc: ta wskazana przy wypłacie, a gdy nie wskazano — ta, która obowiązywała
 * najwcześniej (czyli na początku miesiąca). Gdy w miesiącu obowiązują dwie (u nas celowo zachodzą na siebie),
 * admin wybiera właściwą w formularzu — rachunek powołuje konkretną umowę.
 */
export function umowaDoWyplaty(umowy, wyplata) {
  return umowy.find(u => u.id === wyplata?.umowaId) || umowy[0] || null;
}

/** Opis umowy jak we wzorze: „UZ/2026/5 z 11.02.2026”. */
export function opisUmowy(u) {
  if (!u) return "";
  return [u.number, u.issueDate && `z ${fmtData(u.issueDate)}`].filter(Boolean).join(" ") || `od ${fmtData(u.od)}`;
}

/**
 * Jeden wiersz zestawienia. `karta` = suma z `raportMiesiaca` ({ drive, work, avail, razem } w minutach,
 * `pracaSpozaTacho`) albo null, gdy godzin nie udało się pobrać.
 */
export function wierszZestawienia({ k, umowa, karta, wyplata }) {
  const naFakture = umowa?.rodzajUmowy === "faktura";
  const stawka = !naFakture && typeof umowa?.stawka === "number" && umowa.stawka > 0 ? umowa.stawka : null;
  const w = wyplata || {};
  const brutto = typeof w.brutto === "number" ? w.brutto : null;
  const kartaMin = karta ? karta.razem : null;
  const lacznieMin = brutto != null && stawka ? Math.round((brutto / stawka) * 60) : null;
  const gotowoscMin = lacznieMin != null && kartaMin != null ? lacznieMin - kartaMin : null;
  const ostrzezenia = [];
  if (!umowa) ostrzezenia.push({ waga: "pilne", tekst: "Brak umowy obowiązującej w tym miesiącu." });
  if (umowa && !naFakture && !stawka) ostrzezenia.push({ waga: "uwaga", tekst: "Przy umowie nie ma stawki za godzinę — nie da się policzyć godzin łącznie i gotowości." });
  if (gotowoscMin != null && gotowoscMin < 0) {
    const brak = Math.round(((kartaMin / 60) * stawka - brutto) * 100) / 100;
    ostrzezenia.push({ waga: "pilne", tekst: `Rachunek jest niższy niż godziny z karty × stawka o ${fmtKwota(brak)} zł (z karty ${fmtHM(kartaMin)}, z rachunku wychodzi ${fmtHM(lacznieMin)}).` });
  }
  // Dni bez zapisu i koniec zapisu przed końcem miesiąca NIE są ostrzeżeniem: karta wyjęta na weekend albo
  // urlop wygląda tak samo jak nieodczytana. Sygnałem brakującego odczytu jest praca, którą widzi GPS, a karta nie.
  if (karta && karta.pracaSpozaTacho >= 30) ostrzezenia.push({ waga: "uwaga", tekst: `GPS widzi jeszcze ${fmtHM(karta.pracaSpozaTacho)} pracy poza zapisem karty (niewliczone).` });
  if (brutto != null && typeof w.skladki === "number" && typeof w.netto === "number" && w.netto + w.skladki > brutto + 0.005) ostrzezenia.push({ waga: "uwaga", tekst: "Netto i składki razem przekraczają brutto — sprawdź kwoty z rachunkiem." });
  return {
    kierowcaId: k.id, naFakture, umowa, stawka,
    jazda: karta?.drive ?? null, inna: karta?.work ?? null, dyspozycyjnosc: karta?.avail ?? null, kartaMin,
    gotowoscMin, lacznieMin, brutto, skladki: typeof w.skladki === "number" ? w.skladki : null, netto: typeof w.netto === "number" ? w.netto : null,
    faktura: typeof w.faktura === "number" ? w.faktura : null, uwagi: w.uwagi || "",
    // „nie świadczył usług” — jak we wzorze: jest umowa, a w miesiącu nie ma ani godzin z karty, ani wypłaty.
    bezUslug: !!umowa && !naFakture && brutto == null && kartaMin === 0,
    wpisano: naFakture ? typeof w.faktura === "number" : brutto != null,
    ostrzezenia,
  };
}

/** Sumy wierszy ze zleceń (stopka zestawienia). Wiersz bez wypłaty wnosi tylko godziny z karty. */
export function sumyZestawienia(wiersze) {
  const s = { jazda: 0, inna: 0, dyspozycyjnosc: 0, kartaMin: 0, gotowoscMin: 0, lacznieMin: 0, brutto: 0, skladki: 0, netto: 0 };
  for (const w of wiersze) {
    if (w.naFakture || w.bezUslug) continue;
    for (const pole of Object.keys(s)) if (typeof w[pole] === "number") s[pole] += w[pole];
  }
  for (const pole of ["brutto", "skladki", "netto"]) s[pole] = Math.round(s[pole] * 100) / 100;
  return s;
}

/** Jedna stawka wspólna dla wszystkich wierszy (do podtytułu wydruku) albo null, gdy stawki się różnią. */
export function wspolnaStawka(wiersze) {
  const stawki = [...new Set(wiersze.filter(w => !w.naFakture && w.stawka).map(w => w.stawka))];
  return stawki.length === 1 ? stawki[0] : null;
}
