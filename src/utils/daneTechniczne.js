// Dane techniczne auta ze świadectwa zgodności WE (COC) — zgłoszenie usera 29.12.2026:
// „bardzo dokładny odczyt i to najlepiej na jakiejś tabeli z tymi danymi”, wybrany wariant: skrót + pełna tabela.
//
// Zasady:
//  • dokładność: skan czytany jest DWA RAZY niezależnie, a `zestawOdczyty` porównuje wyniki rubryka po rubryce.
//    Rozjazd nie jest rozstrzygany przez program — pole dostaje stan „rozni” i sprawdza je człowiek ze skanem;
//  • dane żyją w opisie dokumentu (`vehicleDocs/{id}.daneTechniczne`), NIE w karcie auta. COC bywa wystawione
//    na samo podwozie („pojazd niekompletny”), więc jego masy nie mogą nadpisać ładowności z dowodu;
//  • klucze rubryk są nasze i stałe — dzięki temu dwa odczyty da się porównać, a zapis nie zależy od tego,
//    jak AI nazwie pole. Rubryki spoza listy trafiają do `dodatkowe`.

export const GRUPY_DANYCH = ["Identyfikacja", "Osie i koła", "Wymiary", "Masy", "Silnik i napęd", "Opony i zawieszenie", "Sprzęg", "Środowisko", "Pozostałe"];

/** `k` = klucz w zapisie, `nr` = numer rubryki na świadectwie, `skrot: true` = pokazywane w skrócie nad tabelą. */
export const RUBRYKI = [
  { k: "marka", nr: "0.1", nazwa: "Marka", grupa: "Identyfikacja", skrot: true },
  { k: "typ", nr: "0.2", nazwa: "Typ", grupa: "Identyfikacja" },
  { k: "wariant", nr: "0.2", nazwa: "Wariant", grupa: "Identyfikacja" },
  { k: "wersja", nr: "0.2", nazwa: "Wersja", grupa: "Identyfikacja" },
  { k: "nazwaHandlowa", nr: "0.2.1", nazwa: "Nazwa handlowa", grupa: "Identyfikacja", skrot: true },
  { k: "kategoria", nr: "0.4", nazwa: "Kategoria pojazdu", grupa: "Identyfikacja", skrot: true },
  { k: "producent", nr: "0.5", nazwa: "Producent (nazwa i adres)", grupa: "Identyfikacja" },
  { k: "tabliczki", nr: "0.6", nazwa: "Umiejscowienie tabliczek znamionowych", grupa: "Identyfikacja" },
  { k: "miejsceVin", nr: "0.6", nazwa: "Umiejscowienie numeru VIN", grupa: "Identyfikacja" },
  { k: "vin", nr: "0.10", nazwa: "Numer identyfikacyjny pojazdu (VIN)", grupa: "Identyfikacja", mono: true },
  { k: "dataProdukcji", nr: "0.11", nazwa: "Data produkcji", grupa: "Identyfikacja", data: true, skrot: true },
  { k: "homologacja", nr: "", nazwa: "Numer homologacji typu", grupa: "Identyfikacja", mono: true },
  { k: "dataHomologacji", nr: "", nazwa: "Homologacja wydana dnia", grupa: "Identyfikacja", data: true },
  { k: "nrSwiadectwa", nr: "", nazwa: "Numer świadectwa", grupa: "Identyfikacja", mono: true },
  { k: "dataSwiadectwa", nr: "", nazwa: "Data świadectwa", grupa: "Identyfikacja", data: true },

  { k: "osieKola", nr: "1", nazwa: "Liczba osi i kół", grupa: "Osie i koła" },
  { k: "osieBlizniacze", nr: "1.1", nazwa: "Osie z kołami bliźniaczymi (liczba i położenie)", grupa: "Osie i koła" },
  { k: "osieKierowane", nr: "2", nazwa: "Osie kierowane (liczba, położenie)", grupa: "Osie i koła" },
  { k: "osieNapedowe", nr: "3", nazwa: "Osie napędowe (liczba, położenie, współpraca)", grupa: "Osie i koła" },
  { k: "automatyzacja", nr: "3.1", nazwa: "Pojazd zautomatyzowany", grupa: "Osie i koła" },

  { k: "rozstawOsi", nr: "4", nazwa: "Rozstaw osi", grupa: "Wymiary", jedn: "mm", skrot: true },
  { k: "odstepOsi12", nr: "4.1", nazwa: "Odstęp między osiami 1–2", grupa: "Wymiary", jedn: "mm" },
  { k: "odstepOsi23", nr: "4.1", nazwa: "Odstęp między osiami 2–3", grupa: "Wymiary", jedn: "mm" },
  { k: "dlugoscMax", nr: "5.1", nazwa: "Maksymalna dopuszczalna długość", grupa: "Wymiary", jedn: "mm", skrot: true },
  { k: "dlugosc", nr: "5", nazwa: "Długość", grupa: "Wymiary", jedn: "mm" },
  { k: "kabinaWydluzona", nr: "5.2", nazwa: "Wydłużona kabina (art. 9a dyrektywy 96/53/WE)", grupa: "Wymiary" },
  { k: "aerodynamika", nr: "5.3", nazwa: "Wyposażenie lub urządzenie aerodynamiczne", grupa: "Wymiary" },
  { k: "szerokoscMax", nr: "6.1", nazwa: "Maksymalna dopuszczalna szerokość", grupa: "Wymiary", jedn: "mm", skrot: true },
  { k: "szerokosc", nr: "6", nazwa: "Szerokość", grupa: "Wymiary", jedn: "mm" },
  { k: "wysokosc", nr: "7", nazwa: "Wysokość", grupa: "Wymiary", jedn: "mm" },
  { k: "wysuniecieSiodla", nr: "8", nazwa: "Wysunięcie siodła pojazdu ciągnącego", grupa: "Wymiary", jedn: "mm" },
  { k: "dlugoscLadunkowa", nr: "11", nazwa: "Długość przestrzeni ładunkowej", grupa: "Wymiary", jedn: "mm" },
  { k: "zwisTylnyMax", nr: "12.1", nazwa: "Maksymalny dopuszczalny zwis tylny", grupa: "Wymiary", jedn: "mm" },

  { k: "masaGotowego", nr: "13 / 14", nazwa: "Masa pojazdu gotowego do jazdy", grupa: "Masy", jedn: "kg", skrot: true },
  { k: "masaGotowegoOs1", nr: "13.1 / 14.1", nazwa: "— z tego na oś 1", grupa: "Masy", jedn: "kg" },
  { k: "masaGotowegoOs2", nr: "13.1 / 14.1", nazwa: "— z tego na oś 2", grupa: "Masy", jedn: "kg" },
  { k: "masaGotowegoOs3", nr: "13.1 / 14.1", nazwa: "— z tego na oś 3", grupa: "Masy", jedn: "kg" },
  { k: "masaRzeczywista", nr: "13.2", nazwa: "Masa rzeczywista pojazdu", grupa: "Masy", jedn: "kg" },
  { k: "masaPoSkompletowaniu", nr: "15", nazwa: "Minimalna masa pojazdu po skompletowaniu", grupa: "Masy", jedn: "kg" },
  { k: "masaPoSkompletowaniuOs1", nr: "15.1", nazwa: "— z tego na oś 1", grupa: "Masy", jedn: "kg" },
  { k: "masaPoSkompletowaniuOs2", nr: "15.1", nazwa: "— z tego na oś 2", grupa: "Masy", jedn: "kg" },
  { k: "dmc", nr: "16.1", nazwa: "Technicznie dopuszczalna maksymalna masa całkowita", grupa: "Masy", jedn: "kg", skrot: true },
  { k: "naciskOs1", nr: "16.2", nazwa: "Technicznie dopuszczalna masa na oś 1", grupa: "Masy", jedn: "kg", skrot: true },
  { k: "naciskOs2", nr: "16.2", nazwa: "Technicznie dopuszczalna masa na oś 2", grupa: "Masy", jedn: "kg", skrot: true },
  { k: "naciskOs3", nr: "16.2", nazwa: "Technicznie dopuszczalna masa na oś 3", grupa: "Masy", jedn: "kg" },
  { k: "dmcZespolu", nr: "16.4", nazwa: "Technicznie dopuszczalna maksymalna masa zespołu pojazdów", grupa: "Masy", jedn: "kg", skrot: true },
  { k: "dmcRejestracyjna", nr: "17.1", nazwa: "Maksymalna masa całkowita do celów rejestracyjnych", grupa: "Masy", jedn: "kg" },
  { k: "przyczepaDyszel", nr: "18.1", nazwa: "Masa ciągnięta — przyczepa z dyszlem", grupa: "Masy", jedn: "kg", skrot: true },
  { k: "naczepa", nr: "18.2", nazwa: "Masa ciągnięta — naczepa", grupa: "Masy", jedn: "kg" },
  { k: "przyczepaOsCentralna", nr: "18.3", nazwa: "Masa ciągnięta — przyczepa z osią centralną", grupa: "Masy", jedn: "kg" },
  { k: "przyczepaSztywnyDyszel", nr: "18.3.1", nazwa: "Masa ciągnięta — przyczepa ze sztywnym dyszlem", grupa: "Masy", jedn: "kg" },
  { k: "przyczepaBezHamulca", nr: "18.4", nazwa: "Masa ciągnięta — przyczepa bez hamulca", grupa: "Masy", jedn: "kg", skrot: true },
  { k: "obciazenieSprzegu", nr: "19", nazwa: "Maksymalne obciążenie statyczne w punkcie sprzęgu", grupa: "Masy", jedn: "kg" },

  { k: "producentSilnika", nr: "20", nazwa: "Producent silnika", grupa: "Silnik i napęd" },
  { k: "kodSilnika", nr: "21", nazwa: "Kod silnika oznaczony na silniku", grupa: "Silnik i napęd", mono: true },
  { k: "zasadaDzialania", nr: "22", nazwa: "Zasada działania", grupa: "Silnik i napęd" },
  { k: "elektryczny", nr: "23", nazwa: "Wyłącznie elektryczny", grupa: "Silnik i napęd" },
  { k: "hybryda", nr: "23.1", nazwa: "Klasa pojazdu hybrydowego", grupa: "Silnik i napęd" },
  { k: "cylindry", nr: "24", nazwa: "Liczba i położenie cylindrów", grupa: "Silnik i napęd" },
  { k: "pojemnosc", nr: "25", nazwa: "Pojemność skokowa silnika", grupa: "Silnik i napęd", jedn: "cm³", skrot: true },
  { k: "paliwo", nr: "26", nazwa: "Paliwo", grupa: "Silnik i napęd", skrot: true },
  { k: "rodzajZasilania", nr: "26.1", nazwa: "Jedno- / dwupaliwowy / flex fuel", grupa: "Silnik i napęd" },
  { k: "moc", nr: "27.1", nazwa: "Maksymalna moc netto", grupa: "Silnik i napęd", jedn: "kW", skrot: true },
  { k: "obrotyMocy", nr: "27.1", nazwa: "— przy obrotach", grupa: "Silnik i napęd", jedn: "obr./min" },
  { k: "skrzynia", nr: "28", nazwa: "Skrzynia biegów (rodzaj)", grupa: "Silnik i napęd", skrot: true },
  { k: "predkoscMax", nr: "29", nazwa: "Prędkość maksymalna", grupa: "Silnik i napęd", jedn: "km/h", skrot: true },

  { k: "osiePodnoszone", nr: "31", nazwa: "Położenie osi podnoszonej(-ych)", grupa: "Opony i zawieszenie" },
  { k: "osiePrzenoszace", nr: "32", nazwa: "Położenie osi przenoszącej(-ych) obciążenie", grupa: "Opony i zawieszenie" },
  { k: "zawieszeniePneumatyczne", nr: "33", nazwa: "Oś napędowa z zawieszeniem pneumatycznym lub równoważnym", grupa: "Opony i zawieszenie" },
  { k: "oponyOs1", nr: "35", nazwa: "Opony i koła — oś 1", grupa: "Opony i zawieszenie", skrot: true },
  { k: "oponyOs2", nr: "35", nazwa: "Opony i koła — oś 2", grupa: "Opony i zawieszenie", skrot: true },
  { k: "oponyOs3", nr: "35", nazwa: "Opony i koła — oś 3", grupa: "Opony i zawieszenie" },
  { k: "hamulcePrzyczepy", nr: "36", nazwa: "Połączenia hamulcowe przyczepy", grupa: "Opony i zawieszenie" },
  { k: "cisnienieHamulcow", nr: "37", nazwa: "Ciśnienie w przewodzie zasilającym układ hamulcowy przyczepy", grupa: "Opony i zawieszenie", jedn: "kPa" },

  { k: "nadwozie", nr: "38", nazwa: "Kod nadwozia", grupa: "Pozostałe" },
  { k: "kolor", nr: "40", nazwa: "Kolor pojazdu", grupa: "Pozostałe" },
  { k: "drzwi", nr: "41", nazwa: "Liczba i układ drzwi", grupa: "Pozostałe" },
  { k: "miejsca", nr: "42", nazwa: "Liczba miejsc siedzących (łącznie z kierowcą)", grupa: "Pozostałe" },

  { k: "sprzegHomologacja", nr: "44", nazwa: "Homologacja urządzenia sprzęgającego", grupa: "Sprzęg" },
  { k: "sprzegTyp", nr: "45", nazwa: "Typy lub klasy urządzeń sprzęgających", grupa: "Sprzęg" },
  { k: "sprzegD", nr: "45.1", nazwa: "Wartość charakterystyczna D", grupa: "Sprzęg", jedn: "kN", tekst: true },
  { k: "sprzegV", nr: "45.1", nazwa: "Wartość charakterystyczna V", grupa: "Sprzęg", jedn: "kN", tekst: true },
  { k: "sprzegS", nr: "45.1", nazwa: "Wartość charakterystyczna S", grupa: "Sprzęg", jedn: "kg", tekst: true },
  { k: "sprzegU", nr: "45.1", nazwa: "Wartość charakterystyczna U", grupa: "Sprzęg", jedn: "t", tekst: true },

  { k: "halasPostoj", nr: "46", nazwa: "Poziom hałasu na postoju", grupa: "Środowisko", jedn: "dB(A)" },
  { k: "halasObroty", nr: "46", nazwa: "— przy prędkości obrotowej silnika", grupa: "Środowisko", jedn: "obr./min" },
  { k: "halasJazda", nr: "46", nazwa: "Poziom hałasu podczas jazdy", grupa: "Środowisko", jedn: "dB(A)" },
  { k: "normaEmisji", nr: "47", nazwa: "Poziom emisji spalin", grupa: "Środowisko", skrot: true },
  { k: "aktPrawnyEmisji", nr: "48", nazwa: "Akt prawny, wg którego badano emisję spalin", grupa: "Środowisko" },
  ...["WHSC", "WHTC"].flatMap((cykl, i) => [
    ["Co", "CO", "mg/kWh"], ["Thc", "THC", "mg/kWh"], ["Nmhc", "NMHC", "mg/kWh"], ["Nox", "NOx", "mg/kWh"], ["ThcNox", "THC + NOx", "mg/kWh"],
    ["Ch4", "CH₄", "mg/kWh"], ["Nh3", "NH₃", "ppm"], ["PmMasa", "cząstki stałe (masa)", "mg/kWh"], ["PmLiczba", "cząstki stałe (liczba)", ""],
  ].map(([k, nazwa, jedn]) => ({ k: `${cykl.toLowerCase()}${k}`, nr: `48 / ${i + 1}.2`, nazwa: `Badanie ${cykl} — ${nazwa}`, grupa: "Środowisko", jedn, tekst: true }))),
  { k: "dym", nr: "48.1", nazwa: "Współczynnik absorpcji dymu", grupa: "Środowisko", jedn: "m⁻¹" },
  { k: "co2", nr: "49", nazwa: "Emisja CO₂ (cykl mieszany)", grupa: "Środowisko", jedn: "g/km" },
  { k: "zuzyciePaliwa", nr: "49", nazwa: "Zużycie paliwa (cykl mieszany)", grupa: "Środowisko", jedn: "l/100 km" },
  { k: "co2Indywidualne", nr: "49.5", nazwa: "Indywidualne emisje CO₂", grupa: "Środowisko", jedn: "g CO₂/tkm" },
  { k: "masaUzyteczna", nr: "49.6", nazwa: "Średnia wartość masy użytecznej", grupa: "Środowisko", jedn: "t" },

  { k: "pojazdSpecjalny", nr: "49.3", nazwa: "Pojazd specjalistyczny", grupa: "Pozostałe" },
  { k: "bezemisyjny", nr: "49.2", nazwa: "Bezemisyjny pojazd ciężki", grupa: "Pozostałe" },
  { k: "systemy", nr: "52", nazwa: "Pojazd wyposażony w (systemy bezpieczeństwa)", grupa: "Pozostałe" },
  { k: "uwagi", nr: "52", nazwa: "Uwagi", grupa: "Pozostałe" },
  { k: "onz155", nr: "55", nazwa: "Certyfikowany wg regulaminu ONZ nr 155 (cyberbezpieczeństwo)", grupa: "Pozostałe" },
  { k: "onz156", nr: "56", nazwa: "Certyfikowany wg regulaminu ONZ nr 156 (aktualizacje oprogramowania)", grupa: "Pozostałe" },
];
const RUBRYKA = Object.fromEntries(RUBRYKI.map(r => [r.k, r]));

/**
 * Polecenie do odczytu JEDNEJ strony. Strona idzie do AI jako obraz całości (do orientacji w układzie)
 * i powiększone fragmenty — sam PDF dawał za małą rozdzielczość: próba 29.12.2026 na świadectwie Iveco
 * (skan obrócony o 90°) dała dwa ZGODNE i błędne odczyty rozstawu osi i VIN-u; po obróceniu i pocięciu — bezbłędne.
 */
export const promptCoc = (strona, stron) => `To świadectwo zgodności WE pojazdu (COC, „Certificate of Conformity”) — drobny druk.
Dostajesz stronę ${strona} z ${stron}: najpierw całą (do orientacji w układzie), potem jej powiększone fragmenty — czytaj z fragmentów.
Fragmenty zachodzą na siebie, więc ta sama rubryka może być widoczna dwa razy — to jedna rubryka.${stron > 1 ? `
Pozostałe strony czytane są osobno: rubryki, których na TEJ stronie nie ma, zostaw jako null.` : ""}
Przepisz dane techniczne do tabeli. Liczy się DOKŁADNOŚĆ co do znaku.
Odpowiedz TYLKO w formacie JSON (bez markdown):
{
  "czyCoc": true gdy to (strona) świadectwa zgodności, inaczej false,
  "rodzajSwiadectwa": "tytuł z nagłówka, np. „Świadectwo zgodności WE pojazd niekompletny kat. N2”, albo null",
  "niekompletny": true gdy świadectwo dotyczy pojazdu NIEKOMPLETNEGO (samo podwozie), false gdy kompletnego / skompletowanego, null gdy nie wiadomo,
  "pola": {
${RUBRYKI.map(r => `    "${r.k}": "${r.nr ? `rubryka ${r.nr} — ` : ""}${r.nazwa.replace(/^— /, "")}${r.jedn ? (r.tekst ? ` [jak na świadectwie, bez jednostki ${r.jedn}]` : ` [sama liczba, w ${r.jedn}]`) : ""}${r.data ? " [YYYY-MM-DD]" : ""}"`).join(",\n")}
  },
  "dodatkowe": [ { "nr": "numer rubryki", "nazwa": "nazwa rubryki po polsku", "wartosc": "wartość z jednostką" } ]
}
Zasady:
- w "pola" zwróć KAŻDY klucz z listy; gdy rubryka jest pusta, ma kreski („--”, „—”) albo jej nie ma — wartość null. NIE zgaduj i NIE wyliczaj,
- wartości przepisuj znak po znaku (numery typu, wersji, VIN, homologacji, kod silnika, rozmiar opon). Uważaj na pary 0/O, 1/I, 5/S, 8/B,
- liczby bez spacji i bez jednostki („10572”, nie „10 572 mm”); ułamek z kropką,
- daty jako YYYY-MM-DD (na świadectwie bywa RRRR/MM/DD),
- masy i naciski „na każdą oś” rozdziel na osie: 1 → …Os1, 2 → …Os2, 3 → …Os3,
- "moc" to sama liczba kW, obroty wpisz osobno w "obrotyMocy",
- "oponyOs1"/"oponyOs2": pełny zapis z rubryki 35 dla danej osi — rozmiar, indeks nośności i prędkości, felga (np. „225/75 R16 121/- R, 6J X 16H2”),
- "systemy": ciąg skrótów systemów z uwag (np. „AIF-ISA-ESS-AEBS-TPMS-DDAW-BSIS”); "uwagi": pozostała treść uwag, np. opony alternatywne,
- wyniki badań emisji (rubryka 48): kolumna procedury WHSC → klucze "whsc…", kolumna WHTC → klucze "whtc…"; przepisz liczbę tak, jak stoi (np. „0.118E+11”),
- "dodatkowe": TYLKO wypełnione rubryki, dla których NIE MA klucza na liście — nie powtarzaj tu niczego, co wpisujesz w "pola".
  Pomiń rubryki puste (z kreskami) oraz długie skróty kryptograficzne (rubryki 49.1 i 49.4).`;

const czysty = (x) => (x == null ? "" : String(x).replace(/\s+/g, " ").trim());
// Brak wartości na świadectwie to kreski, czasem z samą jednostką za nimi („-- kg”).
const PUSTE = /^(-+|—+|–+|null|brak|nie dotyczy|n\/a)$|^(-{2,}|—+|–+)\s+\S{1,8}$/i;
/** Wartość do zapisu: tekst bez nadmiarowych spacji; kreski i „null” to brak. */
export const wartoscPola = (x) => { const s = czysty(x); return PUSTE.test(s) ? "" : s; };
/** Postać do PORÓWNANIA dwóch odczytów: bez spacji, wielkości liter i różnic w zapisie liczb. */
export const doPorownania = (x) => wartoscPola(x).toLowerCase().replace(/,/g, ".").replace(/[\s\u00a0]/g, "").replace(/[„”"']/g, "");

/** Wartość rubryki bez doklejonej jednostki („23.5 kN” przy rubryce w kN → „23.5”). */
const bezJednostki = (r, x) => {
  const s = wartoscPola(x);
  if (!r?.jedn || !s) return s;
  const j = r.jedn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return s.replace(new RegExp(`\\s*${j}$`, "i"), "").trim() || s;
};
// Rubryki spoza listy AI nazywa po swojemu („48 / 1.2” raz, „48.1 WHSC” drugi raz), więc parujemy je po samej
// NAZWIE sprowadzonej do liter i cyfr — numer rubryki jest tylko do pokazania.
const kluczDodatkowego = (d) => czysty(d?.nazwa).toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");
const dodatkoweZ = (odczyt) => (Array.isArray(odczyt?.dodatkowe) ? odczyt.dodatkowe : [])
  .map(d => ({ nr: czysty(d?.nr), nazwa: czysty(d?.nazwa), wartosc: wartoscPola(d?.wartosc) }))
  .filter(d => d.nazwa && d.wartosc);

/**
 * Zestawia dwa niezależne odczyty tego samego skanu.
 * Zwraca { czyCoc, rodzaj, niekompletny, pola: [{ k, nr, nazwa, grupa, jedn, wartosc, drugi, stan }], doSprawdzenia }.
 * stan: "zgodne" — oba odczyty dały to samo; "rozni" — różne wartości; "jeden" — wartość tylko w jednym odczycie.
 * Gdy drugiego odczytu nie ma (błąd AI), wszystko ma stan "jeden" — okno mówi wtedy wprost, że kontroli nie było.
 */
export function zestawOdczyty(a, b) {
  const A = a?.pola || {}, B = b?.pola || {};
  const pola = [];
  for (const r of RUBRYKI) {
    const x = bezJednostki(r, A[r.k]), y = b ? bezJednostki(r, B[r.k]) : "";
    if (!x && !y) continue;
    const stan = !b ? "jeden" : x && y ? (doPorownania(x) === doPorownania(y) ? "zgodne" : "rozni") : "jeden";
    pola.push({ k: r.k, nr: r.nr, nazwa: r.nazwa, grupa: r.grupa, jedn: r.jedn || "", wartosc: x || y, drugi: stan === "rozni" ? y : "", stan });
  }
  // Rubryki spoza listy. AI bywa niekonsekwentne (ta sama rubryka pod inną nazwą, powtórka pola z listy), więc:
  // 1) odpada wpis, którego wartość jest już w polu z listy; 2) parujemy po nazwie; 3) resztę po numerze rubryki + wartości.
  const zListy = (odczyt) => new Set(RUBRYKI.map(r => doPorownania(odczyt?.pola?.[r.k]).replace(/^-+|-+$/g, "")).filter(x => x.length >= 6));
  const bezPowtorek = (odczyt) => {
    const jest = zListy(odczyt), widziane = new Set();
    return dodatkoweZ(odczyt).filter(d => {
      const klucz = kluczDodatkowego(d);
      if (widziane.has(klucz) || jest.has(doPorownania(d.wartosc).replace(/^-+|-+$/g, ""))) return false;
      widziane.add(klucz);
      return true;
    });
  };
  const dodA = bezPowtorek(a), wolneB = b ? bezPowtorek(b) : [];
  const numer = (d) => (/^\d+/.exec(d.nr) || [""])[0];
  const wez = (warunek) => { const i = wolneB.findIndex(warunek); return i < 0 ? null : wolneB.splice(i, 1)[0]; };
  let i = 0;
  const dodaj = (d, para) => {
    const rowne = !!para && doPorownania(para.wartosc) === doPorownania(d.wartosc);
    pola.push({ k: `x${i++}`, nr: d.nr, nazwa: d.nazwa, grupa: "Pozostałe", jedn: "", wartosc: d.wartosc, drugi: para && !rowne ? para.wartosc : "", stan: !para ? "jeden" : rowne ? "zgodne" : "rozni", dodatkowe: true });
  };
  const bezPary = [];
  for (const d of dodA) {
    const para = wez(x => kluczDodatkowego(x) === kluczDodatkowego(d));
    if (para) dodaj(d, para); else bezPary.push(d);
  }
  for (const d of bezPary) dodaj(d, wez(x => numer(x) && numer(x) === numer(d) && doPorownania(x.wartosc) === doPorownania(d.wartosc)));
  for (const d of wolneB) dodaj(d, null);
  return {
    czyCoc: a?.czyCoc !== false && (!b || b.czyCoc !== false),
    rodzaj: czysty(a?.rodzajSwiadectwa) || czysty(b?.rodzajSwiadectwa),
    niekompletny: a?.niekompletny === true || b?.niekompletny === true,
    pola,
    doSprawdzenia: pola.filter(p => p.stan !== "zgodne").length,
  };
}

/** Zapisane dane → ta sama lista pól co z odczytu (do ponownego otwarcia okna i poprawek), wszystko „zgodne”. */
export function polaZZapisu(zapis) {
  const z = zapis || {};
  const pola = [];
  for (const r of RUBRYKI) {
    const w = wartoscPola(z.pola?.[r.k]);
    if (w) pola.push({ k: r.k, nr: r.nr, nazwa: r.nazwa, grupa: r.grupa, jedn: r.jedn || "", wartosc: w, drugi: "", stan: "zgodne" });
  }
  (Array.isArray(z.dodatkowe) ? z.dodatkowe : []).forEach((d, i) => {
    if (wartoscPola(d?.wartosc)) pola.push({ k: `x${i}`, nr: czysty(d.nr), nazwa: czysty(d.nazwa), grupa: "Pozostałe", jedn: "", wartosc: wartoscPola(d.wartosc), drugi: "", stan: "zgodne", dodatkowe: true });
  });
  return pola;
}

/**
 * Kształt zapisu w `vehicleDocs/{id}.daneTechniczne`. Bez `undefined` (Firestore odrzuca cały zapis)
 * i bez pustych wartości — pole wyczyszczone w oknie po prostu znika z tabeli.
 */
export function daneDoZapisu(pola, meta = {}) {
  const zwykle = {}, dodatkowe = [];
  for (const p of pola || []) {
    const w = wartoscPola(p.wartosc);
    if (!w) continue;
    if (p.dodatkowe || !RUBRYKA[p.k]) dodatkowe.push({ nr: czysty(p.nr), nazwa: czysty(p.nazwa), wartosc: w });
    else zwykle[p.k] = w;
  }
  return { pola: zwykle, dodatkowe, rodzaj: czysty(meta.rodzaj), niekompletny: meta.niekompletny === true, zapisano: czysty(meta.kiedy), zapisal: czysty(meta.kto) };
}

const fmtDaty = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s); return m ? `${m[3]}.${m[2]}.${m[1]}` : s; };
/** Wartość do pokazania: daty po polsku, liczby z odstępem tysięcy, jednostka doklejona. */
export function pokazWartosc(p) {
  const r = RUBRYKA[p.k];
  let w = p.wartosc;
  if (r?.data) w = fmtDaty(w);
  else if (p.jedn && /^\d{4,}$/.test(w)) w = w.replace(/\B(?=(\d{3})+$)/g, "\u00a0");
  return p.jedn ? `${w} ${p.jedn}` : w;
}

/** Pełna tabela: [{ grupa, pola }] w kolejności świadectwa; puste grupy odpadają. */
export function tabelaDanych(zapis) {
  const pola = polaZZapisu(zapis);
  return GRUPY_DANYCH.map(grupa => ({ grupa, pola: pola.filter(p => p.grupa === grupa) })).filter(g => g.pola.length);
}

// W skrócie nazwy są krótkie (urzędowe brzmienie rubryki zostaje w pełnej tabeli).
const KROTKO = {
  dataProdukcji: "Data produkcji", dlugoscMax: "Maks. długość", szerokoscMax: "Maks. szerokość", masaGotowego: "Masa gotowego do jazdy",
  dmc: "DMC (maks. masa całkowita)", naciskOs1: "Nacisk na oś 1", naciskOs2: "Nacisk na oś 2", dmcZespolu: "DMC zespołu pojazdów",
  przyczepaDyszel: "Przyczepa z dyszlem", przyczepaBezHamulca: "Przyczepa bez hamulca", pojemnosc: "Pojemność silnika", moc: "Moc silnika",
  skrzynia: "Skrzynia biegów", oponyOs1: "Opony — oś 1", oponyOs2: "Opony — oś 2", normaEmisji: "Norma emisji",
};
/** Skrót nad tabelą: najważniejsze rubryki, które na tym świadectwie są wypełnione. */
export function skrotDanych(zapis) {
  return polaZZapisu(zapis).filter(p => RUBRYKA[p.k]?.skrot).map(p => ({ ...p, nazwa: KROTKO[p.k] || p.nazwa }));
}

/** Czy pole pokazywać czcionką o stałej szerokości (numery, w których łatwo pomylić znak). */
export const poleMono = (p) => !!RUBRYKA[p.k]?.mono;

/**
 * Świadectwa zgodności przy aucie. Auto z zabudową ma zwykle DWA (podwozie producenta + zabudowa),
 * więc każde ma własną tabelę: { zDanymi: [dokumenty z zapisanymi danymi], doOdczytu: [COC z plikiem, bez danych] }.
 */
export function cocPojazdu(docs) {
  const coc = (docs || []).filter(d => d.kind === "coc");
  const maDane = (d) => !!d.daneTechniczne?.pola && Object.keys(d.daneTechniczne.pola).length > 0;
  return { zDanymi: coc.filter(maDane), doOdczytu: coc.filter(d => !maDane(d) && d.fileUrl) };
}

/**
 * Składa odczyty kolejnych stron w jeden: rubryka z pierwszej strony, na której jest wypełniona;
 * `dodatkowe` ze wszystkich stron. Strona, której AI nie odczytało (null), jest pomijana.
 */
export function polaczStrony(strony) {
  const dobre = (strony || []).filter(Boolean);
  if (!dobre.length) return null;
  const pola = {};
  for (const r of RUBRYKI) pola[r.k] = dobre.map(s => wartoscPola(s.pola?.[r.k])).find(Boolean) || null;
  return {
    czyCoc: dobre.some(s => s.czyCoc !== false),
    rodzajSwiadectwa: dobre.map(s => czysty(s.rodzajSwiadectwa)).find(Boolean) || null,
    niekompletny: dobre.some(s => s.niekompletny === true) ? true : dobre.some(s => s.niekompletny === false) ? false : null,
    pola,
    dodatkowe: dobre.flatMap(s => (Array.isArray(s.dodatkowe) ? s.dodatkowe : [])),
  };
}

/**
 * Podział strony (już obróconej do czytania) na powiększone fragmenty: leżąca 3×2, stojąca 2×3,
 * z zakładką, żeby rubryka na granicy była cała przynajmniej w jednym. Zwraca prostokąty { x, y, w, h } w pikselach.
 */
export function siatkaFragmentow(w, h, zakladka = 0.1) {
  const kolumny = w >= h ? 3 : 2, rzedy = w >= h ? 2 : 3;
  const sw = w / kolumny, sh = h / rzedy, wynik = [];
  for (let r = 0; r < rzedy; r++) for (let c = 0; c < kolumny; c++) {
    const x0 = Math.max(0, Math.round(c * sw - sw * zakladka / 2)), x1 = Math.min(w, Math.round((c + 1) * sw + sw * zakladka / 2));
    const y0 = Math.max(0, Math.round(r * sh - sh * zakladka / 2)), y1 = Math.min(h, Math.round((r + 1) * sh + sh * zakladka / 2));
    wynik.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return wynik;
}

/** Pytanie o ustawienie skanu: AI dostaje stronę w czterech obrotach i wskazuje tę do czytania. */
export const PROMPT_OBROTU = `Te cztery obrazy to TA SAMA strona dokumentu obrócona na cztery sposoby (obraz 1, 2, 3, 4).
Na którym tekst jest ustawiony normalnie — poziomo, do czytania od lewej do prawej, nie do góry nogami?
Odpowiedz TYLKO w formacie JSON: { "obraz": 1 | 2 | 3 | 4 }`;
/** Numer wskazanego obrazu → kąt obrotu zgodnie z ruchem wskazówek zegara (obrazy idą: 0°, 90°, 180°, 270°). */
export const katZOdpowiedzi = (odp) => ({ 1: 0, 2: 90, 3: 180, 4: 270 })[Number(odp?.obraz)] ?? 0;

/**
 * Dane do nacisków na osie w Planerze załadunku, wzięte ze świadectw zgodności auta (user, 29.12.2026).
 * Zwraca { wartosci: { rozstawOsi (cm), dopPrzod, dopTyl, masaPrzod?, masaTyl? }, zrodla: { pole: opis dokumentu }, braki: [tekst] }
 * albo null, gdy świadectwa nic nie dają. Zasady, żeby nie podstawić liczby, która nie opisuje TEGO auta:
 *  • rozstaw osi i dopuszczalne naciski to cecha podwozia — bierzemy z każdego świadectwa (zabudowa ma pierwszeństwo),
 *  • nacisk PUSTEGO auta na osie tylko ze świadectwa pojazdu kompletnego / skompletowanego; świadectwo samego
 *    podwozia podaje masę bez zabudowy, więc byłaby zaniżona o całą skrzynię i windę,
 *  • odległości osi przedniej od początku paki żadne świadectwo nie podaje,
 *  • auta trzyosiowe pomijamy — planer liczy przód / tył.
 */
export function daneOsiZeSwiadectw(docs) {
  const liczba = (x) => { const n = Number(String(x ?? "").replace(/\s/g, "").replace(",", ".")); return Number.isFinite(n) && n > 0 ? n : null; };
  const { zDanymi } = cocPojazdu(docs);
  if (!zDanymi.length || zDanymi.some(d => liczba(d.daneTechniczne.pola.naciskOs3))) return null;
  // Zabudowa (pojazd kompletny) przed podwoziem.
  const kolejno = [...zDanymi].sort((a, b) => Number(!!a.daneTechniczne.niekompletny) - Number(!!b.daneTechniczne.niekompletny));
  const wartosci = {}, zrodla = {};
  const wez = (pole, klucz, przelicz = (x) => x, tylkoKompletny = false) => {
    for (const d of kolejno) {
      if (tylkoKompletny && d.daneTechniczne.niekompletny) continue;
      const n = liczba(d.daneTechniczne.pola[klucz]);
      if (n) { wartosci[pole] = przelicz(n); zrodla[pole] = d.label || "świadectwo zgodności"; return; }
    }
  };
  wez("rozstawOsi", "rozstawOsi", (mm) => Math.round(mm) / 10);
  wez("dopPrzod", "naciskOs1");
  wez("dopTyl", "naciskOs2");
  wez("masaPrzod", "masaGotowegoOs1", (x) => x, true);
  wez("masaTyl", "masaGotowegoOs2", (x) => x, true);
  if (!Object.keys(wartosci).length) return null;
  const braki = [];
  if (wartosci.masaPrzod == null || wartosci.masaTyl == null) braki.push(kolejno.every(d => d.daneTechniczne.niekompletny)
    ? "nacisk pustego auta na osie — jest tylko świadectwo samego podwozia (bez zabudowy); weź z ważenia albo wgraj świadectwo zabudowy"
    : "nacisk pustego auta na osie — świadectwo go nie podaje; weź z ważenia");
  braki.push("odległość osi przedniej od początku paki — do zmierzenia");
  return { wartosci, zrodla, braki };
}
