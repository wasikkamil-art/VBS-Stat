// pracownicyDocs — umowy i dokumenty pracowników biura (XII.2026). Czysta logika.
//
// Ustalenia z userem (3.12.2026): przy każdym pracowniku podgląd dla admina, wgrywanie dokumentów, zawieranie
// i rozwiązywanie umów. Rodzaje umów: zlecenie i kontrakt B2B; umowa o pracę to „furtka” — jest w kodzie,
// ale NIE na produkcji (`UOP_WLACZONE`). Treść umów ma pochodzić z wzorów firmy (generator dojdzie po ich wgraniu).
// Zakończenie: wypowiedzenie, porozumienie stron albo sama rejestracja końca ze skanem pisma.
// Dane: kolekcja `pracownicyDocs/{id}` (pole `pracownikId`), pliki w Storage `pracownicyDocs/{pracownikId}/…` — tylko admin.
// Umowa ma te same pola co umowa kierowcy (`umowyKierowcy.js`): rodzajUmowy, number, issueDate, od, do, stawka, notes.
import { RODZAJE_UMOW, KIND_UMOWA, stanUmowy, nazwaUmowy } from "./umowyKierowcy.js";
import { poprawnaData } from "./kierowcy.js";

/** Umowa o pracę: furtka zostawiona w kodzie, wyłączona na produkcji (user, 3.12.2026). */
export const UOP_WLACZONE = false;
export const RODZAJE_UMOW_BIURA = RODZAJE_UMOW.filter(r => UOP_WLACZONE || r.id !== "etat");

export const SPOSOBY_ZAKONCZENIA = [
  { id: "wypowiedzenie", label: "Wypowiedzenie" },
  { id: "porozumienie", label: "Porozumienie stron" },
  { id: "inne", label: "Inny sposób / sama rejestracja końca" },
];
export const SPOSOB_ZAKONCZENIA = Object.fromEntries(SPOSOBY_ZAKONCZENIA.map(s => [s.id, s]));

export const RODZAJE_DOKUMENTOW_PRACOWNIKA = [
  { id: "aneks", label: "Aneks do umowy" },
  { id: "rozwiazanie", label: "Rozwiązanie / wypowiedzenie umowy" },
  { id: "rodo", label: "Zgoda / klauzula RODO" },
  { id: "oswiadczenie", label: "Oświadczenie" },
  { id: "rachunek", label: "Rachunek / faktura" },
  { id: "inne", label: "Inny dokument" },
];
export const RODZAJ_DOKUMENTU_PRACOWNIKA = Object.fromEntries(RODZAJE_DOKUMENTOW_PRACOWNIKA.map(r => [r.id, r]));

const t = (x) => String(x ?? "").trim();
const fmt = (d) => (d ? d.split("-").reverse().join(".") : "");

export const umowyPracownika = (docs = [], pracownikId) => docs.filter(d => d.pracownikId === pracownikId && d.kind === KIND_UMOWA)
  .sort((a, b) => (b.od || "").localeCompare(a.od || "") || (b.uploadedAt || "").localeCompare(a.uploadedAt || ""));
export const dokumentyPracownika = (docs = [], pracownikId) => docs.filter(d => d.pracownikId === pracownikId && d.kind !== KIND_UMOWA)
  .sort((a, b) => (b.uploadedAt || "").localeCompare(a.uploadedAt || ""));

/** Formularz zakończenia → pola do dopisania w umowie. */
export function daneZakonczenia(f) {
  return { sposob: SPOSOB_ZAKONCZENIA[f.sposob] ? f.sposob : "inne", data: poprawnaData(f.data) ? f.data : "", dataPisma: poprawnaData(f.dataPisma) ? f.dataPisma : "", uwagi: t(f.uwagi) };
}
export function bladZakonczenia(f, umowa) {
  const d = daneZakonczenia(f);
  if (!d.data) return "Wpisz ostatni dzień obowiązywania umowy.";
  if (umowa?.od && d.data < umowa.od) return `Koniec umowy wypada przed jej początkiem (${fmt(umowa.od)}).`;
  if (d.dataPisma && d.dataPisma > d.data) return "Data pisma jest późniejsza niż koniec umowy — sprawdź obie daty.";
  return "";
}
/** Opis zakończenia do pokazania przy umowie: „Wypowiedzenie z 01.12.2026 · koniec 31.12.2026”. */
export function opisZakonczenia(u) {
  const z = u?.zakonczenie;
  if (!z) return "";
  return [SPOSOB_ZAKONCZENIA[z.sposob]?.label || "Zakończona", z.dataPisma && `z ${fmt(z.dataPisma)}`, z.data && `· koniec ${fmt(z.data)}`, z.uwagi && `· ${z.uwagi}`].filter(Boolean).join(" ");
}

/**
 * Co admin powinien zobaczyć przy pracowniku: brak obowiązującej umowy u osoby, która pracuje,
 * albo umowa kończąca się w ciągu 30 dni bez następnej. `dzis` = ms, północ lokalna.
 */
export function ostrzezeniaPracownika(p, umowy, dzis) {
  if (p?.status === "zakonczony") return [];
  const zywe = umowy.filter(u => stanUmowy(u, dzis) !== "zakonczona");
  const trwa = umowy.filter(u => stanUmowy(u, dzis) === "trwa");
  if (!umowy.length) return [{ waga: "uwaga", tekst: "W panelu nie ma żadnej umowy tej osoby." }];
  if (!trwa.length) return [{ waga: "pilne", tekst: zywe.length ? `Umowa zacznie obowiązywać dopiero ${fmt(zywe[zywe.length - 1].od)} — dziś nie ma obowiązującej.` : "Brak obowiązującej umowy — ostatnia już się skończyła." }];
  const konce = trwa.map(u => u.do).filter(poprawnaData);
  if (konce.length < trwa.length) return [];                      // jest umowa bez daty końca
  const koniec = konce.sort().at(-1), dni = Math.round((Date.parse(`${koniec}T00:00:00`) - dzis) / 86400000);
  const nastepna = umowy.some(u => stanUmowy(u, dzis) === "przyszla");
  return dni <= 30 && !nastepna ? [{ waga: dni <= 7 ? "pilne" : "uwaga", tekst: `${nazwaUmowy(trwa[0])} kończy się ${dni === 0 ? "dziś" : `za ${dni} ${dni === 1 ? "dzień" : "dni"}`} (${fmt(koniec)}) i nie ma następnej.` }] : [];
}
