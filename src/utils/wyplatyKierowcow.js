// wyplatyKierowcow — zestawienie wynagrodzeń i czasu pracy kierowców (etap 6 panelu kierowców, XII.2026).
// Czysta logika, bez Reacta i Firebase.
//
// WZÓR wskazał user (30.11.2026): „tu masz zestawienie, jak będziemy pilnować ich czasu pracy i wypłat” —
// `Zestawienie_wynagrodzen_kierowcy_IX-X_2026.pdf`. Jeden wiersz = kierowca × miesiąc:
//   • godziny z karty (jazda, inna praca, dyspozycyjność) — AUTOMATYCZNIE z plików DDD (`raportMiesiaca`),
//   • stawka zł/h brutto — z umowy zlecenia,
//   • wynagrodzenie brutto, składki zleceniobiorcy, netto do wypłaty — wpisuje RĘCZNIE admin (z rachunku),
//   • łącznie godzin = brutto ÷ stawka (do pełnej minuty); gotowość do świadczenia usług = łącznie − karta.
//
// ZMIANA 1.12.2026 (user): „powinna się przeliczać stawka + godziny, dodatkowo musimy mieć możliwość wpisywania
// ręcznie godzin gotowości i wypłata się liczy automatycznie + admin może korygować ją ręcznie”. Od teraz:
//   • brutto = (godziny z karty + gotowość wpisana przez admina) × stawka — liczy się SAMO,
//   • admin może wpisać własne brutto (korekta) — wtedy godziny zostają, a wiersz jest oznaczony jako skorygowany,
//   • składki i netto nadal wpisuje admin z rachunku (nie zgadujemy ich — zależą od sytuacji zleceniobiorcy),
//   • stary sposób (samo brutto bez gotowości → gotowość wyliczona wstecz) działa dalej dla wpisów sprzed zmiany.
// Gotowość jest WYŁĄCZNIE sumą miesięczną „poza zapisem karty” — nie rozpisujemy jej na dni (nie ma
// takiego zapisu, nie zmyślamy rekordu). Brutto = kwota ze składkami zleceniobiorcy (na rachunku: poz. 3 + poz. 2).
//
// Dane: `kierowcyWyplaty/{kierowcaId_RRRR-MM}` — tylko admin. Kierowca na FAKTURĘ nie ma stawki godzinowej
// ani gotowości: u niego wpisuje się kwotę faktury, a na wydruk zestawienia zleceń nie trafia.
import { poprawnaData, FORMA_WSPOLPRACY } from "./kierowcy.js";
import { KIND_UMOWA } from "./umowyKierowcy.js";

// Nazwa zleceniodawcy w nagłówku wydruku — jak we wzorze usera.
export const ZLECENIODAWCA = "VBS Daniel Wrona";

const NAZWY_MIES = ["styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec", "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień"];
export const nazwaMiesiaca = (klucz) => { const [r, m] = String(klucz).split("-").map(Number); return `${NAZWY_MIES[m - 1] || "?"} ${r}`; };
export const idWyplaty = (kierowcaId, miesiac) => `${kierowcaId}_${miesiac}`;

const dwa = (n) => String(n).padStart(2, "0");
/** Minuty → „68:21” (zero jako „0:00”; puste jako „—”). */
export const fmtHM = (min) => (min == null || !Number.isFinite(min) ? "—" : `${min < 0 ? "−" : ""}${Math.floor(Math.abs(Math.round(min)) / 60)}:${dwa(Math.abs(Math.round(min)) % 60)}`);
/** Kwota → „4 706,92” (puste jako „—”). */
export const fmtKwota = (n) => (n === "" || n == null || !Number.isFinite(Number(n)) ? "—" : Number(n).toLocaleString("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[\u00a0\u202f]/g, " "));
const fmtData = (d) => (d ? d.split("-").reverse().join(".") : "");

/** „4 706,92 zł” → 4706.92; pusty albo nieczytelny wpis → "" (nie zero!). */
export function kwota(x) {
  if (typeof x === "number") return Number.isFinite(x) && x >= 0 ? Math.round(x * 100) / 100 : "";
  const s = String(x ?? "").replace(/\s/g, "").replace(/[^\d,.-]/g, "").replace(",", ".");
  if (s === "") return "";
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : "";
}

/** „20:30”, „20,5”, „20” → minuty; pusty albo nieczytelny wpis → "" (nie zero!). */
export function godzinyNaMinuty(x) {
  if (typeof x === "number") return Number.isFinite(x) && x >= 0 ? Math.round(x) : "";
  const s = String(x ?? "").trim().replace(/\s/g, "");
  if (s === "") return "";
  const hm = /^(\d{1,4}):([0-5]\d)$/.exec(s);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  if (!/^\d{1,4}([.,]\d{1,2})?$/.test(s)) return "";
  return Math.round(Number(s.replace(",", ".")) * 60);
}
/** Brutto z godzin: minuty × stawka, do grosza. */
export const bruttoZGodzin = (minuty, stawka) => Math.round((minuty / 60) * stawka * 100) / 100;

/** Formularz → pola do bazy; bez `undefined`. `gotowosc` w formularzu to tekst („20:30”), w bazie minuty. */
export function daneWyplaty(f) {
  return { gotowoscMin: godzinyNaMinuty(f.gotowosc), brutto: kwota(f.brutto), skladki: kwota(f.skladki), netto: kwota(f.netto), faktura: kwota(f.faktura), umowaId: String(f.umowaId || ""), uwagi: String(f.uwagi ?? "").trim(),
    // Rachunek do umowy (plik w Storage `kierowcyDocs/{kierowcaId}/rachunek_…`) — przechodzi przez każdy zapis bez zmian.
    rachunekUrl: String(f.rachunekUrl || ""), rachunekPath: String(f.rachunekPath || ""), rachunekNazwa: String(f.rachunekNazwa || ""),
    // Potwierdzenie przelewu (user, 2.12.2026: „do wypłat jako potwierdzenie”) — tak samo: plik przechodzi przez każdy zapis.
    przelewUrl: String(f.przelewUrl || ""), przelewPath: String(f.przelewPath || ""), przelewNazwa: String(f.przelewNazwa || "") };
}
/** Czy formularz jest pusty (zapis pustego usuwa wpis wypłaty). */
export const pustaWyplata = (d) => [d.gotowoscMin, d.brutto, d.skladki, d.netto, d.faktura].every(x => x === "" || x == null) && !d.uwagi && !d.rachunekPath && !d.przelewPath && !(d.przelewy || []).length;

/**
 * Potwierdzenia przelewów przy wypłacie — może być kilka w miesiącu (user, 2.12.2026: Kolabau ma dwa za 10.2026).
 * Lista `przelewy: [{ url, path, nazwa }]`; pojedyncze pola `przelewUrl/Path/Nazwa` to zapis sprzed listy —
 * pokazujemy go jako pierwszą pozycję, niczego nie przepisując w bazie.
 */
export function przelewyWyplaty(w) {
  const lista = (Array.isArray(w?.przelewy) ? w.przelewy : []).filter(p => p?.path && p?.url);
  const stary = w?.przelewPath && w?.przelewUrl && !lista.some(p => p.path === w.przelewPath) ? [{ url: w.przelewUrl, path: w.przelewPath, nazwa: w.przelewNazwa || "" }] : [];
  return [...stary, ...lista];
}

// ── Rachunek do umowy zlecenia czytany przez AI (user, 1.12.2026: „wgraj rachunek też”) ──
export const PROMPT_RACHUNKU = `To skan lub zdjęcie RACHUNKU do umowy zlecenia (zleceniobiorca: kierowca). Przepisz z niego dane.
Odpowiedz TYLKO w formacie JSON (bez markdown):
{
  "numer": "numer rachunku albo null",
  "data": "data wystawienia YYYY-MM-DD albo null",
  "zleceniobiorca": "imię i nazwisko zleceniobiorcy albo null",
  "liczbaGodzin": liczba godzin z rachunku jako liczba dziesiętna (np. 149.9) albo null, gdy rachunek jej nie podaje,
  "stawka": stawka za godzinę (liczba) albo null,
  "kwotaBrutto": kwota opisana na rachunku jako wynagrodzenie brutto (liczba) albo null,
  "skladkiSpoleczne": suma składek na ubezpieczenia społeczne finansowanych przez zleceniobiorcę (liczba) albo null,
  "doWyplaty": kwota do wypłaty / netto (liczba) albo null
}
Kwot NIE przeliczaj i nie zaokrąglaj — przepisz je tak, jak stoją na rachunku (kropka jako separator dziesiętny).
Czego nie widać, nie zgaduj — zwróć null.`;

const num = (x) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.round(x * 100) / 100 : null);
/**
 * Propozycja pól wiersza z odczytu rachunku — do sprawdzenia przez admina, nic nie zapisuje.
 * Składki i netto przepisujemy. Gotowość = godziny z rachunku − godziny z karty (gdy rachunek podaje godziny).
 * Brutta NIE wpisujemy jako korekty, gdy zgadza się z godzinami × stawka (samo albo razem ze składkami —
 * rachunki pokazują „brutto” na oba sposoby); gdy się nie zgadza, zostawiamy decyzję adminowi i mówimy, co widać.
 */
export function propozycjaZRachunku(odp, { kartaMin, stawka } = {}) {
  const o = odp && typeof odp === "object" ? odp : {};
  const brutto = num(o.kwotaBrutto), skladki = num(o.skladkiSpoleczne), netto = num(o.doWyplaty), godz = num(o.liczbaGodzin);
  const pola = {}, uwagi = [];
  if (skladki != null) pola.skladki = skladki;
  if (netto != null) pola.netto = netto;
  let lacznie = null;
  if (godz != null && kartaMin != null) {
    lacznie = Math.round(godz * 60);
    if (lacznie >= kartaMin) { pola.gotowoscMin = lacznie - kartaMin; uwagi.push(`Rachunek: ${fmtHM(lacznie)} godzin − z karty ${fmtHM(kartaMin)} = gotowość ${fmtHM(pola.gotowoscMin)}.`); }
    else { lacznie = null; uwagi.push(`Rachunek podaje ${String(godz).replace(".", ",")} h — mniej niż z karty (${fmtHM(kartaMin)}). Gotowości nie wpisuję.`); }
  }
  if (brutto != null) {
    const kandydaci = [brutto, ...(skladki != null ? [Math.round((brutto + skladki) * 100) / 100] : [])];
    const zGodzin = stawka && lacznie != null ? bruttoZGodzin(lacznie, stawka) : null;
    // Godziny na rachunku są zaokrąglone do minuty, więc kwota może się różnić o wartość jednej minuty pracy.
    const pasuje = zGodzin != null ? kandydaci.find(k => Math.abs(k - zGodzin) <= stawka / 60 + 0.005) : undefined;
    if (pasuje != null && Math.abs(pasuje - zGodzin) <= 0.005) uwagi.push(`Kwota z rachunku zgadza się z godzinami × stawka (${fmtKwota(zGodzin)} zł).`);
    else if (pasuje != null) { pola.brutto = pasuje; uwagi.push(`Brutto z rachunku ${fmtKwota(pasuje)} zł różni się od godzin × stawka (${fmtKwota(zGodzin)} zł) o zaokrąglenie godzin — wpisuję kwotę z rachunku.`); }
    else uwagi.push(`Na rachunku brutto ${fmtKwota(brutto)} zł${skladki != null ? ` (ze składkami ${fmtKwota(kandydaci[1])} zł)` : ""}${zGodzin != null ? ` — z godzin wychodzi ${fmtKwota(zGodzin)} zł` : ""}. Brutta nie zmieniam: ustaw gotowość albo wpisz korektę.`);
  }
  if (!Object.keys(pola).length && !uwagi.length) uwagi.push("AI nie odczytało z rachunku kwot ani godzin — wpisz je ręcznie.");
  return { pola, uwagi, numer: typeof o.numer === "string" ? o.numer.trim() : "" };
}

export function bladWyplaty(f, naFakture) {
  const d = daneWyplaty(f);
  const wpisano = (x) => String(x ?? "").trim() !== "";
  for (const [pole, nazwa] of [["brutto", "Brutto"], ["skladki", "Składki"], ["netto", "Netto"], ["faktura", "Kwota faktury"]]) {
    if (wpisano(f[pole]) && d[pole] === "") return `${nazwa}: wpisz kwotę liczbą, np. 4706,92.`;
  }
  if (naFakture) return "";
  if (wpisano(f.gotowosc) && d.gotowoscMin === "") return "Gotowość: wpisz godziny jako 20:30 albo 20,5.";
  if (d.brutto !== "" && d.netto !== "" && d.netto > d.brutto) return "Netto nie może być większe niż brutto.";
  if (d.brutto !== "" && d.skladki !== "" && d.skladki > d.brutto) return "Składki nie mogą być większe niż brutto.";
  return "";
}

const granice = (miesiac) => { const [r, m] = miesiac.split("-").map(Number); return { od: `${r}-${dwa(m)}-01`, do: `${r}-${dwa(m)}-${dwa(new Date(r, m, 0).getDate())}` }; };

/** Umowy kierowcy, które obowiązują choć jeden dzień w miesiącu — najwcześniej zaczęta pierwsza. */
export function umowyWMiesiacu(docs = [], kierowcaId, miesiac) {
  const g = granice(miesiac);
  return docs.filter(d => d.kind === KIND_UMOWA && d.kierowcaId === kierowcaId && poprawnaData(d.od) && d.od <= g.do && (!poprawnaData(d.do) || d.do >= g.od))
    .sort((a, b) => a.od.localeCompare(b.od));
}

/**
 * Umowa, do której liczymy miesiąc: ta wskazana przy wypłacie, a gdy nie wskazano — ta, która obowiązywała
 * najwcześniej (czyli na początku miesiąca). Gdy w miesiącu obowiązują dwie (u nas celowo zachodzą na siebie),
 * admin wybiera właściwą w formularzu — rachunek powołuje konkretną umowę.
 */
export function umowaDoWyplaty(umowy, wyplata) {
  return umowy.find(u => u.id === wyplata?.umowaId) || umowy[0] || null;
}

/** Opis umowy jak we wzorze: „UZ/2026/5 z 11.02.2026”. */
export function opisUmowy(u) {
  if (!u) return "";
  return [u.number, u.issueDate && `z ${fmtData(u.issueDate)}`].filter(Boolean).join(" ") || `od ${fmtData(u.od)}`;
}

/**
 * Jeden wiersz zestawienia. `karta` = suma z `raportMiesiaca` ({ drive, work, avail, razem } w minutach,
 * `pracaSpozaTacho`) albo null, gdy godzin nie udało się pobrać.
 */
export function wierszZestawienia({ k, umowa, karta, wyplata }) {
  // Rodzaj rozliczenia: z umowy w panelu, a gdy jej nie ma — z formy współpracy zaznaczonej w kartotece.
  const rodzaj = umowa?.rodzajUmowy || (FORMA_WSPOLPRACY[k?.forma] ? k.forma : "");
  const naFakture = rodzaj === "faktura", naEtacie = rodzaj === "etat";
  const stawka = !naFakture && !naEtacie && typeof umowa?.stawka === "number" && umowa.stawka > 0 ? umowa.stawka : null;
  const w = wyplata || {};
  const bruttoReczne = typeof w.brutto === "number" ? w.brutto : null;
  const gotowoscWpisana = typeof w.gotowoscMin === "number" ? w.gotowoscMin : null;
  const kartaMin = karta ? karta.razem : null;
  // Liczenie z godzin: jest stawka i godziny z karty, a admin nie wpisał samego brutto „po staremu”.
  // Miesiąc bez godzin na karcie i bez żadnego wpisu to „nie świadczył usług”, nie wypłata 0,00.
  const zGodzin = !!stawka && kartaMin != null && (bruttoReczne == null || gotowoscWpisana != null) && (kartaMin > 0 || gotowoscWpisana != null);
  let brutto = bruttoReczne, lacznieMin = null, gotowoscMin = null, bruttoWyliczone = null;
  if (zGodzin) {
    gotowoscMin = gotowoscWpisana ?? 0;
    lacznieMin = kartaMin + gotowoscMin;
    bruttoWyliczone = bruttoZGodzin(lacznieMin, stawka);
    brutto = bruttoReczne ?? bruttoWyliczone;
  } else if (bruttoReczne != null && stawka) {
    lacznieMin = Math.round((bruttoReczne / stawka) * 60);
    gotowoscMin = kartaMin != null ? lacznieMin - kartaMin : null;
  }
  // Różnica do wartości jednej minuty pracy to zaokrąglenie godzin na rachunku (godziny podane do minuty), nie korekta.
  const skorygowano = zGodzin && bruttoReczne != null && Math.abs(bruttoReczne - bruttoWyliczone) > stawka / 60 + 0.005;
  const ostrzezenia = [];
  if (!umowa) ostrzezenia.push(rodzaj && rodzaj !== "zlecenie"
    ? { waga: "uwaga", tekst: `W panelu nie ma umowy na ten miesiąc — forma z kartoteki: ${FORMA_WSPOLPRACY[rodzaj].label}.` }
    : { waga: "pilne", tekst: "Brak umowy obowiązującej w tym miesiącu." });
  if (umowa && !naFakture && !naEtacie && !stawka) ostrzezenia.push({ waga: "uwaga", tekst: "Przy umowie nie ma stawki za godzinę — nie da się policzyć godzin łącznie i gotowości." });
  if (skorygowano) ostrzezenia.push({ waga: "uwaga", tekst: `Brutto skorygowane ręcznie: z godzin wychodzi ${fmtKwota(bruttoWyliczone)} zł (${fmtHM(lacznieMin)} × ${fmtKwota(stawka)}), wpisano ${fmtKwota(bruttoReczne)} zł.` });
  if (zGodzin ? (brutto < bruttoZGodzin(kartaMin, stawka) - 0.005) : (gotowoscMin != null && gotowoscMin < 0)) {
    const brak = Math.round((bruttoZGodzin(kartaMin, stawka) - brutto) * 100) / 100;
    ostrzezenia.push({ waga: "pilne", tekst: zGodzin
      ? `Wpisane brutto jest niższe niż godziny z karty × stawka o ${fmtKwota(brak)} zł (z karty ${fmtHM(kartaMin)} × ${fmtKwota(stawka)} = ${fmtKwota(bruttoZGodzin(kartaMin, stawka))} zł).`
      : `Rachunek jest niższy niż godziny z karty × stawka o ${fmtKwota(brak)} zł (z karty ${fmtHM(kartaMin)}, z rachunku wychodzi ${fmtHM(lacznieMin)}).` });
  }
  // Dni bez zapisu i koniec zapisu przed końcem miesiąca NIE są ostrzeżeniem: karta wyjęta na weekend albo
  // urlop wygląda tak samo jak nieodczytana. Sygnałem brakującego odczytu jest praca, którą widzi GPS, a karta nie.
  if (karta && karta.pracaSpozaTacho >= 30) ostrzezenia.push({ waga: "uwaga", tekst: `GPS widzi jeszcze ${fmtHM(karta.pracaSpozaTacho)} pracy poza zapisem karty (niewliczone).` });
  if (brutto != null && typeof w.skladki === "number" && typeof w.netto === "number" && w.netto + w.skladki > brutto + 0.005) ostrzezenia.push({ waga: "uwaga", tekst: "Netto i składki razem przekraczają brutto — sprawdź kwoty z rachunkiem." });
  return {
    kierowcaId: k.id, rodzaj, naFakture, naEtacie, umowa, stawka,
    jazda: karta?.drive ?? null, inna: karta?.work ?? null, dyspozycyjnosc: karta?.avail ?? null, kartaMin,
    gotowoscMin, lacznieMin, brutto, skladki: typeof w.skladki === "number" ? w.skladki : null, netto: typeof w.netto === "number" ? w.netto : null,
    faktura: typeof w.faktura === "number" ? w.faktura : null, uwagi: w.uwagi || "",
    rachunekUrl: w.rachunekUrl || "", rachunekNazwa: w.rachunekNazwa || "", przelewUrl: w.przelewUrl || "", przelewNazwa: w.przelewNazwa || "",
    // „nie świadczył usług” — jak we wzorze: jest umowa, a w miesiącu nie ma ani godzin z karty, ani wypłaty.
    bezUslug: !!umowa && !naFakture && !naEtacie && brutto == null && kartaMin === 0,
    zGodzin, skorygowano, bruttoWyliczone, bruttoReczne, gotowoscWpisana,
    wpisano: naFakture ? typeof w.faktura === "number" : (bruttoReczne != null || gotowoscWpisana != null || typeof w.skladki === "number" || typeof w.netto === "number"),
    ostrzezenia,
  };
}

/** Sumy wierszy ze zleceń (stopka zestawienia). Wiersz bez wypłaty wnosi tylko godziny z karty. */
export function sumyZestawienia(wiersze) {
  const s = { jazda: 0, inna: 0, dyspozycyjnosc: 0, kartaMin: 0, gotowoscMin: 0, lacznieMin: 0, brutto: 0, skladki: 0, netto: 0 };
  for (const w of wiersze) {
    if (w.naFakture || w.bezUslug) continue;
    for (const pole of Object.keys(s)) if (typeof w[pole] === "number") s[pole] += w[pole];
  }
  for (const pole of ["brutto", "skladki", "netto"]) s[pole] = Math.round(s[pole] * 100) / 100;
  return s;
}

/** Jedna stawka wspólna dla wszystkich wierszy (do podtytułu wydruku) albo null, gdy stawki się różnią. */
export function wspolnaStawka(wiersze) {
  const stawki = [...new Set(wiersze.filter(w => !w.naFakture && w.stawka).map(w => w.stawka))];
  return stawki.length === 1 ? stawki[0] : null;
}
