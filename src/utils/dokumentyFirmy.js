// dokumentyFirmy — dokumenty firmowe (XII.2026). Czysta logika, bez Reacta i Firebase.
//
// Założenie usera (3.12.2026): do „Dok. firmowych” trafiają dokumenty, które dotyczą FIRMY i nie są związane
// z jednym konkretnym autem — licencje, ubezpieczenia firmy, umowy z dostawcami, certyfikaty, dokumenty urzędowe.
// Dokumenty aut mają swoje miejsce w Pojazdach, dokumenty kierowców — w Kierowcach.
// Układ i kolory jak w panelu kierowców: jedno miejsce wgrywania, AI rozpoznaje rodzaj i czyta dane,
// człowiek zatwierdza. Terminy pilnuje panel i mail „Terminy” (poniedziałki i czwartki 7:00).
//
// Dane leżą tam, gdzie leżały: tablica `fleetv2_docs` w `fleet/data` (pola `type`, `label`, `expiryDate`…),
// więc dwa dokumenty sprzed przebudowy i wpisy z Pojazdy → „Wgraj dokument” są widoczne bez migracji.

export const GRUPY_FIRMOWE = ["Licencje i zezwolenia", "Ubezpieczenia firmy", "Umowy", "Certyfikaty i uprawnienia", "Dokumenty urzędowe", "Inne"];

// Identyfikatory `ocp`, `cargo`, `oc`, `licencja`, `zezwolenie`, `umowa_*`, `inne` są TE SAME co przed przebudową.
export const RODZAJE_FIRMOWE = [
  { id: "licencja", label: "Licencja wspólnotowa", group: "Licencje i zezwolenia" },
  { id: "zezwolenie", label: "Zezwolenie na wykonywanie zawodu przewoźnika", group: "Licencje i zezwolenia" },
  { id: "zezwolenie_inne", label: "Inne zezwolenie / koncesja", group: "Licencje i zezwolenia" },
  { id: "ocp", label: "OC przewoźnika (OCP)", group: "Ubezpieczenia firmy" },
  { id: "cargo", label: "Ubezpieczenie ładunku (cargo)", group: "Ubezpieczenia firmy" },
  { id: "oc", label: "OC działalności / polisa flotowa", group: "Ubezpieczenia firmy" },
  { id: "ubezpieczenie_inne", label: "Inne ubezpieczenie firmy", group: "Ubezpieczenia firmy" },
  { id: "umowa_leasing", label: "Umowa leasingu / finansowania (ramowa)", group: "Umowy" },
  { id: "umowa_gps", label: "Umowa GPS / monitoring", group: "Umowy" },
  { id: "umowa_paliwo", label: "Umowa na karty paliwowe / opłaty drogowe", group: "Umowy" },
  { id: "umowa_serwis", label: "Umowa serwisowa", group: "Umowy" },
  { id: "umowa_telekom", label: "Umowa telekomunikacyjna (telefony, internet)", group: "Umowy" },
  { id: "umowa_najem", label: "Umowa najmu (biuro, plac, magazyn)", group: "Umowy" },
  { id: "umowa_ksiegowa", label: "Umowa z biurem rachunkowym / kadrami", group: "Umowy" },
  { id: "umowa_inna", label: "Inna umowa", group: "Umowy" },
  { id: "certyfikat", label: "Certyfikat kompetencji zawodowych", group: "Certyfikaty i uprawnienia" },
  { id: "certyfikat_inny", label: "Inny certyfikat / uprawnienie", group: "Certyfikaty i uprawnienia" },
  { id: "rejestrowe", label: "Dokument rejestrowy (CEIDG, KRS, NIP, REGON)", group: "Dokumenty urzędowe" },
  { id: "zaswiadczenie", label: "Zaświadczenie (ZUS, urząd skarbowy, bank)", group: "Dokumenty urzędowe" },
  { id: "inne", label: "Inny dokument", group: "Inne" },
];
export const RODZAJ_FIRMOWY = Object.fromEntries(RODZAJE_FIRMOWE.map(r => [r.id, r]));
// Rodzaje sprzed przebudowy, których nie ma już na liście (dokumenty aut i kierowców) — żeby stary wpis miał nazwę.
const DAWNE = { ac: "AC", gap: "GAP", nnw: "NNW", assistance: "Assistance", przeglad: "Przegląd techniczny", tachlegalizacja: "Legalizacja tachografu", prawo_jazdy: "Prawo jazdy", karta_kierowcy: "Karta kierowcy" };

export const nazwaRodzaju = (typ) => RODZAJ_FIRMOWY[typ]?.label || DAWNE[typ] || "Inny dokument";
export const grupaRodzaju = (typ) => RODZAJ_FIRMOWY[typ]?.group || "Inne";

const tekst = (x) => (x == null ? "" : String(x).trim());
export const poprawnaData = (x) => /^\d{4}-\d{2}-\d{2}$/.test(tekst(x)) && !isNaN(Date.parse(`${x}T00:00:00`));
const data = (x) => { const s = tekst(x).slice(0, 10); return poprawnaData(s) && s >= "1990-01-01" && s <= "2100-12-31" ? s : ""; };
const DZIEN = 86400000;

/** Numer dokumentu — nowe wpisy mają `number`, starsze `policyNumber` albo `nrUmowy`. */
export const numerDokumentu = (d) => tekst(d?.number) || tekst(d?.policyNumber) || tekst(d?.nrUmowy);
/** Druga strona umowy / wystawca — nowe wpisy `kontrahent`, starsze polisy `insurer`. */
export const kontrahentDokumentu = (d) => tekst(d?.kontrahent) || tekst(d?.insurer);

export function pustyDokument() {
  return { type: "inne", label: "", number: "", kontrahent: "", issueDate: "", coverageStart: "", expiryDate: "", bezterminowo: false, okresWypowiedzenia: "", notes: "" };
}
/** Wpis z bazy → pola formularza. */
export function formularzZDokumentu(d) {
  return { ...pustyDokument(), type: RODZAJ_FIRMOWY[d.type] ? d.type : (d.type || "inne"), label: tekst(d.label), number: numerDokumentu(d), kontrahent: kontrahentDokumentu(d),
    issueDate: data(d.issueDate), coverageStart: data(d.coverageStart), expiryDate: data(d.expiryDate), bezterminowo: !!d.bezterminowo, okresWypowiedzenia: tekst(d.okresWypowiedzenia), notes: tekst(d.notes) };
}

/** Formularz → pola do bazy. Żadnego `undefined`; numer i kontrahent także w starych polach (stare widoki ich szukają). */
export function daneDokumentu(f) {
  const bezterminowo = !!f.bezterminowo;
  const number = tekst(f.number), kontrahent = tekst(f.kontrahent);
  return {
    type: tekst(f.type) || "inne", label: tekst(f.label).slice(0, 120), number, policyNumber: number, nrUmowy: number, kontrahent,
    issueDate: data(f.issueDate), coverageStart: data(f.coverageStart), expiryDate: bezterminowo ? "" : data(f.expiryDate), bezterminowo,
    okresWypowiedzenia: tekst(f.okresWypowiedzenia).slice(0, 80), notes: tekst(f.notes),
  };
}

export function bladDokumentu(f) {
  if (!tekst(f.label)) return "Wpisz nazwę dokumentu.";
  for (const [pole, nazwa] of [["issueDate", "Data dokumentu"], ["coverageStart", "Obowiązuje od"], ["expiryDate", "Ważny do"]]) {
    if (tekst(f[pole]) && !data(f[pole])) return `${nazwa}: nieprawidłowa data.`;
  }
  if (!f.bezterminowo && data(f.coverageStart) && data(f.expiryDate) && f.expiryDate < f.coverageStart) return "„Ważny do” wypada przed „Obowiązuje od”.";
  return "";
}

/** Dni do końca ważności (ujemne = po terminie); null, gdy dokument nie ma terminu. `dzis` = ms, północ lokalna. */
export function dniDoTerminu(d, dzis) {
  if (d?.bezterminowo || !poprawnaData(d?.expiryDate)) return null;
  return Math.round((Date.parse(`${d.expiryDate}T00:00:00`) - dzis) / DZIEN);
}

/** Dokumenty z terminem, najpilniejsze na górze. */
export function terminyFirmowe(docs = [], dzis) {
  return docs.map(d => ({ d, dni: dniDoTerminu(d, dzis) })).filter(x => x.dni != null).sort((a, b) => a.dni - b.dni);
}
export function licznikiFirmowe(docs = [], dzis) {
  const t = terminyFirmowe(docs, dzis);
  return { wszystkie: docs.length, poTerminie: t.filter(x => x.dni < 0).length, do30: t.filter(x => x.dni >= 0 && x.dni <= 30).length, do60: t.filter(x => x.dni > 30 && x.dni <= 60).length, bezTerminu: docs.length - t.length };
}

/** Dokumenty pogrupowane w kolejności grup; w grupie: najbliższy termin na górze, potem bez terminu. */
export function wGrupachFirmowych(docs = [], dzis) {
  const klucz = (d) => { const dni = dniDoTerminu(d, dzis); return dni == null ? 1e9 : dni; };
  return GRUPY_FIRMOWE.map(g => [g, docs.filter(d => grupaRodzaju(d.type) === g).sort((a, b) => klucz(a) - klucz(b) || tekst(a.label).localeCompare(tekst(b.label), "pl"))]).filter(([, l]) => l.length);
}

// ── Odczyt przez AI — wynik tylko WYPEŁNIA formularz; zapis robi człowiek. ──
export const PROMPT_FIRMOWY = `To skan, zdjęcie lub PDF dokumentu firmy transportowej (przewoźnika drogowego).
Rozpoznaj, co to za dokument, i przepisz z niego dane. Odpowiedz TYLKO w formacie JSON (bez markdown):
{
  "rodzaj": "DOKŁADNIE jeden identyfikator z listy poniżej",
  "tytul": "krótka nazwa dokumentu po polsku, do 70 znaków, np. „Polisa OCP PZU 2026/2027” albo „Umowa GPS — Widziszwszystko”",
  "numer": "numer dokumentu (licencji, polisy, umowy, zaświadczenia) albo null",
  "kontrahent": "druga strona umowy, ubezpieczyciel albo organ, który wydał dokument — albo null",
  "dataDokumentu": "data wystawienia / zawarcia YYYY-MM-DD albo null",
  "obowiazujeOd": "pierwszy dzień obowiązywania YYYY-MM-DD albo null",
  "waznyDo": "ostatni dzień ważności / obowiązywania YYYY-MM-DD albo null",
  "bezterminowo": true, gdy dokument wprost mówi, że jest bezterminowy albo umowa jest na czas nieokreślony; inaczej false,
  "okresWypowiedzenia": "okres wypowiedzenia tak, jak stoi w umowie (np. „3 miesiące”) albo null",
  "rejestracja": "numer rejestracyjny pojazdu, jeśli dokument dotyczy JEDNEGO konkretnego pojazdu; inaczej null",
  "kierowca": "imię i nazwisko, jeśli to dokument osobisty kierowcy (prawo jazdy, karta kierowcy, badania, umowa z kierowcą); inaczej null",
  "coToJest": "jedno zdanie: co to za dokument"
}
Lista rodzajów (identyfikator — znaczenie):
${RODZAJE_FIRMOWE.map(r => `- ${r.id} — ${r.label}`).join("\n")}
Wskazówki:
- licencja wspólnotowa na międzynarodowy przewóz drogowy rzeczy → licencja (ważność: data „ważna do”); wypis z licencji dotyczy jednego pojazdu — podaj wtedy rejestrację,
- zezwolenie na wykonywanie zawodu przewoźnika drogowego → zezwolenie (zwykle bezterminowe),
- polisa odpowiedzialności cywilnej przewoźnika → ocp; ubezpieczenie ładunku → cargo; polisa OC/AC JEDNEGO pojazdu to dokument pojazdu — podaj rejestrację,
- waznyDo dla polisy = koniec okresu ubezpieczenia; dla umowy na czas określony = ostatni dzień umowy,
- faktura, paragon, rachunek to nie jest dokument firmowy do tej kartoteki → rodzaj "inne" i napisz to w coToJest,
- gdy nic nie pasuje albo nie masz pewności → inne (nie zgaduj).
Przepisuj DOKŁADNIE z dokumentu. Dat nie wyliczaj i nie zgaduj — czego nie ma w treści, zwróć jako null.`;

/** Odczyt AI → pola formularza + uwagi do pokazania nad formularzem. `nazwaPliku` = nazwa zapasowa. */
export function dokumentZOdczytu(odp, nazwaPliku = "") {
  const o = odp && typeof odp === "object" ? odp : {};
  const uwagi = [];
  const od = data(o.obowiazujeOd), wazny = data(o.waznyDo), wystawiony = data(o.dataDokumentu);
  const bezterminowo = o.bezterminowo === true && !wazny;
  if (tekst(o.rejestracja)) uwagi.push({ waga: "uwaga", tekst: `Dokument wygląda na przypisany do jednego auta (${tekst(o.rejestracja)}). Dokumenty aut wgrywa się w Pojazdach — tam trafią na kartę auta i do jego terminów.` });
  if (tekst(o.kierowca)) uwagi.push({ waga: "uwaga", tekst: `To wygląda na dokument kierowcy (${tekst(o.kierowca)}). Dokumenty kierowców wgrywa się w panelu Kierowcy.` });
  if (!RODZAJ_FIRMOWY[o.rodzaj]) uwagi.push({ waga: "uwaga", tekst: "AI nie rozpoznało rodzaju dokumentu — wybierz go z listy." });
  if (wazny && od && wazny < od) uwagi.push({ waga: "pilne", tekst: "Odczytany koniec ważności wypada przed początkiem — sprawdź obie daty na dokumencie." });
  if (wazny && wystawiony && wazny < wystawiony) uwagi.push({ waga: "pilne", tekst: "Odczytany koniec ważności wypada przed datą dokumentu — sprawdź datę „ważny do”." });
  if (!wazny && !bezterminowo) uwagi.push({ waga: "info", tekst: "Nie udało się odczytać terminu ważności. Wpisz datę albo zaznacz „bezterminowo”." });
  return {
    pola: { ...pustyDokument(), type: RODZAJ_FIRMOWY[o.rodzaj] ? o.rodzaj : "inne", label: tekst(o.tytul).slice(0, 120) || tekst(nazwaPliku).replace(/\.[^.]+$/, ""),
      number: tekst(o.numer), kontrahent: tekst(o.kontrahent), issueDate: wystawiony, coverageStart: od, expiryDate: wazny, bezterminowo, okresWypowiedzenia: tekst(o.okresWypowiedzenia) },
    uwagi, coToJest: tekst(o.coToJest),
  };
}
