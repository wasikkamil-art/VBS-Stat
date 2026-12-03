// pracownicy — kartoteka pracowników biura w panelu „Moja firma” (XII.2026). Czysta logika.
//
// Ustalenia z userem (3.12.2026): osobna kartoteka niezależna od kont FleetStat (spedytorzy kont nie mają),
// widoczna i edytowana tylko przez admina; każdy pracownik przypisany do działu: spedycja, dyspozytor,
// administracja biurowa albo inne. Kierowcy mają własną kartotekę (`kierowcy`) — tutaj ich nie ma.
// Dane: kolekcja `pracownicy/{id}`.

export const DZIALY = [
  { id: "spedycja", label: "Spedycja" },
  { id: "dyspozytor", label: "Dyspozytorzy" },
  { id: "administracja", label: "Administracja biurowa" },
  { id: "inne", label: "Inne" },
];
export const DZIAL = Object.fromEntries(DZIALY.map(d => [d.id, d]));
export const STATUSY_PRACOWNIKA = [{ id: "pracuje", label: "Pracuje" }, { id: "zakonczony", label: "Współpraca zakończona" }];

const t = (x) => String(x ?? "").trim();
export const nazwaPracownika = (p) => `${t(p?.imie)} ${t(p?.nazwisko)}`.trim() || t(p?.email) || "pracownik";
export const inicjaly = (p) => (`${t(p?.imie)[0] || ""}${t(p?.nazwisko)[0] || ""}`.toUpperCase() || "?");

export function pustyPracownik() {
  return { imie: "", nazwisko: "", stanowisko: "", dzial: "inne", telefon: "", email: "", status: "pracuje", uwagi: "" };
}
/** Formularz → pola do bazy; żadnego `undefined`. */
export function danePracownika(f) {
  return {
    imie: t(f.imie), nazwisko: t(f.nazwisko), stanowisko: t(f.stanowisko), dzial: DZIAL[f.dzial] ? f.dzial : "inne",
    telefon: t(f.telefon), email: t(f.email).toLowerCase(), status: f.status === "zakonczony" ? "zakonczony" : "pracuje", uwagi: t(f.uwagi),
  };
}
export function bladPracownika(f, pozostali = []) {
  const d = danePracownika(f);
  if (!d.imie && !d.nazwisko) return "Wpisz imię lub nazwisko.";
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) return "E-mail wygląda na nieprawidłowy.";
  if (d.email && pozostali.some(p => t(p.email).toLowerCase() === d.email)) return "Inny pracownik ma już ten e-mail.";
  return "";
}

const bezOgonkow = (s) => t(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l");
/**
 * Konto FleetStat pracownika: najpierw po e-mailu, a gdy go nie ma w kartotece — po imieniu i nazwisku
 * (obie części muszą wystąpić w nazwie konta). Zwraca konto albo null. Niczego nie nadaje — tylko pokazuje.
 */
export function kontoPracownika(p, konta = []) {
  const email = t(p?.email).toLowerCase();
  if (email) return konta.find(k => t(k.email).toLowerCase() === email) || null;
  const im = bezOgonkow(p?.imie), nz = bezOgonkow(p?.nazwisko);
  if (!im || !nz) return null;
  const pasuje = konta.filter(k => { const n = bezOgonkow(k.displayName || k.name || ""); return n.includes(im) && n.includes(nz); });
  return pasuje.length === 1 ? pasuje[0] : null;
}

/** Lista do tabeli: pracujący na górze, w dziale po nazwisku. `filtr` = { dzial: "wszystkie" | id, szukaj } */
export function listaPracownikow(pracownicy = [], { dzial = "wszystkie", szukaj = "" } = {}) {
  const q = bezOgonkow(szukaj);
  return pracownicy
    .filter(p => (dzial === "wszystkie" || (DZIAL[p.dzial] ? p.dzial : "inne") === dzial))
    .filter(p => !q || bezOgonkow(`${p.imie} ${p.nazwisko} ${p.stanowisko} ${p.email} ${p.telefon}`).includes(q))
    .sort((a, b) => (a.status === "zakonczony") - (b.status === "zakonczony") || t(a.nazwisko).localeCompare(t(b.nazwisko), "pl") || t(a.imie).localeCompare(t(b.imie), "pl"));
}
export function licznikiDzialow(pracownicy = []) {
  const zywi = pracownicy.filter(p => p.status !== "zakonczony");
  return Object.fromEntries([["wszystkie", zywi.length], ...DZIALY.map(d => [d.id, zywi.filter(p => (DZIAL[p.dzial] ? p.dzial : "inne") === d.id).length])]);
}
