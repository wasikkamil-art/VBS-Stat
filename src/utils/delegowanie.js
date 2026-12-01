// delegowanie — godziny pracy kierowcy w podziale na kraje i rodzaj przewozu (XII.2026). Czysta logika.
//
// PO CO (user, 1.12.2026): osobny moduł z danych kart kierowców (DDD) i raportu przekroczeń granic
// z widziszwszystko; frachty czytamy TYLKO po to, żeby odróżnić delegowanie (kabotaż, przewóz między
// krajami trzecimi) od przewozu z Polski / do Polski i tranzytu. Przepisy i źródła: WIEDZA-DELEGOWANIE-KIEROWCOW.md.
//
// ⚠️ Wynik jest SZACUNKIEM do rozmowy, nie rozliczeniem płacowym:
//   • kraj w danej minucie = kraj pobytu AUTA z raportu granic (kierowca jeździ zwykle jednym autem),
//   • rodzaj przewozu = z miejsc załadunku i rozładunku we frachcie, czas kursu = od końca poprzedniego
//     kursu do rozładunku tego kursu (dojazd na pusto liczymy do kursu, do którego prowadzi),
//   • godziny we frachcie są PLANOWANE, nie rzeczywiste — na granicy dwóch kursów minuty mogą trafić nie tam,
//   • stawki krajów pochodzą z opracowań branżowych (patrz STAWKI_KRAJOW.zrodlo) — do potwierdzenia urzędowo.

/** Stawki minimalne krajów w EUR/h, stan 2026. `pewne: false` = jedno źródło albo rozbieżne dane. */
export const STAWKI_KRAJOW = {
  // `okresy`: stawka zmienia się w czasie — obowiązuje ostatni wpis z datą nie późniejszą niż miesiąc rozliczenia.
  DE: { eur: 13.90, opis: "ustawowa (MiLoG) — potwierdzona urzędowo; brak układu zbiorowego dla transportu", pewne: true,
    okresy: [{ od: "2026-01", eur: 13.90 }, { od: "2027-01", eur: 14.60 }] },
  FR: { eur: 12.31, opis: "SMIC — potwierdzony urzędowo; stawki układowe na starcie są niższe od SMIC, dodatki (noc, nadgodziny) niepoliczone", pewne: true,
    okresy: [{ od: "2026-01", eur: 12.02 }, { od: "2026-06", eur: 12.31 }, { od: "2026-12", eur: 12.51 }] },
  BE: { eur: 14.54, opis: "układ PC 140.03, najniższy poziom 2026", pewne: false },
  NL: { eur: 16.64, opis: "cao Beroepsgoederenvervoer, skala D start, od 1.01.2026", pewne: false },
  AT: { eur: 12.92, opis: "Kollektivvertrag, ciągnik z naczepą, najniższy staż", pewne: false },
  IT: { eur: 11.39, opis: "układ zbiorowy, pojazdy powyżej 8 t (jedno źródło)", pewne: false },
  ES: { eur: 9.26, opis: "stawka bazowa (jedno źródło; układy regionalne)", pewne: false },
  PT: { eur: 7.05, opis: "najniższa stawka układowa (jedno źródło)", pewne: false },
  LU: { eur: 15.63, opis: "układ zbiorowy, niewykwalifikowany (jedno źródło)", pewne: false },
  SK: { eur: 6.59, opis: "Kodeks pracy, 3. grupa, 2026 (jedno źródło)", pewne: false },
};
/** Minimalna stawka godzinowa w Polsce 2026 — przyjmowana, gdy przy kierowcy nie ma stawki z umowy. */
export const STAWKA_MINIMALNA_PL = 31.40;
export const ZWOLNIENIE_PIT_EUR = 20;   // art. 21 ust. 1 pkt 23d ustawy o PIT — za dzień pobytu za granicą

export const RODZAJE_PRZEWOZU = {
  dwustronny: { label: "z Polski / do Polski", delegowanie: false },
  kabotaz: { label: "kabotaż", delegowanie: true },
  cross: { label: "między krajami trzecimi", delegowanie: true },
  nieznany: { label: "nierozpoznany", delegowanie: false },
};

const dwa = (n) => String(n).padStart(2, "0");
export const bezOdstepow = (s) => String(s || "").replace(/\s/g, "").toUpperCase();
export const fmtHM = (min) => `${Math.floor(Math.round(min) / 60)}:${dwa(Math.round(min) % 60)}`;

/**
 * Raport przekroczeń granic z widziszwszystko (CSV: `Pojazd;Data;Wyjazd z;Przyjazd do`, data
 * `01.09.2026, 15:01:13` w czasie lokalnym). Zwraca { przekroczenia: [{ pojazd, t, z, doKraju }], bledy: [] }.
 */
export function parsujRaportGranic(tekst) {
  const linie = String(tekst || "").replace(/^\uFEFF/, "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const przekroczenia = [], bledy = [];
  if (!linie.length || !/pojazd/i.test(linie[0]) || !/wyjazd/i.test(linie[0])) return { przekroczenia, bledy: ["To nie wygląda na raport przekroczeń granic (brak nagłówka „Pojazd;Data;Wyjazd z;Przyjazd do”)."] };
  linie.slice(1).forEach((l, i) => {
    const [p, d, z, doK] = l.split(";").map(x => (x || "").trim());
    const m = /^(\d{2})\.(\d{2})\.(\d{4}),?\s+(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(d || "");
    if (!p || !m || !/^[A-Z]{2}$/.test(z) || !/^[A-Z]{2}$/.test(doK)) { bledy.push(`Wiersz ${i + 2}: nie rozumiem „${l.slice(0, 60)}”.`); return; }
    przekroczenia.push({ pojazd: bezOdstepow(p), t: new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)).getTime(), z, doKraju: doK });
  });
  return { przekroczenia, bledy };
}

const miesiacZ = (t) => { const d = new Date(t); return `${d.getFullYear()}-${dwa(d.getMonth() + 1)}`; };
/**
 * Zapis raportu w bazie: dokument per miesiąc. Wgrany plik ZASTĘPUJE w danym miesiącu wpisy aut, które w nim są,
 * a wpisy pozostałych aut zostawia (raporty można wgrywać auto po aucie albo całą flotę naraz).
 * `zapisane` = { "RRRR-MM": [{ pojazd, t, z, doKraju }] }. Zwraca { "RRRR-MM": nowaLista } tylko dla miesięcy z pliku.
 */
export function scalRaport(zapisane = {}, nowe = []) {
  const wynik = {};
  for (const m of [...new Set(nowe.map(x => miesiacZ(x.t)))]) {
    const zPliku = nowe.filter(x => miesiacZ(x.t) === m);
    const auta = new Set(zPliku.map(x => x.pojazd));
    wynik[m] = [...(zapisane[m] || []).filter(x => !auta.has(x.pojazd)), ...zPliku]
      .map(x => ({ pojazd: x.pojazd, t: x.t, z: x.z, doKraju: x.doKraju })).sort((a, b) => a.pojazd.localeCompare(b.pojazd) || a.t - b.t);
  }
  return wynik;
}

/** Miesiące („RRRR-MM”), których dotyczy raport — do podpowiedzi po wgraniu pliku. */
export function miesiaceRaportu(przekroczenia) {
  return [...new Set(przekroczenia.map(x => { const d = new Date(x.t); return `${d.getFullYear()}-${dwa(d.getMonth() + 1)}`; }))].sort();
}

/**
 * Okresy pobytu auta w krajach w zakresie [odMs, doMs). Przed pierwszym przekroczeniem auto jest w kraju,
 * z którego wtedy wyjechało. Skok przez granicę i z powrotem krótszy niż `szumMin` minut (jazda wzdłuż
 * granicy: ES/PT, RO/RS) jest wygładzany — okres zostaje przy kraju sprzed skoku.
 */
export function okresyWKrajach(przekroczeniaAuta, odMs, doMs, szumMin = 30) {
  const l = [...przekroczeniaAuta].sort((a, b) => a.t - b.t);
  if (!l.length) return [];
  let okresy = [{ a: -Infinity, b: l[0].t, kraj: l[0].z }];
  l.forEach((x, i) => okresy.push({ a: x.t, b: i + 1 < l.length ? l[i + 1].t : Infinity, kraj: x.doKraju }));
  // wygładzanie: A → B (krótko) → A  ⇒  A
  let zmiana = true;
  while (zmiana) {
    zmiana = false;
    for (let i = 1; i < okresy.length - 1; i++) {
      if (okresy[i].b - okresy[i].a < szumMin * 60000 && okresy[i - 1].kraj === okresy[i + 1].kraj) {
        okresy.splice(i - 1, 3, { a: okresy[i - 1].a, b: okresy[i + 1].b, kraj: okresy[i - 1].kraj });
        zmiana = true; break;
      }
    }
  }
  return okresy.map(o => ({ a: Math.max(o.a, odMs), b: Math.min(o.b, doMs), kraj: o.kraj })).filter(o => o.b > o.a);
}

const KRAJE_Z_PREFIKSU = { D: "DE", F: "FR", A: "AT", I: "IT", E: "ES", P: "PT", B: "BE", L: "LU", H: "HU", S: "SE", N: "NO", GB: "UK" };
/** Kraj punktu frachtu z kodu pocztowego z prefiksem („CZ 349 01”, „D-10115”, „26-600” = PL). "" gdy nie da się ustalić. */
export function krajPunktu(kod) {
  const s = String(kod || "").trim().toUpperCase();
  if (!s) return "";
  const m = /^([A-Z]{1,3})[\s-]*\d/.exec(s) || /^([A-Z]{2})\b/.exec(s);
  if (m) return KRAJE_Z_PREFIKSU[m[1]] || (m[1].length === 2 ? m[1] : "");
  if (/^\d{2}-\d{3}/.test(s)) return "PL";
  if (/^\d{4}\s?[A-Z]{2}\b/.test(s)) return "NL";   // holenderski kod „1362 LB”
  return "";
}
/** Kraj pobytu auta w chwili `t` wg okresów z raportu granic; "" poza zakresem raportu. */
export const krajWChwili = (okresy, t) => (Number.isFinite(t) ? okresy.find(o => t >= o.a && t < o.b)?.kraj || "" : "");

const czas = (data, godz, domyslna) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data || "")) return null;
  const g = /^\d{1,2}:\d{2}/.test(godz || "") ? godz : domyslna;
  return new Date(`${data}T${g.padStart(5, "0")}:00`).getTime();
};

/**
 * Kursy auta z frachtów, po kolei. Każdy: punkty załadunku i rozładunku z krajem, rodzaj przewozu,
 * kraje delegowania i przedział czasu [odMs, doMs] (od końca poprzedniego kursu do ostatniego rozładunku).
 * Rodzaj: PL wśród załadunków albo rozładunków → dwustronny; wszystkie punkty w jednym obcym kraju → kabotaż;
 * inaczej → między krajami trzecimi. Brak kraju przy którymś punkcie → nierozpoznany.
 */
export function kursyZFrachtow(frachty = [], vehicleId, okresy = []) {
  // Kraj punktu: z prefiksu kodu pocztowego, a gdy go nie ma (sam „34800”) — z pozycji auta o planowanej
  // godzinie załadunku / rozładunku (raport granic). `zPozycji` zaznacza punkty ustalone tą drugą drogą.
  let zPozycji = 0;
  const punkt = (kod, t) => { const k = krajPunktu(kod); if (k) return k; const p = krajWChwili(okresy, t); if (p) zPozycji += 1; return p; };
  const lista = frachty.filter(f => f.vehicleId === vehicleId).map(f => {
    zPozycji = 0;
    const zal = ["", "2"].map(n => { const t = czas(f[`dataZaladunku${n}`], f[`godzZaladunku${n}`], "12:00"); return { kraj: punkt(f[`zaladunekKodPocztowy${n}`] || f[`zaladunekKod${n}`], t), t, jest: !!(f[`zaladunekMiasto${n}`] || f[`zaladunekKodPocztowy${n}`] || f[`dataZaladunku${n}`]) }; }).filter(p => p.jest);
    const roz = ["", "2", "3", "4", "5"].map(n => { const t = czas(f[`dataRozladunku${n}`], f[`godzRozladunku${n}`], "12:00"); return { kraj: punkt(f[`dokodPocztowy${n}`] || f[`dokod${n}`], t), t, jest: !!(f[`dokodMiasto${n}`] || f[`dokodPocztowy${n}`] || f[`dataRozladunku${n}`]) }; }).filter(p => p.jest);
    const start = Math.min(...zal.map(p => p.t).filter(Number.isFinite)), koniec = Math.max(...roz.map(p => p.t).filter(Number.isFinite), ...zal.map(p => p.t).filter(Number.isFinite));
    const kZ = zal.map(p => p.kraj), kR = roz.map(p => p.kraj), wszystkie = [...kZ, ...kR];
    let rodzaj = "nieznany", uwaga = "";
    if (!zal.length || !roz.length || wszystkie.some(k => !k)) uwaga = "brak kraju przy załadunku albo rozładunku";
    else if (wszystkie.every(k => k === "PL")) rodzaj = "dwustronny";   // przewóz krajowy — poza delegowaniem
    else if (kZ.includes("PL") || kR.includes("PL")) {
      rodzaj = "dwustronny";
      // Dozwolone czynności dodatkowe: 1 w kursie z Polski, 2 w kursie do Polski (dyrektywa 2020/1057 art. 1 ust. 3).
      const dodatkowe = wszystkie.length - 2, limit = kR.includes("PL") && !kZ.includes("PL") ? 2 : 1;
      if (dodatkowe > limit) uwaga = `${dodatkowe} dodatkowe czynności załadunku / rozładunku (limit ${limit}) — sprawdź, czy to nadal przewóz dwustronny`;
    } else if (new Set(wszystkie).size === 1) rodzaj = "kabotaz";
    else rodzaj = "cross";
    return { id: f.id, start, koniec, zal: kZ, roz: kR, rodzaj, uwaga, zPozycji, krajeDelegowania: RODZAJE_PRZEWOZU[rodzaj].delegowanie ? [...new Set(wszystkie)] : [] };
  }).filter(k => Number.isFinite(k.start) && Number.isFinite(k.koniec)).sort((a, b) => a.start - b.start || a.koniec - b.koniec);
  let poprzedni = null;
  return lista.map(k => {
    // Pierwszy kurs zaczyna się załadunkiem; każdy następny — końcem poprzedniego (dojazd na pusto należy do niego).
    const odMs = poprzedni == null ? k.start : Math.min(poprzedni, k.koniec);
    poprzedni = Math.max(poprzedni ?? -Infinity, k.koniec);
    return { ...k, odMs, doMs: k.koniec };
  });
}

const PUSTE = () => ({ drive: 0, work: 0, avail: 0 });
export const STATUSY = ["delegowanie", "wylaczone", "nieprzypisane"];

/**
 * Minuty pracy z karty w podziale: kraj → status → rodzaj czynności.
 * Status: "delegowanie" (kabotaż albo kraj załadunku/rozładunku w przewozie między krajami trzecimi),
 * "wylaczone" (kurs z Polski / do Polski albo tranzyt), "nieprzypisane" (brak kursu albo kurs nierozpoznany).
 * Polska zawsze jako "wylaczone". `segmenty`: [{ startMs, endMs, type }] — tylko zapis karty i korekty.
 */
export function rozliczGodziny({ segmenty = [], okresy = [], kursy = [], odMs, doMs }) {
  const kraje = {};
  const dodaj = (kraj, status, typ, min) => { const K = (kraje[kraj] ||= { delegowanie: PUSTE(), wylaczone: PUSTE(), nieprzypisane: PUSTE() }); K[status][typ] += min; };
  for (const s of segmenty) {
    if (!["drive", "work", "avail"].includes(s.type)) continue;
    for (const o of okresy) {
      const a = Math.max(s.startMs, o.a, odMs), b = Math.min(s.endMs, o.b, doMs);
      if (b <= a) continue;
      if (o.kraj === "PL") { dodaj("PL", "wylaczone", s.type, (b - a) / 60000); continue; }
      let reszta = (b - a) / 60000;
      for (const k of kursy) {
        const x = Math.max(a, k.odMs), y = Math.min(b, k.doMs);
        if (y <= x) continue;
        const min = (y - x) / 60000;
        reszta -= min;
        dodaj(o.kraj, k.rodzaj === "nieznany" ? "nieprzypisane" : k.krajeDelegowania.includes(o.kraj) ? "delegowanie" : "wylaczone", s.type, min);
      }
      if (reszta > 0.01) dodaj(o.kraj, "nieprzypisane", s.type, reszta);
    }
  }
  return kraje;
}

/** Dni pobytu za granicą: liczba dni kalendarzowych i suma po ułamkach (do 8 h — 1/3, 8–12 h — 1/2, ponad 12 h — 1). */
export function dniZaGranica(okresy = []) {
  const godziny = {};
  for (const o of okresy) {
    if (o.kraj === "PL") continue;
    let a = o.a;
    while (a < o.b) {
      const d = new Date(a), polnoc = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime(), b = Math.min(o.b, polnoc);
      const klucz = `${d.getFullYear()}-${dwa(d.getMonth() + 1)}-${dwa(d.getDate())}`;
      godziny[klucz] = (godziny[klucz] || 0) + (b - a) / 3600000;
      a = b;
    }
  }
  const przeliczone = Object.values(godziny).reduce((s, h) => s + (h > 12 ? 1 : h > 8 ? 0.5 : 1 / 3), 0);
  return { dni: Object.keys(godziny).length, przeliczone: Math.round(przeliczone * 100) / 100 };
}

const praca = (x) => x.drive + x.work;
/**
 * Wiersze tabeli krajów z wyrównaniem. Do stawki kraju liczymy jazdę i inną pracę w delegowaniu
 * (dyspozycyjność pokazujemy osobno — to, czy jest płatna, zależy od kraju). `kursEur` = zł za 1 €.
 */
/** Stawka kraju obowiązująca w miesiącu „RRRR-MM” (bez miesiąca — stawka domyślna). */
export function stawkaKraju(kraj, miesiac, stawki = STAWKI_KRAJOW) {
  const st = stawki[kraj];
  if (!st) return null;
  const okres = miesiac && st.okresy ? [...st.okresy].reverse().find(o => o.od <= miesiac) : null;
  return okres ? { ...st, eur: okres.eur, od: okres.od } : st;
}

export function wierszeKrajow(kraje, { stawkaPln = STAWKA_MINIMALNA_PL, kursEur, stawki = STAWKI_KRAJOW, miesiac = "" } = {}) {
  const bazaEur = kursEur > 0 ? stawkaPln / kursEur : null;
  return Object.entries(kraje).map(([kraj, k]) => {
    const st = stawkaKraju(kraj, miesiac, stawki);
    const roznica = st && bazaEur != null ? Math.max(0, st.eur - bazaEur) : null;
    const delegMin = praca(k.delegowanie);
    return {
      kraj, delegMin, delegDysp: k.delegowanie.avail, wylaczoneMin: praca(k.wylaczone), nieprzypisaneMin: praca(k.nieprzypisane),
      razemMin: delegMin + praca(k.wylaczone) + praca(k.nieprzypisane),
      stawka: st, roznicaEur: roznica,
      wyrownanieEur: roznica != null ? Math.round((delegMin / 60) * roznica * 100) / 100 : null,
      // górna granica: gdyby delegowaniem były także godziny nieprzypisane
      wyrownanieMaxEur: roznica != null ? Math.round(((delegMin + praca(k.nieprzypisane)) / 60) * roznica * 100) / 100 : null,
    };
  }).sort((a, b) => (a.kraj === "PL") - (b.kraj === "PL") || b.razemMin - a.razemMin);
}

/** Kierowcy auta w miesiącu z historii przypisań (`driverHistory`: { email, name, from, to }). */
export function kierowcyAuta(v, odMs, doMs) {
  const dzien = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${dwa(d.getMonth() + 1)}-${dwa(d.getDate())}`; };
  const od = dzien(odMs), ost = dzien(doMs - 1);
  return (v?.driverHistory || []).filter(h => (h.from || "0000") <= ost && (!h.to || h.to >= od)).map(h => ({
    email: (h.email || "").toLowerCase(), name: h.name || "",
    odMs: Math.max(odMs, h.from ? new Date(`${h.from}T00:00:00`).getTime() : odMs),
    doMs: Math.min(doMs, h.to ? new Date(`${h.to}T00:00:00`).getTime() + 86400000 : doMs),
  }));
}
