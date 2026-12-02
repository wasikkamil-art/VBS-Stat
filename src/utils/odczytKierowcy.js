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
import { DOKUMENT, RODZAJ_INNE, poprawnaData, poprawnyOkres } from "./kierowcy.js";

export const RODZAJE_BEZ_AI = [];
const CZYTELNY = /\.(pdf|jpe?g|png|webp)$/i;

/** Czy przy tym skanie pokazujemy „Odczytaj dane". */
export function czyCzytaAI(d) {
  if (!d?.fileUrl || !DOKUMENT[d.kind] || DOKUMENT[d.kind].bezSkanu || DOKUMENT[d.kind].bezTerminu || RODZAJE_BEZ_AI.includes(d.kind)) return false;
  return CZYTELNY.test(d.fileName || d.storagePath || "");
}

const WSKAZOWKI = {
  // Doprecyzowane 30.11.2026 po pierwszym prawdziwym odczycie: AI wzięło z rewersu datę „01.06.31” jako 2026 r.
  // i wyszła ważność wcześniejsza niż data wydania. Stąd dokładny opis pól i kolumn oraz zapis roku dwiema cyframi.
  prawoJazdy: `To prawo jazdy (wzór unijny albo zagraniczny). Czytaj je TAK:
AWERS (strona ze zdjęciem):
- pole 4a = DATA WYDANIA dokumentu → "dataWydania". To NIGDY nie jest data ważności.
- pole 4b = DATA WAŻNOŚCI dokumentu → "waznyDo". Jeśli w 4b jest kreska lub „bezterminowo”, ustaw bezterminowo=true.
- pole 4c = organ wydający, 4d = numer PESEL (nie przepisuj), 5 = numer prawa jazdy → "numer".
REWERS (tabela kategorii; bywa sfotografowana OBRÓCONA o 90° — obróć ją w myślach):
- kolumna 9 = kategoria (AM, A1, A2, A, B1, B, C1, C, D1, D, BE, C1E, CE, D1E, DE, T),
- kolumna 10 = „ważne OD” — data uzyskania kategorii. NIE używaj jej nigdzie.
- kolumna 11 = „ważne DO” — data ważności kategorii,
- kolumna 12 = ograniczenia i kody; kod 95 ma postać „95.DD.MM.RRRR” albo „95(DD.MM.RRRR)”.
- Daty w kolumnach 10 i 11 mają rok DWIEMA cyframi: „01.06.31” to 1 czerwca 2031 (DD.MM.RR → 20RR), a nie rok 2026 ani 2001.
- "kategoriaDo" = NAJWCZEŚNIEJSZA data z KOLUMNY 11 dla kategorii C1, C, C1E lub CE. null, gdy rewersu nie widać albo tych kategorii nie ma. To osobny termin — NIE wpisuj jej do "waznyDo".
- "kod95Do" = data z kodu 95 w kolumnie 12 (przy kategoriach C1, C, C1E, CE). null, gdy kodu 95 nie ma lub nie widać.
KONTROLA: "waznyDo", "kategoriaDo" i "kod95Do" muszą być PÓŹNIEJSZE niż "dataWydania". Jeśli któraś wychodzi wcześniejsza — źle odczytałeś pole albo rok; przeczytaj jeszcze raz, a gdy nadal nie masz pewności, zwróć null.`,
  kod95: `To dokument potwierdzający kwalifikację zawodową kierowcy (kod 95): karta kwalifikacji kierowcy, świadectwo kwalifikacji zawodowej albo prawo jazdy z wpisem 95.
- waznyDo: data, do której kwalifikacja jest ważna (przy karcie: pole 4b; przy prawie jazdy: data przy kodzie 95 w kolumnie 12).
- Karta kwalifikacji kierowcy wygląda jak prawo jazdy (ten sam układ pól 1–9), ale ma nagłówek „KARTA KWALIFIKACJI KIEROWCY”; na rewersie przy kategoriach stoi „95.dd.mm.rrrr”. To rodzaj "kod95", NIE "prawoJazdy".
- numer: pole 5b (numer karty, np. DQC/…); pole 5a to numer prawa jazdy — nie przepisuj go jako numeru karty. dataWydania: pole 4a.`,
  kartaKierowcy: `To karta kierowcy do tachografu cyfrowego.
- waznyDo: pole 4b (data ważności karty). dataWydania: pole 4a (początek ważności) — to NIE jest data ważności.
- numer: numer KARTY — pole 5b, dokładnie 16 znaków (cyfry i litery); przepisz znak po znaku i policz, czy jest 16. Pole 5a to numer prawa jazdy, 4d to PESEL — nie przepisuj ich jako numeru karty.`,
  badania: `To orzeczenie lekarskie kierowcy (badania do celów kierowania pojazdami / wykonywania pracy na stanowisku kierowcy).
- waznyDo: data następnego badania albo data, do której orzeczenie jest ważne. dataWydania: data wydania orzeczenia.`,
  psychotesty: `To orzeczenie psychologiczne kierowcy (psychotesty).
- waznyDo: data następnego badania albo data, do której orzeczenie jest ważne. dataWydania: data wydania orzeczenia.`,
  a1: `To zaświadczenie A1 wydane przez ZUS (formularz Komisji Europejskiej z dużym „A1” i flagą UE w nagłówku: „Zaświadczenie o ustawodawstwie dotyczącym zabezpieczenia społecznego mającym zastosowanie do osoby uprawnionej”).
- waznyDo: pole 2.3 „Data zakończenia”. NIE myl z polem 2.2 „Data rozpoczęcia” ani z datą urodzenia (pole 1.5).
- dataWydania: data wystawienia zaświadczenia przez ZUS (zwykle na ostatniej stronie, przy pieczęci / podpisie instytucji); gdy jej nie widać — null. Pole 2.2 to początek okresu, a NIE data wydania.
- numer: znak zaświadczenia, jeśli jest (np. w stopce „ZUS/DP-A/…”); numer PESEL z pola 1.1 to NIE jest numer dokumentu.
- Uwaga: „A1” bywa też kategorią prawa jazdy — to nie ten dokument.`,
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

// Nazwiska bywają transliterowane różnie (Kolabu / Kolabau, Lukashuchuk / Lukashchuk, Iwansky / Ivanskyy),
// więc porównujemy pierwsze 4 litery po ujednoliceniu w→v i y→i.
const rdzen = (x) => bezOgonkow(x).replace(/w/g, "v").replace(/y/g, "i").split(/\s+/).filter(w => w.length >= 3).map(w => w.slice(0, 4));
const wspolne = (a, b) => a.some(x => b.includes(x));

/**
 * Czy osoba z dokumentu wygląda na tego kierowcę. Liczy się NAZWISKO; samo imię rozstrzyga tylko wtedy, gdy
 * nazwiska po którejś stronie brak (dwóch kierowców ma to samo imię — imię nie wystarcza).
 * Zwraca true / false, a null gdy nie ma czego porównać. Służy do ostrzeżenia i do podpowiedzi właściwego kierowcy.
 */
export function czyTaOsoba(k, dane) {
  const nazwD = rdzen(dane?.nazwisko), nazwK = rdzen(k?.nazwisko);
  if (nazwD.length && nazwK.length) return wspolne(nazwD, nazwK) || wspolne(nazwD, rdzen(k?.imie)) && wspolne(rdzen(dane?.imie), nazwK);   // także zamienione pola imię/nazwisko
  const calyD = rdzen(`${dane?.imie || ""} ${dane?.nazwisko || ""}`), calyK = rdzen(`${k?.imie || ""} ${k?.nazwisko || ""}`);
  if (!calyD.length || !calyK.length) return null;
  return wspolne(calyD, calyK);
}

/**
 * Czyj to dokument: kierowca z kartoteki, do którego pasuje nazwisko z dokumentu. Zwraca kierowcę tylko wtedy,
 * gdy pasuje DOKŁADNIE jeden (przy dwóch pasujących nie zgadujemy). Kierowcy „zakończeni” też się liczą —
 * dokument dawnego kierowcy nie może trafić do obecnego.
 */
export function kierowcaZDokumentu(kierowcy = [], dane) {
  if (!rdzen(dane?.nazwisko).length) return null;
  const pasuja = kierowcy.filter(k => rdzen(k.nazwisko).length && czyTaOsoba(k, dane) === true);
  return pasuja.length === 1 ? pasuja[0] : null;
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
  if (o.czyTenDokument === false && d.kind !== RODZAJ_INNE.id) ostrzezenia.push(`To nie wygląda na dokument „${DOKUMENT[d.kind]?.label}”${tekst(o.coToJest) ? ` — AI rozpoznało: ${tekst(o.coToJest)}` : ""}. Sprawdź rodzaj skanu.`);
  const osoba = `${tekst(o.imie)} ${tekst(o.nazwisko)}`.trim();
  if (czyTaOsoba(k, o) === false) ostrzezenia.push(`Na dokumencie jest „${osoba}”, a to kartoteka kierowcy „${`${k.imie || ""} ${k.nazwisko || ""}`.trim()}”. Sprawdź, czy skan trafił do właściwej osoby.`);

  // Bezpiecznik niezależny od AI: data ważności wcześniejsza niż data wydania to błąd odczytu (pomylone pole
  // albo rok) — takiej daty nie proponujemy wcale, tylko mówimy o tym wprost. Realny przypadek z 30.11.2026:
  // prawo jazdy wydane 23.07.2026 dostało „ważność kategorii” 01.06.2026 i wyszło jako przeterminowane.
  const wydany = data(o.dataWydania);
  const poWydaniu = (surowa, nazwa) => {
    const x = data(surowa);
    if (!x || !wydany || x > wydany) return x;
    ostrzezenia.push(`Odczytana ${nazwa} (${x.split("-").reverse().join(".")}) jest wcześniejsza niż data wydania dokumentu (${wydany.split("-").reverse().join(".")}) — to błąd odczytu, pominąłem ją. Wpisz właściwą datę z dokumentu.`);
    return "";
  };
  const wazny = poWydaniu(o.waznyDo, "data ważności");
  const bezterminowo = o.bezterminowo === true && !wazny;
  const terminy = [];
  if (d.kind === "prawoJazdy") {
    // Dwa osobne terminy (decyzja usera 30.11.2026): ważność blankietu (pole 4b) i ważność kategorii C/CE
    // (rewers, kolumna 11). Wcześniej braliśmy wcześniejszą z nich jako jeden termin — to mieszało dwie daty.
    const kat = poWydaniu(o.kategoriaDo, "ważność kategorii C/CE");
    if (wazny) terminy.push(termin(k, "prawoJazdy", wazny, "ważność dokumentu (pole 4b)"));
    else if (bezterminowo) terminy.push(termin(k, "prawoJazdy", "bezterminowo", "dokument bezterminowy"));
    if (kat) terminy.push(termin(k, "kategoriaC", kat, "rewers, kolumna 11"));
    const k95 = poWydaniu(o.kod95Do, "ważność kodu 95");
    if (k95) terminy.push(termin(k, "kod95", k95, "wpis 95 na prawie jazdy"));
  } else if (DOKUMENT[d.kind]?.bezTerminu) { /* rachunek, przelew, „inny dokument”… — nie ma pilnowanego terminu */ }
  else if (wazny) terminy.push(termin(k, d.kind, wazny));
  else if (bezterminowo) terminy.push(termin(k, d.kind, "bezterminowo", "dokument bezterminowy"));
  if (!terminy.length && !DOKUMENT[d.kind]?.bezTerminu) ostrzezenia.push("Nie udało się odczytać terminu ważności — wpisz go ręcznie poniżej albo w sekcji Terminy.");

  const numer = tekst(o.numer);
  let nrKarty = null;
  // Numer karty kierowcy ma zawsze 16 znaków — krótszy lub dłuższy to zgubiona albo dopisana cyfra przy odczycie.
  if (d.kind === "kartaKierowcy" && numer && numer.replace(/\s+/g, "").length !== 16) ostrzezenia.push(`Odczytany numer karty kierowcy ma ${numer.replace(/\s+/g, "").length} znaków, a powinien mieć 16 — sprawdź go z kartą (pole 5b) i popraw w polu „Numer”.`);
  if (d.kind === "kartaKierowcy" && numer) {
    const nowy = numer.replace(/\s+/g, "").toUpperCase();
    const obecny = tekst(k?.nrKarty).replace(/\s+/g, "").toUpperCase();
    if (nowy !== obecny) {
      // Numer o złej długości nie może trafić do kartoteki — po nim łączymy pliki z tachografu (30.11.2026:
      // odczyt zgubił cyfrę, a zaznaczone pole nadpisało dobry numer).
      const zly = nowy.length !== 16;
      nrKarty = { obecny: tekst(k?.nrKarty), nowy, zaznacz: !obecny && !zly, zly };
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
    nrKarty: wybor.nrKarty?.zaznacz && tekst(wybor.nrKarty.nowy).replace(/\s+/g, "").length === 16 ? tekst(wybor.nrKarty.nowy).replace(/\s+/g, "").toUpperCase() : "",
  };
}

// ── JEDNO MIEJSCE WGRYWANIA (user, 30.11.2026): „wgrywam co chcę, AI samo rozpoznaje co to jest i dopisuje
// tam, gdzie należy” — jak w panelu aut. Jeden odczyt: rodzaj dokumentu + wszystkie pola naraz. ──
export const RODZAJ_UMOWA = "umowa";

const OPIS_RODZAJOW = `Rodzaje (pole "rodzaj" — dokładnie jedna z wartości):
- "prawoJazdy" — prawo jazdy
- "kod95" — karta kwalifikacji kierowcy albo świadectwo kwalifikacji zawodowej (osobny dokument, nie prawo jazdy)
- "kartaKierowcy" — karta kierowcy do tachografu
- "badania" — orzeczenie lekarskie kierowcy
- "psychotesty" — orzeczenie psychologiczne kierowcy
- "a1" — zaświadczenie A1 z ZUS (ustawodawstwo dot. zabezpieczenia społecznego przy pracy za granicą; formularz UE z nagłówkiem „A1”)
- "paszport" — paszport
- "pobyt" — karta pobytu, wiza albo decyzja o pobycie
- "oswiadczenie" — oświadczenie o powierzeniu pracy cudzoziemcowi albo zezwolenie na pracę
- "swiadectwo" — świadectwo kierowcy (driver attestation)
- "umowa" — umowa między firmą a kierowcą (zlecenia, o współpracy / świadczenie usług, o pracę, aneks). NIE rozwiązanie ani wypowiedzenie umowy.
- "rozwiazanie" — rozwiązanie albo wypowiedzenie umowy (także porozumienie stron o rozwiązaniu); dataWydania = data pisma
- "zus" — formularz ZUS: zgłoszenie do ubezpieczeń (ZUA, ZZA), wyrejestrowanie (ZWUA) i podobne; dataWydania = data powstania obowiązku ubezpieczeń albo data zgłoszenia. NIE zaświadczenie A1.
- "rachunek" — rachunek do umowy zlecenia albo faktura wystawiona przez kierowcę za jego pracę
- "przelew" — potwierdzenie przelewu wynagrodzenia dla kierowcy
- "inne" — cokolwiek innego`;
const OPIS_POL = `{
  "rodzaj": "...",
  "coToJest": "krótki opis dokumentu po polsku, np. „prawo jazdy kat. C+E”, „umowa zlecenia”, „zaświadczenie o niekaralności”",
  "imie": "imię osoby z dokumentu, alfabetem łacińskim, albo null",
  "nazwisko": "nazwisko osoby z dokumentu, alfabetem łacińskim, albo null",
  "numer": "numer dokumentu albo umowy, jeśli jest; inaczej null",
  "dataWydania": "data wydania dokumentu / zawarcia umowy YYYY-MM-DD albo null",
  "waznyDo": "data ważności dokumentu YYYY-MM-DD albo null (przy umowie zostaw null)",
  "bezterminowo": true albo false,
  "kategoriaDo": "tylko prawo jazdy: YYYY-MM-DD albo null",
  "kod95Do": "tylko prawo jazdy: YYYY-MM-DD albo null",
  "okres": "tylko rachunek i przelew: miesiąc, ZA KTÓRY jest wynagrodzenie, w formacie YYYY-MM (z treści: „za wrzesień 2026”, tytuł przelewu „09/2026”, numer rachunku z miesiącem); gdy dokument tego nie mówi — null. To nie musi być miesiąc wystawienia ani zapłaty.",
  "rozwiazanie": tylko gdy rodzaj="rozwiazanie", inaczej null: {
    "umowaZDnia": "data zawarcia umowy, którą to pismo rozwiązuje (np. „umowa zlecenia z dnia 01.01.2026”) YYYY-MM-DD albo null",
    "koniec": "OSTATNI dzień obowiązywania umowy YYYY-MM-DD: przy rozwiązaniu ze skutkiem natychmiastowym / z chwilą podpisania — data pisma; przy wskazanej dacie rozwiązania — ta data; przy wypowiedzeniu z okresem — dzień, w którym okres upływa, tylko jeśli pismo podaje go wprost; inaczej null"
  },
  "umowa": tylko gdy rodzaj="umowa", inaczej null: {
    "rodzaj": "zlecenie" — umowa zlecenia; "faktura" — kontrakt B2B: umowa o współpracy / świadczenie usług rozliczana fakturą; "etat" — umowa o pracę; null — inny rodzaj,
    "od": "pierwszy dzień obowiązywania YYYY-MM-DD albo null (gdy umowa mówi „od dnia zawarcia” — data zawarcia)",
    "do": "ostatni dzień obowiązywania YYYY-MM-DD; null, gdy czas nieokreślony albo końca nie podano",
    "stawkaGodzinowa": liczba — stawka brutto za godzinę w zł, jeśli umowa ją podaje, inaczej null
  }
}`;
const OPIS_WSKAZOWEK = `Wskazówki do poszczególnych rodzajów:
${Object.values(WSKAZOWKI).join("\n")}
Przepisuj DOKŁADNIE z dokumentu, daty w formacie YYYY-MM-DD. Czego nie widać albo nie da się pewnie odczytać — null. NIE wyliczaj terminów samodzielnie.`;

export const PROMPT_ROZPOZNANIA_KIEROWCY = `To skan, zdjęcie lub PDF dokumentu dotyczącego kierowcy zawodowego w firmie transportowej.
Najpierw rozpoznaj, CO to za dokument, potem przepisz z niego dane.
${OPIS_RODZAJOW}
Odpowiedz TYLKO w formacie JSON (bez markdown):
${OPIS_POL}
${OPIS_WSKAZOWEK}`;

/**
 * Kilka plików naraz (user, 30.11.2026): AI ma samo połączyć przód i tył tego samego dokumentu w JEDEN dokument,
 * a różne dokumenty zostawić osobno. Jedno zapytanie ze wszystkimi plikami, ponumerowanymi w kolejności wyboru.
 */
export const promptGrupowaniaKierowcy = (ile) => `Dostajesz ${ile} plików (zdjęcia lub PDF) ponumerowanych „Plik 1” … „Plik ${ile}” — to dokumenty kierowcy zawodowego w firmie transportowej, sfotografowane po kolei.
ZADANIE 1 — pogrupuj pliki w dokumenty:
- przód i tył TEGO SAMEGO dokumentu (ta sama karta: prawo jazdy, karta kierowcy, karta kwalifikacji, karta pobytu) to JEDEN dokument z dwiema stronami,
- strona z samym opisem pól albo tabelą kategorii bez nazwiska to tył karty — dołącz ją do przodu, do którego pasuje wzorem i kolorem (zwykle zdjęcie tuż obok),
- dwa RÓŻNE dokumenty nigdy nie trafiają do jednej grupy, nawet jeśli należą do tej samej osoby; dokumenty różnych osób też zostają osobno,
- plik PDF jest zawsze osobnym dokumentem,
- gdy nie masz pewności, zostaw plik jako osobny dokument.
ZADANIE 2 — dla każdego dokumentu rozpoznaj rodzaj i przepisz dane ze WSZYSTKICH jego stron razem (np. ważność prawa jazdy z przodu, kategorie i kod 95 z tyłu).
${OPIS_RODZAJOW}
Odpowiedz TYLKO w formacie JSON (bez markdown): {"dokumenty": [ … ]}, gdzie każdy dokument to obiekt z polem "strony" (numery plików w kolejności przód → tył, np. [1, 2]) oraz polami:
${OPIS_POL}
Każdy numer pliku od 1 do ${ile} musi wystąpić dokładnie w jednym dokumencie.
${OPIS_WSKAZOWEK}`;

/**
 * Odpowiedź grupowania → lista dokumentów [{ strony: [indeksy plików od 0], dane }] w kolejności pierwszej strony.
 * Zasady bezpieczeństwa (AI się myli): każdy plik trafia do dokładnie jednego dokumentu; plik pominięty przez AI
 * staje się osobnym dokumentem bez danych (`dane: null` → będzie rozpoznany pojedynczo); grupa z plikiem, który
 * nie jest zdjęciem (PDF), jest rozbijana na pojedyncze pliki — PDF-a nie doklejamy do zdjęć.
 */
export function dokumentyZGrupowania(odp, ile, czyZdjecie = () => true) {
  const zajete = new Set(), wynik = [];
  for (const d of Array.isArray(odp?.dokumenty) ? odp.dokumenty : []) {
    const strony = [...new Set((Array.isArray(d?.strony) ? d.strony : []).map(n => Number(n) - 1))].filter(i => Number.isInteger(i) && i >= 0 && i < ile && !zajete.has(i));
    if (!strony.length) continue;
    strony.forEach(i => zajete.add(i));
    if (strony.length > 1 && !strony.every(czyZdjecie)) { for (const i of strony) wynik.push({ strony: [i], dane: null }); continue; }
    const { strony: _pomijam, ...dane } = d;
    wynik.push({ strony, dane });
  }
  for (let i = 0; i < ile; i++) if (!zajete.has(i)) wynik.push({ strony: [i], dane: null });
  return wynik.sort((a, b) => a.strony[0] - b.strony[0]);
}


/** Rodzaj z odpowiedzi AI: jeden z pilnowanych dokumentów, "umowa" albo "inne" (także gdy AI zwróci coś spoza listy). */
export function rodzajZRozpoznania(dane) {
  const r = tekst(dane?.rodzaj);
  if (r === RODZAJ_UMOWA) return RODZAJ_UMOWA;
  return DOKUMENT[r] && !DOKUMENT[r].bezSkanu ? r : RODZAJ_INNE.id;
}

/** Odpowiedź rozpoznania → kształt, którego oczekuje `umowaZOdczytu` (utils/umowyKierowcy). */
export function umowaZRozpoznania(dane) {
  const o = dane || {}, u = o.umowa || {};
  return { czyUmowa: true, rodzaj: u.rodzaj ?? null, coToJest: o.coToJest ?? null, numer: o.numer ?? null, zawarta: o.dataWydania ?? null, od: u.od ?? null, do: u.do ?? null, stawkaGodzinowa: u.stawkaGodzinowa ?? null, wykonawca: `${tekst(o.imie)} ${tekst(o.nazwisko)}`.trim() || null };
}

/** Opis nowego skanu na liście: nazwa rodzaju, a przy „innym dokumencie” to, co rozpoznało AI, albo nazwa pliku. */
/** Miesiąc rachunku / przelewu z odczytu AI („RRRR-MM”) albo "". */
export const okresZRozpoznania = (dane) => (poprawnyOkres(tekst(dane?.okres)) ? tekst(dane.okres) : "");

export function opisNowegoSkanu(rodzaj, dane, nazwaPliku) {
  if (rodzaj !== RODZAJ_INNE.id) return DOKUMENT[rodzaj]?.label || "Dokument";
  const co = tekst(dane?.coToJest);
  return co ? co.charAt(0).toUpperCase() + co.slice(1) : tekst(nazwaPliku).replace(/\.[^.]+$/, "") || RODZAJ_INNE.label;
}
