// umowyKierowcy — umowy przy kierowcy (etap 3 panelu kierowców, XII.2026). Czysta logika.
//
// Ustalenia z userem (30.11.2026): dwa rodzaje — umowa zlecenia oraz umowa współpracy rozliczana
// fakturą („do fv też jest umowa, ale innych charakter”). Od 1.12.2026 (user: „możliwość zaznaczenia, że jest
// np. kontrakt B2B lub umowa o pracę”) dochodzi umowa o pracę, a „faktura” nazywa się „Kontrakt B2B”.
// Umowy widzi tylko admin: leżą w `kierowcyDocs` (rodzaj dokumentu `umowa`), razem ze skanami,
// więc obowiązują te same reguły dostępu. Dyspozytor nie dostaje ani umów, ani ostrzeżeń o nich.
//
// Pola umowy w dokumencie: `rodzajUmowy`, `number`, `issueDate` (data zawarcia), `od`, `do`
// (pusty = czas nieokreślony), `stawka` (zł/h brutto, tylko zlecenie — potrzebna w etapie 6),
// `notes` oraz pola pliku jak przy skanach.
import { poprawnaData, FORMY_WSPOLPRACY } from "./kierowcy.js";

export const KIND_UMOWA = "umowa";
export const RODZAJE_UMOW = FORMY_WSPOLPRACY;
export const RODZAJ_UMOWY = Object.fromEntries(RODZAJE_UMOW.map(r => [r.id, r]));

const DZIEN = 86400000;
const ms = (d) => Date.parse(`${d}T00:00:00`);
const fmt = (d) => (d ? d.split("-").reverse().join(".") : "");
const tekst = (x) => (x == null ? "" : String(x).trim());

export function pustaUmowa() {
  return { rodzajUmowy: "zlecenie", number: "", issueDate: "", od: "", do: "", stawka: "", notes: "" };
}

/** Stawka z formularza („31,40”) → liczba albo "" gdy pusto/nieprawidłowo. */
export function liczbaStawki(x) {
  const s = tekst(x).replace(/\s/g, "").replace(",", ".");
  if (!s) return "";
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n < 10000 ? Math.round(n * 100) / 100 : "";
}

/** Formularz → pola do bazy. Żadnego `undefined`. Stawka zostaje tylko przy zleceniu. */
export function daneUmowy(f) {
  const rodzajUmowy = RODZAJ_UMOWY[f.rodzajUmowy] ? f.rodzajUmowy : "zlecenie";
  return {
    rodzajUmowy, number: tekst(f.number),
    issueDate: poprawnaData(f.issueDate) ? f.issueDate : "",
    od: poprawnaData(f.od) ? f.od : "", do: poprawnaData(f.do) ? f.do : "",
    stawka: rodzajUmowy === "zlecenie" ? liczbaStawki(f.stawka) : "",
    notes: tekst(f.notes),
  };
}

/**
 * Ta sama umowa wgrana drugi raz (user, 2.12.2026: „jak są takie same umowy, to trzeba je nadpisywać, a nie dodawać
 * jako kolejne”): ten sam kierowca, ten sam rodzaj i ten sam pierwszy dzień obowiązywania. Bez daty „od” nie zgadujemy.
 */
export function taSamaUmowa(docs, kierowcaId, dane) {
  if (!poprawnaData(dane?.od)) return null;
  return (docs || []).find(d => d.kierowcaId === kierowcaId && d.kind === KIND_UMOWA && (d.rodzajUmowy || "zlecenie") === dane.rodzajUmowy && d.od === dane.od) || null;
}

/**
 * Którą umowę kończy pismo o rozwiązaniu (user, 2.12.2026: „jest tu rozwiązanie tych umów i to musimy też
 * wprogramować, żeby nie było komunikatu, że umowy nachodzą na siebie”).
 *   koniec      — ostatni dzień umowy wg pisma (AI: `rozwiazanie.koniec`), a gdy go nie ma — data pisma,
 *   kandydatki  — umowy, które zaczęły się nie później niż `koniec` i wg panelu trwają dłużej niż do `koniec`,
 *   umowa       — jedyna kandydatka albo ta, którą pismo wskazuje datą zawarcia; przy niejasności null (wybiera admin).
 * Niczego nie zapisuje — to propozycja do okna zatwierdzania.
 */
export function umowaDoZakonczenia(umowy, dane) {
  const r = dane?.rozwiazanie || {};
  const koniec = poprawnaData(r.koniec) ? r.koniec : poprawnaData(dane?.dataWydania) ? dane.dataWydania : "";
  if (!koniec) return { koniec: "", kandydatki: [], umowa: null };
  const kandydatki = (umowy || []).filter(u => poprawnaData(u.od) && u.od <= koniec && (!poprawnaData(u.do) || u.do > koniec));
  const wskazane = poprawnaData(r.umowaZDnia) ? kandydatki.filter(u => u.od === r.umowaZDnia || u.issueDate === r.umowaZDnia) : [];
  const umowa = wskazane.length === 1 ? wskazane[0] : kandydatki.length === 1 ? kandydatki[0] : null;
  return { koniec, kandydatki, umowa };
}

/**
 * Odwrotna kolejność: rozwiązanie jest już w skanach, a umowę wgrywa się później. Zwraca datę końca z pisma,
 * jeśli wśród skanów kierowcy jest rozwiązanie (`koniecUmowy` zapisany przy skanie), które wypada w trakcie tej
 * umowy i — gdy pismo wskazuje datę zawarcia — dotyczy właśnie jej. Inaczej "".
 */
export function koniecZRozwiazania(docs, kierowcaId, dane) {
  if (!poprawnaData(dane?.od)) return "";
  const pasuje = (docs || []).filter(d => d.kierowcaId === kierowcaId && d.kind === "rozwiazanie" && poprawnaData(d.koniecUmowy)
    && d.koniecUmowy >= dane.od && (!poprawnaData(dane.do) || d.koniecUmowy < dane.do)
    && (!poprawnaData(d.dotyczyUmowyZ) || d.dotyczyUmowyZ === dane.od || d.dotyczyUmowyZ === dane.issueDate));
  return pasuje.length === 1 ? pasuje[0].koniecUmowy : "";
}

export function bladUmowy(f) {
  if (!poprawnaData(f.od)) return "Wpisz, od kiedy umowa obowiązuje.";
  if (f.do && !poprawnaData(f.do)) return "Data końca umowy jest nieprawidłowa.";
  if (f.do && f.do < f.od) return "Koniec umowy wypada przed jej początkiem.";
  if (tekst(f.stawka) && f.rodzajUmowy === "zlecenie" && liczbaStawki(f.stawka) === "") return "Stawka za godzinę ma być liczbą, np. 31,40.";
  return "";
}

/** Krótka nazwa umowy na listę i do ostrzeżeń. */
export function nazwaUmowy(u) {
  const rodzaj = RODZAJ_UMOWY[u.rodzajUmowy]?.label || "Umowa";
  return u.number ? `${rodzaj} ${u.number}` : u.issueDate ? `${rodzaj} z ${fmt(u.issueDate)}` : rodzaj;
}
export const okresUmowy = (u) => `${fmt(u.od) || "?"} – ${u.do ? fmt(u.do) : "czas nieokreślony"}`;

/** "przyszla" | "trwa" | "zakonczona" — według dat, w dniu `dzis` (ms, północ lokalna). */
export function stanUmowy(u, dzis) {
  if (poprawnaData(u.od) && ms(u.od) > dzis) return "przyszla";
  if (poprawnaData(u.do) && ms(u.do) < dzis) return "zakonczona";
  return "trwa";
}
export const dniDoKonca = (u, dzis) => (poprawnaData(u.do) ? Math.round((ms(u.do) - dzis) / DZIEN) : null);

/** Umowy z dokumentów kierowcy: najnowsza (wg początku) na górze. */
export function umowyZDokumentow(docs = []) {
  return docs.filter(d => d.kind === KIND_UMOWA).sort((a, b) => (b.od || "").localeCompare(a.od || "") || (b.uploadedAt || "").localeCompare(a.uploadedAt || ""));
}

/** Umowa obowiązująca dziś; gdy trwa kilka naraz — ta, która zaczęła się najpóźniej. */
export function biezacaUmowa(umowy, dzis) {
  return umowy.filter(u => stanUmowy(u, dzis) === "trwa").sort((a, b) => (b.od || "").localeCompare(a.od || ""))[0] || null;
}

const zachodza = (a, b) => {
  if (!poprawnaData(a.od) || !poprawnaData(b.od)) return false;
  const koniecA = poprawnaData(a.do) ? a.do : "9999-12-31";
  const koniecB = poprawnaData(b.do) ? b.do : "9999-12-31";
  return a.od <= koniecB && b.od <= koniecA;
};

/**
 * Co admin powinien zobaczyć przy umowach kierowcy. `waga`: "pilne" (czerwone) | "uwaga" (żółte).
 *   • kierowca pracuje, a nie ma umowy obowiązującej dziś,
 *   • bieżąca umowa kończy się w ciągu 30 dni i nie ma następnej, która przejmie okres,
 *   • okresy dwóch umów zachodzą na siebie (obie obowiązywałyby tego samego dnia).
 * Kandydat i kierowca po zakończeniu współpracy nie dostają ostrzeżenia o braku umowy.
 */
export function ostrzezeniaUmow(k, umowy, dzis) {
  const lista = [];
  const biezaca = biezacaUmowa(umowy, dzis);
  if (k?.status === "pracuje" && !biezaca) {
    const ostatnia = umowy.filter(u => stanUmowy(u, dzis) === "zakonczona")[0];
    lista.push({ waga: "pilne", tekst: ostatnia ? `Brak obowiązującej umowy — ostatnia (${nazwaUmowy(ostatnia)}) skończyła się ${fmt(ostatnia.do)}.` : "Brak obowiązującej umowy." });
  }
  if (biezaca && k?.status !== "zakonczony") {
    const dni = dniDoKonca(biezaca, dzis);
    if (dni != null && dni <= 30) {
      const dzienPo = new Date(ms(biezaca.do) + DZIEN * 1.5).toISOString().slice(0, 10);
      const nastepna = umowy.some(u => u.id !== biezaca.id && poprawnaData(u.od) && u.od <= dzienPo && (!poprawnaData(u.do) || u.do > biezaca.do));
      if (!nastepna) lista.push({ waga: dni <= 7 ? "pilne" : "uwaga", tekst: `${nazwaUmowy(biezaca)} kończy się ${dni === 0 ? "dziś" : `za ${dni} ${dni === 1 ? "dzień" : "dni"}`} (${fmt(biezaca.do)}) i nie ma następnej.` });
    }
  }
  const zywe = umowy.filter(u => stanUmowy(u, dzis) !== "zakonczona");
  for (let i = 0; i < zywe.length; i++) for (let j = i + 1; j < zywe.length; j++) {
    if (zachodza(zywe[i], zywe[j])) lista.push({ waga: "uwaga", tekst: `Okresy umów zachodzą na siebie: ${nazwaUmowy(zywe[j])} (${okresUmowy(zywe[j])}) i ${nazwaUmowy(zywe[i])} (${okresUmowy(zywe[i])}).` });
  }
  return lista;
}

// ── Odczyt umowy przez AI — wynik tylko WYPEŁNIA formularz; zapis robi admin przyciskiem. ──
export const PROMPT_UMOWA = `To skan lub PDF umowy zawartej przez firmę transportową z kierowcą.
Odpowiedz TYLKO w formacie JSON (bez markdown):
{
  "czyUmowa": true albo false,
  "rodzaj": "zlecenie" — umowa zlecenia; "faktura" — kontrakt B2B: umowa o współpracy / świadczenie usług rozliczana fakturą; "etat" — umowa o pracę; null, gdy to inny rodzaj umowy,
  "coToJest": "gdy rodzaj=null albo czyUmowa=false: krótko, co to za dokument; inaczej null",
  "numer": "numer umowy, jeśli jest w dokumencie, inaczej null",
  "zawarta": "data zawarcia umowy YYYY-MM-DD albo null",
  "od": "pierwszy dzień obowiązywania YYYY-MM-DD albo null",
  "do": "ostatni dzień obowiązywania YYYY-MM-DD; null, gdy umowa jest na czas nieokreślony albo końca nie podano",
  "stawkaGodzinowa": liczba — stawka brutto za godzinę w zł, jeśli umowa ją podaje, inaczej null,
  "wykonawca": "imię i nazwisko zleceniobiorcy albo nazwa firmy wykonawcy, alfabetem łacińskim, albo null"
}
Przepisuj DOKŁADNIE z dokumentu. Nie zgaduj i nie wyliczaj dat — czego nie ma w treści, zwróć jako null.
Jeśli umowa mówi „od dnia zawarcia”, w polu "od" podaj datę zawarcia.`;

/** Odczyt AI → pola formularza umowy + uwagi do pokazania nad formularzem. */
export function umowaZOdczytu(dane, obecna = pustaUmowa()) {
  const o = dane || {};
  const data = (x) => { const s = tekst(x).slice(0, 10); return poprawnaData(s) && s >= "2000-01-01" && s <= "2100-12-31" ? s : ""; };
  const uwagi = [];
  if (o.czyUmowa === false) uwagi.push(`To nie wygląda na umowę${tekst(o.coToJest) ? ` — AI rozpoznało: ${tekst(o.coToJest)}` : ""}.`);
  else if (!RODZAJ_UMOWY[o.rodzaj]) uwagi.push(`AI nie rozpoznało w tym dokumencie umowy zlecenia, kontraktu B2B ani umowy o pracę${tekst(o.coToJest) ? ` (${tekst(o.coToJest)})` : ""} — wybierz rodzaj sam.`);
  const od = data(o.od) || data(o.zawarta);
  if (!od) uwagi.push("Nie udało się odczytać początku umowy — wpisz datę ręcznie.");
  const stawka = liczbaStawki(o.stawkaGodzinowa);
  return {
    pola: {
      rodzajUmowy: RODZAJ_UMOWY[o.rodzaj] ? o.rodzaj : obecna.rodzajUmowy,
      number: tekst(o.numer) || obecna.number, issueDate: data(o.zawarta) || obecna.issueDate,
      od: od || obecna.od, do: data(o.do) || obecna.do,
      stawka: stawka !== "" ? String(stawka).replace(".", ",") : obecna.stawka, notes: obecna.notes,
    },
    wykonawca: tekst(o.wykonawca), uwagi,
  };
}
