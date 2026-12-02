// listyKierowcy — listy kontrolne przyjęcia kierowcy i zakończenia współpracy (etap 5 panelu kierowców,
// XII.2026). Czysta logika, bez Reacta i Firebase.
//
// Ustalenia z userem (30.11.2026): „check listy do zatrudniania” + lista na zakończenie współpracy (zwrot
// kart, kluczy, telefonu); wzorzec przygotowany przez Claude'a DO POPRAWIENIA przez usera; odhaczanie i wydruk.
// Listy widzi tylko admin — dokument `zatrudnienia/{kierowcaId}` z polami `przyjecie` i `zakonczenie`.
//
// ⚠️ Pozycje wzorca to PROPOZYCJA, nie wykaz obowiązków prawnych. User je poprawia; lista u konkretnego
// kierowcy jest kopią wzorca z chwili utworzenia, więc późniejsza zmiana wzorca nie rusza list już założonych.
// Pozycję można dopisać i usunąć przy każdym kierowcy osobno.

export const RODZAJE_LIST = [
  { id: "przyjecie", label: "Przyjęcie", tytul: "Lista przyjęcia kierowcy", podpis: "Kierowca potwierdza przekazanie dokumentów i odbiór wymienionych rzeczy." },
  { id: "zakonczenie", label: "Zakończenie współpracy", tytul: "Protokół zakończenia współpracy", podpis: "Kierowca potwierdza zwrot wymienionych rzeczy." },
];
export const RODZAJ_LISTY = Object.fromEntries(RODZAJE_LIST.map(r => [r.id, r]));

// `c: true` = pozycja tylko dla cudzoziemca (pomijana przy tworzeniu listy kierowcy bez tego znacznika).
const P = (grupa, nazwa, c = false) => ({ grupa, nazwa, cudzoziemiec: c });

export const WZORZEC_PRZYJECIA = [
  P("Dokumenty kierowcy", "Prawo jazdy — skan w kartotece, terminy wpisane (dokument i kategoria C/CE)"),
  P("Dokumenty kierowcy", "Karta kwalifikacji kierowcy (kod 95) — skan, termin wpisany"),
  P("Dokumenty kierowcy", "Karta kierowcy do tachografu — skan, numer i termin w kartotece"),
  P("Dokumenty kierowcy", "Orzeczenie lekarskie — skan, termin wpisany"),
  P("Dokumenty kierowcy", "Orzeczenie psychologiczne — skan, termin wpisany"),
  P("Dokumenty kierowcy", "A1 — zaświadczenie ZUS na pracę za granicą: skan, termin wpisany"),
  P("Dokumenty kierowcy", "Paszport — skan, termin wpisany", true),
  P("Dokumenty kierowcy", "Dokument pobytowy (wiza / karta pobytu) — skan, termin wpisany", true),
  P("Dokumenty kierowcy", "Oświadczenie o powierzeniu pracy albo zezwolenie na pracę — skan, termin wpisany", true),
  P("Dokumenty kierowcy", "Świadectwo kierowcy — wniosek złożony / świadectwo odebrane, termin wpisany", true),
  P("Umowa i zgłoszenia", "Umowa podpisana i wgrana do panelu (zlecenie albo współpraca)"),
  P("Umowa i zgłoszenia", "Dane do umowy i numer konta do wypłat"),
  P("Umowa i zgłoszenia", "Zgłoszenie do ubezpieczeń przekazane księgowej (przy zleceniu)"),
  P("Umowa i zgłoszenia", "Klauzula informacyjna RODO podpisana"),
  P("Umowa i zgłoszenia", "Zgłoszenie delegowania IMI / SIPSI — gdy trasa tego wymaga"),
  P("Zapoznanie", "Zasady czasu pracy i obsługi tachografu omówione"),
  P("Zapoznanie", "Mocowanie ładunku i dokumenty przewozowe (CMR) omówione"),
  P("Zapoznanie", "Zasady firmy: tankowanie, karty paliwowe, zgłaszanie szkód i mandatów"),
  P("Wydanie i dostępy", "Konto w FleetStat założone (rola kierowca) i przypisane auto"),
  P("Wydanie i dostępy", "Karty paliwowe wydane"),
  P("Wydanie i dostępy", "Telefon / tablet służbowy wydany"),
  P("Wydanie i dostępy", "Klucze i dokumenty auta wydane"),
  P("Wydanie i dostępy", "Protokół wydania wyposażenia auta podpisany (Pojazdy → Uruchomienie auta)"),
];

export const WZORZEC_ZAKONCZENIA = [
  P("Zwrot", "Karty paliwowe zwrócone"),
  P("Zwrot", "Klucze i dokumenty auta zwrócone"),
  P("Zwrot", "Telefon / tablet służbowy zwrócony"),
  P("Zwrot", "Wyposażenie auta zdane według protokołu wydania"),
  P("Zwrot", "Auto zdane — stan, przebieg i szkody spisane"),
  P("Tachograf", "Ostatni odczyt karty kierowcy wgrany do FleetStat (plik DDD)"),
  P("Tachograf", "Wydruki i zaświadczenia z tachografu oddane"),
  P("Formalności", "Rozwiązanie albo wygaśnięcie umowy — dokument w panelu, data końca wpisana"),
  P("Formalności", "Ostatni rachunek / faktura rozliczona"),
  P("Formalności", "Wyrejestrowanie z ubezpieczeń przekazane księgowej (przy zleceniu)"),
  P("Formalności", "Świadectwo kierowcy zwrócone do organu, który je wydał", true),
  P("Formalności", "Urząd pracy powiadomiony o zakończeniu pracy cudzoziemca", true),
  P("System", "Konto w FleetStat zablokowane"),
  P("System", "Kierowca odpięty od auta"),
  P("System", "Status w kartotece: „Współpraca zakończona”"),
];

const WZORCE = { przyjecie: WZORZEC_PRZYJECIA, zakonczenie: WZORZEC_ZAKONCZENIA };
const losowyId = () => Math.random().toString(36).slice(2, 10);
const tekst = (x) => (x == null ? "" : String(x).trim());

export const nowaPozycjaListy = (extra = {}) => ({ id: losowyId(), grupa: "Inne", nazwa: "", zrobione: false, kiedy: "", kto: "", uwagi: "", ...extra });

/** Świeża lista z wzorca dla tego kierowcy: nic nieodhaczone; pozycje „cudzoziemskie” tylko u cudzoziemca. */
export function nowaListaKierowcy(rodzaj, k) {
  return (WZORCE[rodzaj] || []).filter(w => !w.cudzoziemiec || !!k?.cudzoziemiec).map(w => nowaPozycjaListy({ grupa: w.grupa, nazwa: w.nazwa }));
}

/** Odhaczenie zapisuje KTO i KIEDY; cofnięcie czyści oba pola (zostają uwagi). */
export function przelaczPozycje(lista, id, kto, dzisIso) {
  return lista.map(p => (p.id !== id ? p : p.zrobione ? { ...p, zrobione: false, kiedy: "", kto: "" } : { ...p, zrobione: true, kiedy: dzisIso, kto: tekst(kto) }));
}
export const ustawUwagi = (lista, id, uwagi) => lista.map(p => (p.id === id ? { ...p, uwagi: tekst(uwagi) } : p));
export const usunPozycje = (lista, id) => lista.filter(p => p.id !== id);
export function dodajPozycje(lista, nazwa, grupa) {
  const n = tekst(nazwa);
  return n ? [...lista, nowaPozycjaListy({ nazwa: n, grupa: tekst(grupa) || "Inne" })] : lista;
}

/** Postęp listy: ile odhaczone z ilu. */
export function postepListy(lista = []) {
  const zrobione = lista.filter(p => p.zrobione).length;
  return { zrobione, wszystkie: lista.length, komplet: lista.length > 0 && zrobione === lista.length };
}

/** Pozycje pogrupowane w kolejności pierwszego wystąpienia grupy (własne grupy usera też się mieszczą). */
export function wGrupach(lista = []) {
  const grupy = [];
  for (const p of lista) {
    let g = grupy.find(x => x.grupa === p.grupa);
    if (!g) { g = { grupa: p.grupa, pozycje: [] }; grupy.push(g); }
    g.pozycje.push(p);
  }
  return grupy;
}

/** Lista do zapisu w Firestore: tylko znane pola, żadnego `undefined`. */
export function listaDoZapisu(lista = []) {
  return lista.filter(p => tekst(p.nazwa)).map(p => ({
    id: tekst(p.id) || losowyId(), grupa: tekst(p.grupa) || "Inne", nazwa: tekst(p.nazwa),
    zrobione: !!p.zrobione, kiedy: tekst(p.kiedy), kto: tekst(p.kto), uwagi: tekst(p.uwagi),
  }));
}
