// zadaniaAuta — „Do zrobienia na bazie": lista prac przy aucie (opony, olej, naprawy) wpisywana
// przez biuro z kafelka Przeglądu. Jedno zadanie = jeden dokument w kolekcji `zadaniaAuta`:
//   { vehicleId, plate, tytul, opis, termin: "YYYY-MM-DD" | "", status: "otwarte" | "zrobione" | "usuniete",
//     zrobioneAt, zrobioneBy, zalaczniki: [{ id, url, nazwa, path, ts, kto }],
//     zrobioneKomentarz: "co zrobiono" (wpisany przy zamykaniu; cofnięcie czyści, w chronologii zostaje),
//     gasnice: [{ waznaDo, opis }] (tylko zadanie o gaśnicach — odczyt zatwierdzony przy zamykaniu),
//     powiadom: [e-maile osób z biura, które dostają maile o TYM zadaniu],
//     historia: [{ id, ts, kto, typ, opis }], createdAt, createdBy, updatedAt, updatedBy }
// Ustalenia usera 20.11.2026: termin jest OBOWIĄZKOWY (auto stoi na bazie np. 3 dni — tyle jest czasu);
// termin można przestawić tylko z notatką „dlaczego" — zostaje ślad kto, z jakiej daty na jaką i powód.
// Maile wysyłają Cloud Functions (`functions/lib/zadaniaAuta.js`): od razu po dodaniu, od razu po zmianie
// terminu i codziennie 7:00 pon–pt, dopóki zadanie nie jest odhaczone.
// „Usunięcie" to status, nie skasowanie dokumentu — inaczej zdarzenia znikałyby z chronologii.
// Tu sama logika (bez Firebase i bez Reacta), żeby dało się ją sprawdzić skryptem.

export const ZADANIE_GASNICE = "Sprawdzenie terminu gaśnic";
export const PODPOWIEDZI_ZADAN = ["Zmiana opon", "Wymiana oleju", "Przegląd", "Naprawa", "Mycie", ZADANIE_GASNICE];

const losowe = () => Math.random().toString(36).slice(2, 10);

export const TYPY_ZDARZEN = {
  dodano: "Dodano",
  edytowano: "Zmieniono",
  termin: "Zmieniono termin",
  zrobione: "Zrobione",
  cofnieto: "Cofnięto wykonanie",
  zalacznik: "Dodano plik",
  usunieto: "Usunięto",
};

// Wpis do chronologii. `ts` w ISO — wpisy idą do tablicy przez arrayUnion, a tam serverTimestamp nie działa.
export const wpisHistorii = (typ, kto, opis = "", teraz = new Date()) => ({
  id: losowe(), ts: teraz.toISOString(), kto: kto || "", typ, opis: opis || "",
});

export const dzisIso = (d = new Date()) => {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; // data LOKALNA, nie UTC
};

export const czyPoTerminie = (z, dzis = dzisIso()) => z.status === "otwarte" && !!z.termin && z.termin < dzis;

// Konta, których NIE pokazujemy na liście „Powiadom e-mailem" i na które maile nie idą.
// `deoen` = zapasowy admin na wypadek zgubienia hasła (user, 20.11.2026) — nikt tej skrzynki nie czyta.
// Dopasowanie po części adresu przed „@". Ta sama lista jest w `functions/lib/zadaniaAuta.js`.
export const KONTA_BEZ_POWIADOMIEN = ["deoen"];
export const czyPowiadamiac = (email) => !KONTA_BEZ_POWIADOMIEN.includes(String(email || "").trim().toLowerCase().split("@")[0]);

export const czystaLista = (emaile) => [...new Set((emaile || []).map(e => (e || "").trim().toLowerCase()).filter(Boolean))].sort();

// Nowe zadanie gotowe do zapisu. Zwraca null, gdy nie ma tytułu albo terminu.
export const noweZadanie = (v, { tytul, opis = "", termin = "", powiadom = [] }, kto, teraz = new Date()) => {
  const t = (tytul || "").trim();
  if (!t || !termin) return null;
  const ts = teraz.toISOString();
  return {
    vehicleId: v.id, plate: v.plate || "", tytul: t, opis: (opis || "").trim(), termin: termin || "",
    status: "otwarte", zrobioneAt: null, zrobioneBy: "", zalaczniki: [], powiadom: czystaLista(powiadom),
    historia: [wpisHistorii("dodano", kto, `termin ${termin}`, teraz)],
    createdAt: ts, createdBy: kto || "", updatedAt: ts, updatedBy: kto || "",
  };
};

// Co się zmieniło przy edycji (poza terminem) — tekst do chronologii. Pusty string = nic.
export const opisZmian = (stare, nowe) => {
  const z = [];
  if ("tytul" in nowe && (nowe.tytul || "").trim() !== (stare.tytul || "")) z.push(`nazwa: „${stare.tytul || ""}” → „${(nowe.tytul || "").trim()}”`);
  if ("opis" in nowe && (nowe.opis || "").trim() !== (stare.opis || "")) z.push("opis");
  if ("powiadom" in nowe && czystaLista(nowe.powiadom).join() !== czystaLista(stare.powiadom).join()) z.push(`powiadomienia: ${czystaLista(nowe.powiadom).map(e => e.split("@")[0]).join(", ") || "nikt"}`);
  return z.join("; ");
};

// Edycja zadania → { pola, wpisy } do zapisu albo { blad }. Zmiana terminu wymaga powodu
// i dostaje WŁASNY wpis w chronologii (z, na, powod) — to on jest „śladem, kto przedłużył i dlaczego".
export const przygotujEdycje = (stare, nowe, kto, teraz = new Date()) => {
  const pola = { tytul: (nowe.tytul || "").trim(), opis: (nowe.opis || "").trim(), termin: nowe.termin || "", powiadom: czystaLista(nowe.powiadom ?? stare.powiadom) };
  if (!pola.tytul) return { blad: "Zadanie musi mieć nazwę." };
  if (!pola.termin) return { blad: "Zadanie musi mieć termin." };
  const wpisy = [];
  if (pola.termin !== (stare.termin || "")) {
    const powod = (nowe.powod || "").trim();
    if (!powod) return { blad: "Zmiana terminu wymaga notatki — wpisz, dlaczego." };
    wpisy.push({ ...wpisHistorii("termin", kto, `${stare.termin || "brak"} → ${pola.termin} — ${powod}`, teraz), z: stare.termin || "", na: pola.termin, powod });
  }
  const co = opisZmian(stare, pola);
  if (co) wpisy.push(wpisHistorii("edytowano", kto, co, teraz));
  return { pola, wpisy };
};

// Ostatnia zmiana terminu (do pokazania w tabeli pod datą) albo null.
export const ostatniaZmianaTerminu = (z) => (z.historia || []).filter(h => h.typ === "termin").sort((a, b) => (b.ts || "").localeCompare(a.ts || ""))[0] || null;

// Otwarte: najpierw z terminem (najbliższy na górze), potem bez terminu wg kolejności dodania.
// Zrobione: ostatnio wykonane na górze.
export const podzielZadania = (zadania) => {
  const otwarte = zadania.filter(z => z.status === "otwarte").sort((a, b) => {
    if (!!a.termin !== !!b.termin) return a.termin ? -1 : 1;
    return (a.termin || "").localeCompare(b.termin || "") || (a.createdAt || "").localeCompare(b.createdAt || "");
  });
  const zrobione = zadania.filter(z => z.status === "zrobione")
    .sort((a, b) => (b.zrobioneAt || "").localeCompare(a.zrobioneAt || ""));
  return { otwarte, zrobione };
};

// Licznik na kafelek Przeglądu: { [vehicleId]: { otwarte, poTerminie } }
export const licznikiZadan = (zadania, dzis = dzisIso()) => {
  const m = {};
  for (const z of zadania) {
    if (z.status !== "otwarte") continue;
    const l = m[z.vehicleId] || (m[z.vehicleId] = { otwarte: 0, poTerminie: 0 });
    l.otwarte++;
    if (czyPoTerminie(z, dzis)) l.poTerminie++;
  }
  return m;
};

// Chronologia auta: zdarzenia wszystkich zadań (także usuniętych) w jednej osi, najnowsze na górze.
export const chronologiaZadan = (zadania) => zadania
  .flatMap(z => (z.historia || []).map(h => ({ ...h, zadanieId: z.id, tytul: z.tytul })))
  .sort((a, b) => (b.ts || "").localeCompare(a.ts || ""));

// ── ZAMYKANIE Z KOMENTARZEM (user, 15.12.2026) ─────────────────────────────────────────────
// Komentarz jest opcjonalny. Trafia do zadania (widać go w tabeli) i do chronologii.
export const przygotujZamkniecie = (kto, { komentarz = "", gasnice = [], terminGasnicy = "" } = {}, teraz = new Date()) => {
  const tekst = (komentarz || "").trim();
  const lista = (gasnice || []).map(g => ({ waznaDo: g.waznaDo || "", opis: g.opis || "" }));
  const wpis = wpisHistorii("zrobione", kto, [tekst, terminGasnicy && `termin gaśnic na karcie auta: ${terminGasnicy}`].filter(Boolean).join(" · "), teraz);
  return { pola: { status: "zrobione", zrobioneAt: wpis.ts, zrobioneBy: kto || "", zrobioneKomentarz: tekst, gasnice: lista }, wpis };
};

// ── TERMIN GAŚNIC ZE ZDJĘCIA (user, 15.12.2026) ────────────────────────────────────────────
// Zadanie rozpoznajemy po nazwie, więc działa też dla wpisanych ręcznie („sprawdzenie terminu gasnic").
export const czyZadanieGasnic = (z) => /ga[sś]nic/i.test(z?.tytul || "");

// Wspólna wskazówka: checklista i Pojazdy → „Wgraj dokument" mają czytać naklejkę tak samo.
export const WSKAZOWKA_NABITEJ_DATY = "Na naklejce gaśnicy miesiąc i rok bywają zaznaczone kropką, nabiciem, wycięciem, dziurką albo przekreśleniem przy miesiącach (I–XII albo 1–12) i przy roku — odczytaj ZAZNACZONE pozycje, nie wszystkie wydrukowane. Częsty układ: DWIE tabelki jedna pod drugą, górna „Data przeglądu technicznego”, dolna „Termin następnego przeglądu”. W każdej lata stoją w wierszach po lewej (zaznaczenie w kolumnie obok roku), a miesiące w nagłówku u góry (zaznaczenie w kolumnie pod miesiącem, niezależnie od wiersza). Czytaj każdą tabelkę OSOBNO: najpierw rok, którego wiersz ma znak, potem miesiąc, pod którym jest znak. Termin ważności bierz TYLKO z tabelki następnego przeglądu. Znaki przy numerze konserwatora pomiń. Zdjęcie bywa obrócone, a część napisów ucięta lub zasłonięta.";

export const PROMPT_GASNICA = `To zdjęcie gaśnicy samochodowej albo jej etykiety kontrolnej / naklejki przeglądu (może być też protokół przeglądu gaśnic).
Odczytaj, do kiedy gaśnica jest ważna. Odpowiedz TYLKO w formacie JSON (bez markdown):
{
  "czyGasnica": true albo false,
  "nastepnyPrzeglad": "termin następnego przeglądu / data ważności: YYYY-MM-DD, a gdy na etykiecie jest tylko miesiąc i rok — YYYY-MM; null, gdy go nie widać",
  "ostatniPrzeglad": "data ostatniego przeglądu / kontroli / legalizacji: YYYY-MM-DD albo YYYY-MM; null, gdy jej nie widać",
  "typ": "typ gaśnicy, np. GP-2x ABC, GP-6 — albo null",
  "numer": "numer fabryczny gaśnicy albo null",
  "coWidac": "jedno krótkie zdanie: co jest na zdjęciu i z którego napisu pochodzi termin"
}
Wskazówki:
- ${WSKAZOWKA_NABITEJ_DATY}
- „Data następnego przeglądu”, „Następna kontrola”, „Ważne do” → nastepnyPrzeglad. „Data przeglądu”, „Data kontroli”, „Data legalizacji” → ostatniPrzeglad.
- Rok produkcji na butli to ani jedno, ani drugie — nie podawaj go jako terminu.
- Terminu NIE wyliczaj z daty ostatniego przeglądu. Czego nie widać albo czego nie da się odczytać na pewno, zwróć jako null.`;

const dwie = (n) => String(n).padStart(2, "0");
// „2027-05-14" → ta sama data; „2027-05" → ostatni dzień miesiąca; reszta → "".
export const dataZEtykiety = (x) => {
  const m = /^(20\d{2})-(\d{2})(?:-(\d{2}))?$/.exec(String(x ?? "").trim());
  if (!m) return "";
  const [rok, mies] = [Number(m[1]), Number(m[2])];
  if (mies < 1 || mies > 12) return "";
  const ost = new Date(rok, mies, 0).getDate();
  const d = m[3] ? Number(m[3]) : ost;
  return d >= 1 && d <= ost ? `${m[1]}-${m[2]}-${dwie(d)}` : "";
};

// Odczyt AI → propozycja do zatwierdzenia: { waznaDo, opis, uwagi: [] }. Termin jest pusty, gdy nie wynika z etykiety.
export const gasnicaZOdczytu = (odp, dzis = dzisIso()) => {
  const o = odp && typeof odp === "object" ? odp : {};
  const uwagi = [];
  const txt = (x) => (x == null ? "" : String(x).trim());
  let waznaDo = dataZEtykiety(o.nastepnyPrzeglad);
  const ostatni = dataZEtykiety(o.ostatniPrzeglad);
  if (o.czyGasnica === false) { uwagi.push("Na zdjęciu nie widać gaśnicy ani jej etykiety."); waznaDo = ""; }
  if (waznaDo && ostatni && waznaDo <= ostatni) { uwagi.push("Odczytany termin wypada przed ostatnim przeglądem — wpisz datę z etykiety."); waznaDo = ""; }
  if (waznaDo && /^\d{4}-\d{2}$/.test(txt(o.nastepnyPrzeglad))) uwagi.push("Na etykiecie jest tylko miesiąc i rok — przyjęto ostatni dzień miesiąca.");
  if (waznaDo && waznaDo < dzis) uwagi.push("Gaśnica jest PO TERMINIE.");
  if (!waznaDo && o.czyGasnica !== false && !uwagi.length) uwagi.push(ostatni ? `Widać tylko datę ostatniego przeglądu (${ostatni.split("-").reverse().join(".")}) — termin następnego wpisz ręcznie.` : "Nie udało się odczytać terminu — wpisz datę ręcznie.");
  return { waznaDo, opis: [txt(o.typ), txt(o.numer) && `nr ${txt(o.numer)}`].filter(Boolean).join(", "), coWidac: txt(o.coWidac), uwagi };
};

// W aucie są DWIE gaśnice (user, 15.12.2026) → dwa pola na karcie auta.
export const POLA_GASNIC = ["gasnicaExpiry", "gasnica2Expiry"];
// Które pole zajmuje pojedyncza odczytana gaśnica: puste, a gdy oba zajęte — to z wcześniejszym terminem (odnowienie).
export const poleGasnicy = (v) => {
  const [a, b] = POLA_GASNIC.map(k => v?.[k] || "");
  return !a ? POLA_GASNIC[0] : !b ? POLA_GASNIC[1] : b < a ? POLA_GASNIC[1] : POLA_GASNIC[0];
};
// Odczytane gaśnice → pola karty. Przy więcej niż dwóch pilnujemy tych, które wygasają najwcześniej.
export const gasniceNaKarte = (v, lista) => {
  const daty = (lista || []).map(g => g.waznaDo).filter(Boolean);
  if (!daty.length) return {};
  if (daty.length === 1) return { [poleGasnicy(v)]: daty[0] };
  const dwa = daty.length === 2 ? daty : [...daty].sort().slice(0, 2);
  return { [POLA_GASNIC[0]]: dwa[0], [POLA_GASNIC[1]]: dwa[1] };
};
export const najblizszaGasnica = (lista) => (lista || []).map(g => g.waznaDo).filter(Boolean).sort()[0] || "";
