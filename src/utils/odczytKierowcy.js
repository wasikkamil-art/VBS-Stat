// odczytKierowcy — AI czyta skan dokumentu kierowcy, a ten moduł zestawia odczyt z kartoteką
// (etap 2 panelu kierowców, XII.2026). Czysta logika, bez Reacta i Firebase.
//
// ZASADA (ta sama co przy dowodzie rejestracyjnym): nic nie zapisuje się samo. Odczyt trafia do
// okna, w którym admin poprawia daty i zaznacza, co ma wejść do kartoteki. Termin, który odczyt
// by COFNĄŁ (data wcześniejsza niż wpisana), jest domyślnie odznaczony.
//
// PASZPORT i DOKUMENT POBYTOWY też idą do odczytu — decyzja usera z 30.11.2026 („Tak, też czytaj”),
// podjęta ze świadomością, że skan trafia do zewnętrznego dostawcy modelu. Lista `RODZAJE_BEZ_AI`
// zostaje jako wyłącznik: wpisanie tu rodzaju chowa przy nim przycisk odczytu.
import { DOKUMENT, RODZAJ_INNE, poprawnaData } from "./kierowcy.js";

export const RODZAJE_BEZ_AI = [];
const CZYTELNY = /\.(pdf|jpe?g|png|webp)$/i;

/** Czy przy tym skanie pokazujemy „Odczytaj dane". */
export function czyCzytaAI(d) {
  if (!d?.fileUrl || !DOKUMENT[d.kind] || d.kind === RODZAJ_INNE.id || RODZAJE_BEZ_AI.includes(d.kind)) return false;
  return CZYTELNY.test(d.fileName || d.storagePath || "");
}

const WSKAZOWKI = {
  prawoJazdy: `To prawo jazdy (wzór unijny albo zagraniczny).
- waznyDo: data ważności DOKUMENTU — pole 4b (awers). Jeśli w 4b jest kreska lub „bezterminowo”, ustaw bezterminowo=true.
- kategoriaDo: NAJWCZEŚNIEJSZA data ważności kategorii C, CE, C1 lub C1E z tabeli na rewersie (kolumna 11). null, gdy rewersu nie widać.
- kod95Do: data przy kodzie 95 w kolumnie 12 rewersu (zapis np. „95(12.05.2029)” albo „95.12.05.2029”). null, gdy kodu 95 nie ma lub nie widać.
- dataWydania: pole 4a. numer: pole 5.`,
  kod95: `To dokument potwierdzający kwalifikację zawodową kierowcy (kod 95): karta kwalifikacji kierowcy, świadectwo kwalifikacji zawodowej albo prawo jazdy z wpisem 95.
- waznyDo: data, do której kwalifikacja jest ważna (przy karcie: pole 4b; przy prawie jazdy: data przy kodzie 95 w kolumnie 12).`,
  kartaKierowcy: `To karta kierowcy do tachografu cyfrowego.
- waznyDo: pole 4b (data ważności karty). dataWydania: pole 4a.
- numer: numer karty — pole 5a / 5b, 16 znaków, przepisz dokładnie.`,
  badania: `To orzeczenie lekarskie kierowcy (badania do celów kierowania pojazdami / wykonywania pracy na stanowisku kierowcy).
- waznyDo: data następnego badania albo data, do której orzeczenie jest ważne. dataWydania: data wydania orzeczenia.`,
  psychotesty: `To orzeczenie psychologiczne kierowcy (psychotesty).
- waznyDo: data następnego badania albo data, do której orzeczenie jest ważne. dataWydania: data wydania orzeczenia.`,
  paszport: `To paszport (strona z danymi osobowymi).
- waznyDo: data ważności paszportu (Date of expiry). dataWydania: data wydania (Date of issue). numer: numer paszportu.
- imię i nazwisko przepisz w wersji łacińskiej (jak w strefie MRZ albo w wierszu po angielsku).`,
  pobyt: `To dokument pobytowy cudzoziemca w Polsce: karta pobytu, wiza (naklejka w paszporcie) albo decyzja o zezwoleniu na pobyt.
- waznyDo: data, do której dokument uprawnia do pobytu (karta pobytu: „data upływu ważności”; wiza: „DO” / „UNTIL”).
- dataWydania: data wydania (wiza: „OD” / „FROM”). numer: numer karty lub wizy.`,
  oswiadczenie: `To oświadczenie o powierzeniu wykonywania pracy cudzoziemcowi (wpisane do ewidencji urzędu pracy) albo zezwolenie na pracę.
- waznyDo: KONIEC okresu, na który powierzono pracę / na który wydano zezwolenie. dataWydania: data wpisu do ewidencji lub wydania.
- numer: numer wpisu / zezwolenia.`,
  swiadectwo: `To świadectwo kierowcy (driver attestation) wydawane przewoźnikowi dla kierowcy spoza UE.
- waznyDo: data, do której świadectwo jest ważne. dataWydania: data wydania. numer: numer świadectwa.`,
};

export const promptKierowcy = (rodzaj) => `To skan lub zdjęcie dokumentu kierowcy zawodowego. Rodzaj wg użytkownika: „${DOKUMENT[rodzaj]?.label || "dokument"}”.
${WSKAZOWKI[rodzaj] || ""}
Odpowiedz TYLKO w formacie JSON (bez markdown):
{
  "czyTenDokument": true albo false — czy skan faktycznie jest dokumentem tego rodzaju,
  "coToJest": "jeśli czyTenDokument=false: krótko, co to za dokument; inaczej null",
  "imie": "imię z dokumentu, alfabetem łacińskim, albo null",
  "nazwisko": "nazwisko z dokumentu, alfabetem łacińskim, albo null",
  "numer": "numer dokumentu albo null",
  "dataWydania": "YYYY-MM-DD albo null",
  "waznyDo": "YYYY-MM-DD albo null",
  "bezterminowo": true albo false,
  "kategoriaDo": "tylko prawo jazdy: YYYY-MM-DD albo null",
  "kod95Do": "tylko prawo jazdy: YYYY-MM-DD albo null"
}
Przepisuj DOKŁADNIE z dokumentu. Daty podawaj w formacie YYYY-MM-DD. Pola, którego nie widać albo nie da się pewnie odczytać, nie zgaduj — zwróć null. NIE wyliczaj terminu samodzielnie (np. „5 lat od wydania”).`;

// Data z odczytu: tylko poprawna i z rozsądnego zakresu — literówka AI w roku nie może wejść do kartoteki.
const data = (x) => {
  const s = String(x || "").slice(0, 10);
  return poprawnaData(s) && s >= "1990-01-01" && s <= "2100-12-31" ? s : "";
};
const tekst = (x) => (x == null ? "" : String(x).trim());
const bezOgonkow = (s) => tekst(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l").replace(/[^a-z ]/g, " ");

/**
 * Czy osoba z dokumentu wygląda na tego kierowcę. Nazwiska bywają transliterowane różnie
 * (Kolabu / Kolabau, Lukashuchuk / Lukashchuk), więc porównujemy pierwsze 4 litery imienia
 * lub nazwiska. Zwraca true / false, a null gdy nie ma czego porównać. Służy TYLKO do ostrzeżenia.
 */
export function czyTaOsoba(k, dane) {
  const zDok = bezOgonkow(`${dane?.imie || ""} ${dane?.nazwisko || ""}`).split(/\s+/).filter(w => w.length >= 3);
  const zKart = bezOgonkow(`${k?.imie || ""} ${k?.nazwisko || ""}`).split(/\s+/).filter(w => w.length >= 3);
  if (!zDok.length || !zKart.length) return null;
  return zKart.some(a => zDok.some(b => a.slice(0, 4) === b.slice(0, 4)));
}

// Jeden termin do zatwierdzenia. Zaznaczony domyślnie, gdy kartoteka jest pusta albo odczyt jest
// późniejszy (odnowiony dokument); odznaczony, gdy odczyt cofnąłby termin lub nic nie zmienia.
function termin(k, pole, nowy, opis) {
  const obecny = k?.terminy?.[pole] || "";
  const bezZmian = obecny === nowy;
  const cofa = poprawnaData(obecny) && poprawnaData(nowy) && nowy < obecny;
  return { pole, nazwa: DOKUMENT[pole].label, opis: opis || "", obecny, nowy, zaznacz: !bezZmian && !cofa, bezZmian, cofa };
}

/**
 * Odczyt AI → propozycja do okna zatwierdzania.
 *   opis      — numer, data wydania i ważność do zapisania przy skanie,
 *   terminy   — terminy do kartoteki (każdy z polem wyboru i datą do poprawienia),
 *   nrKarty   — przy karcie kierowcy: numer z dokumentu, gdy różni się od kartoteki,
 *   ostrzezenia — rzeczy, które admin powinien zobaczyć przed zapisem.
 */
export function propozycjaZOdczytu(k, d, dane) {
  const o = dane || {};
  const ostrzezenia = [];
  if (o.czyTenDokument === false) ostrzezenia.push(`To nie wygląda na dokument „${DOKUMENT[d.kind]?.label}”${tekst(o.coToJest) ? ` — AI rozpoznało: ${tekst(o.coToJest)}` : ""}. Sprawdź rodzaj skanu.`);
  const osoba = `${tekst(o.imie)} ${tekst(o.nazwisko)}`.trim();
  if (czyTaOsoba(k, o) === false) ostrzezenia.push(`Na dokumencie jest „${osoba}”, a to kartoteka kierowcy „${`${k.imie || ""} ${k.nazwisko || ""}`.trim()}”. Sprawdź, czy skan trafił do właściwej osoby.`);

  const wazny = data(o.waznyDo);
  const bezterminowo = o.bezterminowo === true && !wazny;
  const terminy = [];
  if (d.kind === "prawoJazdy") {
    // Dla kierowcy zawodowego liczy się wcześniejsza z dwóch dat: ważność blankietu i ważność kat. C/CE.
    const kat = data(o.kategoriaDo);
    const daty = [wazny, kat].filter(Boolean).sort();
    if (daty.length) terminy.push(termin(k, "prawoJazdy", daty[0], wazny && kat && wazny !== kat ? `dokument do ${wazny.split("-").reverse().join(".")}, kategoria C/CE do ${kat.split("-").reverse().join(".")} — przyjęta wcześniejsza` : kat && !wazny ? "ważność kategorii C/CE" : ""));
    else if (bezterminowo) terminy.push(termin(k, "prawoJazdy", "bezterminowo", "dokument bezterminowy"));
    const k95 = data(o.kod95Do);
    if (k95) terminy.push(termin(k, "kod95", k95, "wpis 95 na prawie jazdy"));
  } else if (wazny) terminy.push(termin(k, d.kind, wazny));
  else if (bezterminowo) terminy.push(termin(k, d.kind, "bezterminowo", "dokument bezterminowy"));
  if (!terminy.length) ostrzezenia.push("Nie udało się odczytać terminu ważności — wpisz go ręcznie poniżej albo w sekcji Terminy.");

  const numer = tekst(o.numer);
  let nrKarty = null;
  if (d.kind === "kartaKierowcy" && numer) {
    const nowy = numer.replace(/\s+/g, "").toUpperCase();
    const obecny = tekst(k?.nrKarty).replace(/\s+/g, "").toUpperCase();
    if (nowy !== obecny) {
      nrKarty = { obecny: tekst(k?.nrKarty), nowy, zaznacz: !obecny };
      if (obecny) ostrzezenia.push(`Numer karty na skanie (${nowy}) różni się od numeru w kartotece (${obecny}). Po tym numerze łączymy pliki z tachografu — zmieniaj tylko, gdy kierowca dostał nową kartę.`);
    }
  }
  return {
    osoba,
    opis: { number: numer || d.number || "", issueDate: data(o.dataWydania) || d.issueDate || "", expiryDate: (terminy.find(t => t.pole === d.kind)?.nowy === "bezterminowo" ? "" : terminy.find(t => t.pole === d.kind)?.nowy) || wazny || d.expiryDate || "" },
    terminy, nrKarty, ostrzezenia,
  };
}

/** Wybór z okna → to, co idzie do zapisu. Pomija terminy odznaczone i z niepoprawną datą. */
export function zapisZOdczytu(wybor) {
  const terminy = {};
  for (const t of wybor.terminy || []) {
    if (!t.zaznacz || !DOKUMENT[t.pole]) continue;
    if (t.nowy === "bezterminowo" || poprawnaData(t.nowy)) terminy[t.pole] = t.nowy;
  }
  return {
    opis: { number: tekst(wybor.opis?.number), issueDate: data(wybor.opis?.issueDate), expiryDate: data(wybor.opis?.expiryDate) },
    terminy,
    nrKarty: wybor.nrKarty?.zaznacz && tekst(wybor.nrKarty.nowy) ? tekst(wybor.nrKarty.nowy).toUpperCase() : "",
  };
}
