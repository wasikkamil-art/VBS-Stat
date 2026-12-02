// kierowcy — kartoteka kierowców i terminy ich dokumentów (czysta logika, bez Reacta i Firebase).
//
// Ustalenia z userem (30.11.2026):
//   • pilnujemy: prawo jazdy, kod 95, karta kierowcy, badania lekarskie, psychotesty, a u cudzoziemców
//     dodatkowo paszport, dokument pobytowy, oświadczenie o powierzeniu pracy i świadectwo kierowcy;
//   • TERMINY leżą w kartotece (`kierowcy/{id}.terminy`) — czyta je biuro (admin + dyspozytor);
//     skany i umowy leżą osobno (`kierowcyDocs`) i widzi je tylko admin. Dlatego lista terminów
//     NIE MOŻE zależeć od dokumentów — dyspozytor ich nie dostaje.
//   • kierowca w panelu mobilnym nie widzi z tego nic.
//
// Kartoteka ma własny identyfikator; e-mail jest tylko łącznikiem z kontem (`users`), historią
// kierowców przy aucie i tachografem. Nazwiska bywają pisane różnie (Kolabu / Kolabau), więc
// po nazwisku niczego nie łączymy.

export const BEZTERMINOWO = "bezterminowo";

// `cudzoziemiec: true` = wymagany tylko, gdy kartoteka ma zaznaczone „cudzoziemiec".
export const DOKUMENTY_KIEROWCY = [
  { id: "prawoJazdy", label: "Prawo jazdy", grupa: "Uprawnienia" },
  // Osobny termin (decyzja usera 30.11.2026): blankiet bywa ważny 15 lat (pole 4b), a kategorie C/CE krócej
  // (rewers, kolumna 11) — po ich upływie kierowca ma ważny dokument, ale ciężarówki prowadzić nie może.
  // `bezSkanu`: to nie jest rodzaj skanu — termin przychodzi ze skanu prawa jazdy.
  { id: "kategoriaC", label: "Prawo jazdy — kategoria C/CE", grupa: "Uprawnienia", bezSkanu: true },
  { id: "kod95", label: "Karta kwalifikacji kierowcy (kod 95)", grupa: "Uprawnienia" },
  { id: "kartaKierowcy", label: "Karta kierowcy (tachograf)", grupa: "Uprawnienia" },
  { id: "badania", label: "Badania lekarskie", grupa: "Badania" },
  { id: "psychotesty", label: "Psychotesty", grupa: "Badania" },
  // A1 (user, 2.12.2026: „A1 jest bardzo ważne… musi być zaznaczony jako A1”). Dotyczy każdego kierowcy
  // jeżdżącego za granicę, nie tylko cudzoziemca — dlatego bez znacznika `cudzoziemiec`.
  { id: "a1", label: "A1 — zaświadczenie ZUS (praca za granicą)", grupa: "Praca za granicą" },
  { id: "paszport", label: "Paszport", grupa: "Cudzoziemiec", cudzoziemiec: true },
  { id: "pobyt", label: "Dokument pobytowy (wiza / karta pobytu)", grupa: "Cudzoziemiec", cudzoziemiec: true },
  { id: "oswiadczenie", label: "Oświadczenie o powierzeniu pracy", grupa: "Cudzoziemiec", cudzoziemiec: true },
  { id: "swiadectwo", label: "Świadectwo kierowcy", grupa: "Cudzoziemiec", cudzoziemiec: true },
];
// Rodzaj bez terminu — na wszystko, co nie jest pilnowanym dokumentem (np. zaświadczenie, zdjęcie).
export const RODZAJ_INNE = { id: "inne", label: "Inny dokument", grupa: "Inne", bezTerminu: true };
// Dokumenty kadrowe BEZ pilnowanego terminu (user, 2.12.2026: nazwy nadaje aplikacja, rachunki i przelewy
// układają się miesiącami). `okres: true` = dokument dotyczy miesiąca (pole `okres` RRRR-MM przy skanie).
// Nie trafiają do listy terminów ani do maila — to tylko rodzaje skanów.
export const DOKUMENTY_BEZ_TERMINU = [
  { id: "rozwiazanie", label: "Rozwiązanie umowy", grupa: "Umowa i ZUS", bezTerminu: true },
  { id: "zus", label: "ZUS — zgłoszenie", grupa: "Umowa i ZUS", bezTerminu: true },
  // Rachunek i potwierdzenie przelewu NIE zostają w skanach (user, 2.12.2026: „rachunki przypisujemy do wypłat,
  // tam są dokładne daty”; przelewy „do wypłat jako potwierdzenie”) — plik trafia do wypłaty za wskazany miesiąc.
  // Identyfikator rodzaju = przedrostek pól w `kierowcyWyplaty` (rachunekUrl / przelewUrl).
  { id: "rachunek", label: "Rachunek (do wypłat)", grupa: "Rozliczenia", bezTerminu: true, okres: true, doWyplat: true },
  { id: "przelew", label: "Przelew — potwierdzenie (do wypłat)", grupa: "Rozliczenia", bezTerminu: true, okres: true, doWyplat: true },
];
// Rodzaje do wyboru przy skanie (bez terminów, które nie mają własnego dokumentu).
export const RODZAJE_SKANOW = [...DOKUMENTY_KIEROWCY.filter(r => !r.bezSkanu), ...DOKUMENTY_BEZ_TERMINU, RODZAJ_INNE];
// Wszystkie znane rodzaje — po tym sprawdzamy, czy pole terminu / rodzaj jest znany.
export const DOKUMENT = Object.fromEntries([...DOKUMENTY_KIEROWCY, ...DOKUMENTY_BEZ_TERMINU, RODZAJ_INNE].map(r => [r.id, r]));
export const GRUPY_DOKUMENTOW = [...new Set(RODZAJE_SKANOW.map(r => r.grupa))];

// Podpowiedzi w polu „Obywatelstwo” (pole jest tekstowe — da się wpisać dowolny kraj).
export const KRAJE = ["Polska", "Ukraina", "Białoruś", "Mołdawia", "Gruzja", "Kazachstan", "Uzbekistan", "Litwa", "Rumunia"];

export const STATUSY = [
  { id: "kandydat", label: "Kandydat", tlo: "#fef3c7", kolor: "#92400e" },
  { id: "pracuje", label: "Pracuje", tlo: "#dcfce7", kolor: "#166534" },
  { id: "zakonczony", label: "Współpraca zakończona", tlo: "#f3f4f6", kolor: "#374151" },
];
export const STATUS = Object.fromEntries(STATUSY.map(s => [s.id, s]));

const DZIEN = 86400000;
export const poprawnyOkres = (x) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(x || ""));

// ── NAZWY SKANÓW (user, 2.12.2026 — wariant A): jeden wzór „RODZAJ · szczegół”, rodzaj zawsze pierwszy,
// daty zawsze w tym samym zapisie. Nazwę liczymy przy wyświetlaniu, więc dotyczy też skanów wgranych wcześniej.
const KROTKO = {
  prawoJazdy: "Prawo jazdy", kod95: "Kod 95", kartaKierowcy: "Karta kierowcy", badania: "Badania lekarskie", psychotesty: "Psychotesty",
  a1: "A1", paszport: "Paszport", pobyt: "Dokument pobytowy", oswiadczenie: "Oświadczenie o powierzeniu pracy", swiadectwo: "Świadectwo kierowcy",
  rozwiazanie: "Rozwiązanie umowy", zus: "ZUS — zgłoszenie", rachunek: "Rachunek", przelew: "Przelew",
};
const dzienPL = (d) => String(d).split("-").reverse().join(".");
const okresPL = (o) => `${o.slice(5, 7)}.${o.slice(0, 4)}`;
/** Miesiąc, którego dotyczy rachunek / przelew: wpisany `okres`, a gdy go nie ma — miesiąc daty dokumentu. */
export const okresSkanu = (d) => (poprawnyOkres(d?.okres) ? d.okres : poprawnaData(d?.issueDate) ? d.issueDate.slice(0, 7) : "");
/**
 * Nazwa skanu na liście. Opis zmieniony ręcznie (inny niż nazwa rodzaju) ma pierwszeństwo — nie nadpisujemy
 * tego, co wpisał człowiek. „Inny dokument” zostaje pod swoim opisem.
 */
export function nazwaSkanu(d) {
  const r = DOKUMENT[d?.kind];
  const opis = String(d?.label || "").trim();
  if (!r || r.id === RODZAJ_INNE.id) return opis || RODZAJ_INNE.label;
  const nazwa = KROTKO[r.id] || r.label;
  if (opis && opis !== r.label && opis !== nazwa) return opis;
  if (r.okres) { const o = okresSkanu(d); return o ? `${nazwa} · ${okresPL(o)}` : nazwa; }
  if (r.bezTerminu) return poprawnaData(d.issueDate) ? `${nazwa} · ${dzienPL(d.issueDate)}` : nazwa;
  return poprawnaData(d.expiryDate) ? `${nazwa} · do ${dzienPL(d.expiryDate)}` : nazwa;
}
/**
 * Ten sam dokument wgrany drugi raz: ten sam kierowca, rodzaj i numer (bez spacji, bez wielkości liter).
 * Dokument bez numeru albo „inny dokument” nigdy nie jest uznawany za powtórkę — wtedy zostają oba.
 */
export function tenSamSkan(docs, kierowcaId, rodzaj, numer) {
  const n = (x) => String(x || "").replace(/\s+/g, "").toUpperCase();
  if (!n(numer) || !DOKUMENT[rodzaj] || rodzaj === RODZAJ_INNE.id) return null;
  return (docs || []).find(d => d.kierowcaId === kierowcaId && d.kind === rodzaj && n(d.number) === n(numer)) || null;
}

/** Kolejność w grupie: rachunki i przelewy od najnowszego miesiąca, reszta od ostatnio wgranego. */
export const kluczSortowaniaSkanu = (d) => (DOKUMENT[d?.kind]?.okres ? okresSkanu(d) : "") + "|" + (d?.uploadedAt || "");
export const poprawnaData = (x) => /^\d{4}-\d{2}-\d{2}$/.test(String(x || "")) && !isNaN(Date.parse(`${x}T00:00:00`));
export const dniDo = (data, dzis) => (poprawnaData(data) ? Math.round((Date.parse(`${data}T00:00:00`) - dzis) / DZIEN) : null);

export const nazwaKierowcy = (k) => `${k?.imie || ""} ${k?.nazwisko || ""}`.trim() || k?.email || "bez nazwiska";

// Forma współpracy z kierowcą (user, 1.12.2026: „możliwość zaznaczenia, że jest np. kontrakt B2B lub umowa o pracę”).
// Te same identyfikatory mają rodzaje umów w `umowyKierowcy.js` — forma w kartotece działa, gdy umowy nie ma w panelu.
export const FORMY_WSPOLPRACY = [
  { id: "zlecenie", label: "Umowa zlecenia" },
  { id: "faktura", label: "Kontrakt B2B (faktura)" },
  { id: "etat", label: "Umowa o pracę" },
];
export const FORMA_WSPOLPRACY = Object.fromEntries(FORMY_WSPOLPRACY.map(f => [f.id, f]));

export function pustyKierowca() {
  return { imie: "", nazwisko: "", telefon: "", email: "", nrKarty: "", status: "pracuje", cudzoziemiec: false, obywatelstwo: "", forma: "" };
}

/** Dane z formularza → to, co idzie do bazy. Żadnego `undefined` (Firestore odrzuca cały zapis). */
export function daneKierowcy(f) {
  const t = (x) => String(x ?? "").trim();
  return {
    imie: t(f.imie), nazwisko: t(f.nazwisko), telefon: t(f.telefon),
    email: t(f.email).toLowerCase(), nrKarty: t(f.nrKarty).toUpperCase(),
    status: STATUS[f.status] ? f.status : "pracuje",
    cudzoziemiec: !!f.cudzoziemiec,
    obywatelstwo: t(f.obywatelstwo),
    forma: FORMA_WSPOLPRACY[f.forma] ? f.forma : "",
  };
}

/** Błąd formularza do pokazania użytkownikowi albo "" gdy można zapisać. */
export function bladKierowcy(f, pozostali = []) {
  const d = daneKierowcy(f);
  if (!d.imie && !d.nazwisko) return "Wpisz imię lub nazwisko.";
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return "Adres e-mail wygląda na niepełny.";
  if (d.email && pozostali.some(p => (p.email || "").toLowerCase() === d.email)) return "Ten adres e-mail ma już inny kierowca w kartotece.";
  if (d.nrKarty && pozostali.some(p => (p.nrKarty || "").toUpperCase() === d.nrKarty)) return "Ten numer karty kierowcy ma już inny kierowca w kartotece.";
  return "";
}

/** Auto, do którego kierowca jest dziś przypisany (otwarty wpis w historii kierowców auta). */
export function autoKierowcy(k, pojazdy = []) {
  const email = (k?.email || "").toLowerCase();
  if (!email) return null;
  return pojazdy.find(v => !v.archived && (v.driverHistory || []).some(h => !h.to && (h.email || "").toLowerCase() === email)) || null;
}

/** Czy dany dokument jest u tego kierowcy wymagany (podstawowe zawsze, „cudzoziemskie" po zaznaczeniu). */
export const wymagany = (k, dok) => !dok.cudzoziemiec || !!k?.cudzoziemiec;

// Kolejność na liście: po terminie → do 30 dni → brak daty → dalsze → bezterminowe.
const WAGA = { po: 0, blisko: 1, brak: 2, ok: 3, bezterminowo: 4 };

/**
 * Terminy jednego kierowcy: wszystkie wymagane dokumenty (także te bez wpisanej daty — „brak daty"
 * to też sprawa do załatwienia) oraz niewymagane, jeśli mają datę.
 * `stan`: "po" | "blisko" (do 30 dni) | "ok" | "brak" | "bezterminowo".
 */
export function terminyKierowcy(k, dzis) {
  const terminy = k?.terminy || {};
  const lista = [];
  for (const dok of DOKUMENTY_KIEROWCY) {
    const wartosc = terminy[dok.id] || "";
    const potrzebny = wymagany(k, dok);
    if (!potrzebny && !wartosc) continue;
    if (wartosc === BEZTERMINOWO) { lista.push({ id: dok.id, nazwa: dok.label, data: "", dni: null, stan: "bezterminowo" }); continue; }
    const dni = dniDo(wartosc, dzis);
    if (dni == null) { lista.push({ id: dok.id, nazwa: dok.label, data: "", dni: null, stan: "brak" }); continue; }
    lista.push({ id: dok.id, nazwa: dok.label, data: wartosc, dni, stan: dni < 0 ? "po" : dni <= 30 ? "blisko" : "ok" });
  }
  return lista.sort((a, b) => WAGA[a.stan] - WAGA[b.stan] || (a.dni ?? 0) - (b.dni ?? 0));
}

/** Terminy wszystkich kierowców, którzy nie zakończyli współpracy — do jednej listy dla biura. */
export function terminyWszystkich(kierowcy = [], dzis) {
  return kierowcy.filter(k => k.status !== "zakonczony")
    .flatMap(k => terminyKierowcy(k, dzis).map(t => ({ ...t, kierowcaId: k.id, kierowca: nazwaKierowcy(k) })))
    .sort((a, b) => WAGA[a.stan] - WAGA[b.stan] || (a.dni ?? 0) - (b.dni ?? 0) || a.kierowca.localeCompare(b.kierowca, "pl"));
}

/** Liczniki do nagłówka listy: ile po terminie, ile w ciągu 30 dni, ile bez daty. */
export function licznikiTerminow(lista) {
  const ile = (s) => lista.filter(t => t.stan === s).length;
  return { po: ile("po"), blisko: ile("blisko"), brak: ile("brak") };
}

/**
 * Czy data ważności z wgranego skanu ma trafić do terminu w kartotece.
 * Tak, gdy termin jest pusty albo skan ma datę nie wcześniejszą — starszy skan (np. poprzednie
 * prawo jazdy wgrane do archiwum) nie może cofnąć aktualnego terminu. Poprawkę „w dół” robi się
 * wprost w sekcji Terminy.
 */
export function terminZeSkanu(k, rodzaj, dataWaznosci) {
  if (!DOKUMENT[rodzaj] || DOKUMENT[rodzaj].bezSkanu || DOKUMENT[rodzaj].bezTerminu || !poprawnaData(dataWaznosci)) return null;
  const obecny = k?.terminy?.[rodzaj] || "";
  if (obecny === dataWaznosci) return null;
  if (poprawnaData(obecny) && obecny > dataWaznosci) return null;
  return dataWaznosci;
}
