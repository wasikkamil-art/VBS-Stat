// Parsery raportów kart paliwowych (Eurowag / E100 / Andamur / Tankpool) — CZYSTA LOGIKA.
//
// Wydzielone z PaliwoTab.jsx świadomie: zero importów Firebase/React, więc da się to
// odpalić w node i przetestować na prawdziwych plikach (patrz diagnose_paliwo_parsers.mjs).
// To najbardziej wrażliwa część modułu paliwa — błąd w parserze = błędne litry i spalanie.
//
// Wejście każdego parsera: arkusz jako tablica tablic (AoA) — tak jak zwraca
// XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" }).
// Wyjście: surowe transakcje; FX/dopasowanie do floty robi już komponent.

export const CARDS = {
  eurowag: { name: "Eurowag", color: "#2563eb" },
  e100:    { name: "E100",    color: "#16a34a" },
  andamur: { name: "Andamur", color: "#ea580c" },
  tankpool: { name: "Tankpool", color: "#7c3aed" },
};

// VAT per kraj — brutto→netto tam, gdzie raport nie podaje netto (E100, Andamur).
// Zgodne z ZASADY-VBS-STAT.md.
export const VAT = {
  PL: 0.23, DE: 0.19, FR: 0.20, ES: 0.21, CZ: 0.21, BE: 0.21, LU: 0.17, AT: 0.20,
  IT: 0.22, HU: 0.27, RO: 0.19, BG: 0.20, PT: 0.23, NL: 0.21, SK: 0.20, SI: 0.22,
  CH: 0.081, DK: 0.25, SE: 0.25, LT: 0.21, LV: 0.21, EE: 0.22, HR: 0.25,
};

// ── Obniżony VAT na olej napędowy w Polsce (8% zamiast 23%) ────────────────
// Stawka zmieniała się w ciągu 2026 r. kilka razy. Okresy poniżej NIE pochodzą z ustawy,
// tylko z danych: Eurowag jako jedyna karta podaje prawdziwe netto, a iloraz brutto/netto
// dla ON w PL wynosił 1,08 w tych dniach i 1,23 poza nimi (paragony Orlen i Greko z X.2026
// też pokazują 8%). AdBlue cały czas 23%.
//
// Do 13.11.2026 E100 liczone było zawsze przez 1,23 → netto ON w PL zaniżone o ~12%
// w okresach obniżonej stawki (X.2026: ok. 60 € na flotę).
//
// ⚠️ Granice są znane z dokładnością do dni, w których ktoś tankował Eurowagiem w PL:
//    30.06 → 8%, 06.07 → 23% · 14.08 → 23%, 26.08 → 8% · 28.08 → 8%, 02.09 → 23% ·
//    02.10 → 23%, 04.10 → 8%. Dni pomiędzy (np. 3.10) liczymy stawką podstawową.
// ⚠️ Ostatni okres jest OTWARTY (ostatnia obserwacja 31.10.2026). Przy każdym imporcie
//    sprawdź brutto/netto Eurowagu w PL i w razie zmiany dopisz datę końca.
export const VAT_PL_ON_8 = [
  ["2026-05-01", "2026-06-30"],
  ["2026-08-26", "2026-08-28"],
  ["2026-10-04", null],
];

/** Stawka VAT do przeliczenia brutto→netto dla danej transakcji. */
export function vatOf(country, product, ts) {
  if (country === "PL" && product === "on") {
    const d = String(ts || "").slice(0, 10);
    if (VAT_PL_ON_8.some(([od, dok]) => d >= od && (!dok || d <= dok))) return 0.08;
  }
  return VAT[country] ?? 0.21;
}

export const FLAG = {
  PL: "🇵🇱", DE: "🇩🇪", FR: "🇫🇷", ES: "🇪🇸", CZ: "🇨🇿", BE: "🇧🇪", LU: "🇱🇺", AT: "🇦🇹",
  IT: "🇮🇹", HU: "🇭🇺", RO: "🇷🇴", BG: "🇧🇬", PT: "🇵🇹", NL: "🇳🇱", SK: "🇸🇰", SI: "🇸🇮",
  CH: "🇨🇭", DK: "🇩🇰", SE: "🇸🇪", LT: "🇱🇹", LV: "🇱🇻", EE: "🇪🇪", HR: "🇭🇷",
};

// Rejestracje poza flotą (prywatne / na okaziciela / benzynowe / przyczepa).
// WE2CG94 = Renault Trafic, bus osobowy — dopisany 2026-10-14, wypłynął w raporcie e-TOLL
// za wrzesień (31 przejazdów, 102,53 PLN). Do floty się nie liczy.
export const SKIP_PLATE = /^(OKAZICIEL|TRUCK|UNIVERSAL|TK760AP|WE2CG94)/i;

export const norm = s => String(s || "").replace(/\s+/g, "").toUpperCase();

// ── Produkt z opisu artykułu/usługi. Benzyna i opłaty odrzucane. ──
export function productOf(text) {
  const t = String(text || "").toLowerCase();
  if (t.includes("adblue") || t.includes("adblu")) return "adblue";
  if (t.includes("benzyn") || t.includes("ba 95") || t.includes("95 e10")) return "benzyna";
  if (t.includes("diesel") || t.includes("napedow") || t.includes("napędow") || t.trim() === "on") return "on";
  return "inne";
}

const cell = (row, i) => (row && i >= 0 && row[i] !== undefined ? row[i] : "");

export const numOf = v => {
  if (typeof v === "number") return v;
  let s = String(v ?? "").replace(/\s/g, "");
  // Gdy w liczbie są oba znaki („1.234,56" albo „1,234.56"), ten ostatni jest
  // separatorem dziesiętnym, a wcześniejsze grupują tysiące.
  const ostKropka = s.lastIndexOf("."), ostPrzecinek = s.lastIndexOf(",");
  if (ostKropka >= 0 && ostPrzecinek >= 0) {
    const dziesietny = ostKropka > ostPrzecinek ? "." : ",";
    const grupujacy = dziesietny === "." ? "," : ".";
    s = s.split(grupujacy).join("").replace(dziesietny, ".");
  } else s = s.replace(",", ".");
  const n = parseFloat(s);
  return isFinite(n) ? n : null;
};

// Faktury tankpoola bywają w Windows-1252 („Mücke”), reszta kart w UTF-8.
export function tekstCsv(bufor) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bufor); }
  catch { return new TextDecoder("windows-1252").decode(bufor); }
}

// ── CSV → tablica tablic ───────────────────────────────────────────────────
// Świadomie NIE przez XLSX: jego zgadywanie formatu potrafi zjeść przecinek
// dziesiętny i zrobić z „376,66" liczbę 37666 (sprawdzone na raporcie E100 w node).
// Separator rozpoznajemy z nagłówka — E100 daje średniki, Eurowag przecinki.
export function csvToAoa(text) {
  const czysty = String(text || "").replace(/^\ufeff/, "").trim();
  const naglowek = czysty.split(/\r?\n/, 1)[0] || "";
  const poza = (linia, znak) => {
    let n = 0, wCudzyslowie = false;
    for (const z of linia) {
      if (z === '"') wCudzyslowie = !wCudzyslowie;
      else if (z === znak && !wCudzyslowie) n++;
    }
    return n;
  };
  const sep = poza(naglowek, ";") >= poza(naglowek, ",") ? ";" : ",";
  return czysty.split(/\r?\n/).map(linia => {
    const pola = []; let biezace = "", wCudzyslowie = false;
    for (let i = 0; i < linia.length; i++) {
      const z = linia[i];
      if (z === '"') { if (wCudzyslowie && linia[i + 1] === '"') { biezace += '"'; i++; } else wCudzyslowie = !wCudzyslowie; }
      else if (z === sep && !wCudzyslowie) { pola.push(biezace); biezace = ""; }
      else biezace += z;
    }
    pola.push(biezace);
    return pola;
  });
}

// Data z komórki: XLSX z cellDates daje Date, CSV/JSON może dać "31.03.2026 21:49:42"
// albo "2026-06-30 22:15:11". Zwraca ISO "YYYY-MM-DDTHH:mm" (czas lokalny) albo null.
export function tsOf(v) {
  let d = null;
  if (v instanceof Date && !isNaN(v)) d = v;
  else {
    const s = String(v ?? "").trim();
    let m = s.match(/^(\d{2})\.(\d{2})\.(\d{4})[ T]?(\d{2})?:?(\d{2})?/);
    if (m) d = new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0));
    else {
      m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T]?(\d{2})?:?(\d{2})?/);
      if (m) d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
    }
  }
  if (!d || isNaN(d)) return null;
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Indeks kolumny po fragmencie nagłówka
const colIdx = (hdr, ...frags) => hdr.findIndex(h => {
  const s = String(h || "").toLowerCase();
  return frags.some(f => s.includes(f));
});

export function parseEurowag(aoa) {
  const hi = aoa.findIndex(r => r.some(c => String(c).toLowerCase().includes("tablica rejestracyjna")));
  if (hi < 0) return [];
  const h = aoa[hi];
  const I = {
    usluga: colIdx(h, "usługa", "usluga"), ts: colIdx(h, "data i godzina"),
    plate: colIdx(h, "tablica"), art: colIdx(h, "artykuł", "artykul"),
    net: colIdx(h, "kwota netto"), gross: colIdx(h, "kwota brutto"),
    cur: colIdx(h, "waluta"), qty: colIdx(h, "ilość", "ilosc"),
    country: colIdx(h, "kraj"), loc: colIdx(h, "lokalizacja"),
  };
  const out = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i]; if (!r || !r.length) continue;
    if (String(cell(r, I.usluga)).toUpperCase() !== "FUEL") continue;    // OTHER = opłata za kartę
    const product = productOf(cell(r, I.art));
    if (product !== "on" && product !== "adblue") continue;
    const liters = numOf(cell(r, I.qty)), net = numOf(cell(r, I.net));
    const ts = tsOf(cell(r, I.ts));
    if (!liters || net == null || !ts) continue;
    out.push({
      card: "eurowag", plateRaw: cell(r, I.plate), ts, product, liters, storno: net < 0 || liters < 0,
      country: String(cell(r, I.country) || "").toUpperCase().slice(0, 2),
      station: String(cell(r, I.loc) || "").trim(), address: "",
      currency: String(cell(r, I.cur) || "EUR").toUpperCase(),
      netLocal: net, grossLocal: numOf(cell(r, I.gross)) ?? net,
    });
  }
  return out;
}

export function parseE100(aoa) {
  const hi = aoa.findIndex(r => r.some(c => String(c).toLowerCase().includes("numer samochodu")));
  if (hi < 0) return [];
  const h = aoa[hi];
  const I = {
    date: colIdx(h, "data"), time: colIdx(h, "czas"), plate: colIdx(h, "numer samochodu"),
    country: colIdx(h, "kraj"), addr: colIdx(h, "adres"), brand: colIdx(h, "brand"),
    station: colIdx(h, "stacja"), qty: colIdx(h, "ilość", "ilosc"),
    amount: colIdx(h, "kwota"), cur: colIdx(h, "waluta"), service: colIdx(h, "usługa", "usluga"),
  };
  const out = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i]; if (!r || !r.length) continue;
    const product = productOf(cell(r, I.service));
    if (product !== "on" && product !== "adblue") continue;
    const liters = numOf(cell(r, I.qty)), gross = numOf(cell(r, I.amount));
    const ts = tsOf(`${cell(r, I.date)} ${cell(r, I.time)}`);
    const country = String(cell(r, I.country) || "").toUpperCase().slice(0, 2);
    if (!liters || gross == null || !ts) continue;
    out.push({
      card: "e100", plateRaw: cell(r, I.plate), ts, product, liters, country,
      storno: gross < 0 || liters < 0,
      station: [cell(r, I.brand), cell(r, I.station)].filter(Boolean).join(" ").trim(),
      address: String(cell(r, I.addr) || "").trim(),
      currency: String(cell(r, I.cur) || "EUR").toUpperCase(),
      grossLocal: gross, netLocal: gross / (1 + vatOf(country, product, ts)),
    });
  }
  return out;
}

// Andamur: brak kraju w raporcie → bierzemy ze słownika stacji (zasilanego geokodem),
// domyślnie ES. Kolumna „Godzina" to czas EKSPORTU pliku, NIE transakcji — świadomie jej
// NIE używamy: przy ponownym eksporcie zmieniłaby się i rozsypała klucz dedup.
export function parseAndamur(aoa, stationCountry = {}) {
  const hi = aoa.findIndex(r => r.some(c => String(c).toLowerCase().trim() === "stacja"));
  if (hi < 0) return [];
  const h = aoa[hi];
  const I = {
    station: colIdx(h, "stacja"), plate: colIdx(h, "rejestracyjny"), date: colIdx(h, "data"),
    fuel: colIdx(h, "paliwo"), qty: colIdx(h, "litry"), amount: colIdx(h, "kwota"),
  };
  const out = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i]; if (!r || !r.length) continue;
    const product = productOf(cell(r, I.fuel));
    if (product !== "on" && product !== "adblue") continue;
    const liters = numOf(cell(r, I.qty)), gross = numOf(cell(r, I.amount));
    const ts = tsOf(cell(r, I.date));
    if (!liters || gross == null || !ts) continue;
    const station = String(cell(r, I.station) || "").trim();
    // Kraj z cache stacji (zasilanego reverse-geokodem przy imporcie), bez sztywnego "ES".
    // Gdy nieznany → null; właściwy kraj+VAT ustawia confirmImport po geokodzie (patrz PaliwoTab).
    const country = stationCountry[station.toLowerCase()] || null;
    out.push({
      card: "andamur", plateRaw: cell(r, I.plate), ts, product, liters,
      storno: gross < 0 || liters < 0,
      country, station, address: "", currency: "EUR",
      grossLocal: gross, netLocal: gross / (1 + (VAT[country] ?? 0.21)),
    });
  }
  return out;
}

// ── Tankpool (raport „transaktionen-view-*.csv", nagłówki po niemiecku) ──────
// Dodane 2026-10-14 — czwarta karta w flocie.
//
// ⚠️ Ostatni wiersz pliku to PODSUMOWANIE („Vorgänge;3;…;186,82 l;…;347,54 €").
// Odcina go warunek na produkt (w wierszu sumy kolumna Produkt jest pusta) — bez tego
// miesiąc policzyłby się podwójnie, dokładnie jak subtotale w raporcie NegoMetalu.
//
// 🔑 „Vorläufiger Gesamtpreis" to kwota NETTO. Ustalone porównaniem z Eurowagiem za ten
// sam miesiąc i kraj: tankpool 1,860 €/L wobec Eurowag DE 2,003 €/L netto. Gdyby to było
// brutto, po podzieleniu przez 1,19 wyszłoby 1,563 €/L — o 22% poniżej rynku niemieckiego,
// co jest niemożliwe. Dlatego netLocal bierzemy wprost, a brutto doliczamy VAT-em kraju.
export function parseTankpool(aoa) {
  const hi = aoa.findIndex(r => r.some(c => String(c).toLowerCase().includes("kennzeichen")));
  if (hi < 0) return parseTankpoolSurowy(aoa);
  const h = aoa[hi];
  const I = {
    plate: colIdx(h, "kennzeichen"), country: colIdx(h, "land"),
    qty: colIdx(h, "tankmenge"), product: colIdx(h, "produkt"),
    ts: colIdx(h, "datum"), amount: colIdx(h, "gesamtpreis"),
    station: colIdx(h, "tankstelle"),
  };
  const out = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i]; if (!r || !r.length) continue;
    const product = productOf(cell(r, I.product));
    if (product !== "on" && product !== "adblue") continue;   // odcina też wiersz podsumowania
    const liters = numOf(cell(r, I.qty));          // „64,00 l" → 64
    const net = numOf(cell(r, I.amount));          // „127,64 €" → 127.64
    const ts = tsOf(cell(r, I.ts));                // „21.09.2026 22:18:00"
    if (!liters || net == null || !ts) continue;
    const country = String(cell(r, I.country) || "DE").toUpperCase().slice(0, 2);
    out.push({
      card: "tankpool", plateRaw: cell(r, I.plate), ts, product, liters, country,
      storno: net < 0 || liters < 0,
      station: String(cell(r, I.station) || "").trim(), address: "",
      currency: "EUR",
      netLocal: net, grossLocal: net * (1 + (VAT[country] ?? 0.19)),
    });
  }
  return out;
}

// Drugi układ eksportu tankpoola (od X.2026): plik `transaktionen-*.csv` bez „-view",
// nagłówki angielskie (CardLicenseTag, Quantity, PreliminaryTotalPrice…), bez wiersza sumy.
// Pierwszy parser go nie rozpoznawał i import pomijał kartę po cichu.
//
// Kwota: `PriceTotalNet`, gdy tankowanie jest już zafakturowane; inaczej
// `PreliminaryTotalPrice` — to samo pole co „Vorläufiger Gesamtpreis" w układzie
// niemieckim, czyli NETTO (X.2026: 1,84–1,92 €/L w DE, poniżej cen z VAT).
// Wiersze z `Deleted = true` są wycofane przez dostawcę — pomijamy.
function parseTankpoolSurowy(aoa) {
  const hi = aoa.findIndex(r => r.some(c => String(c).toLowerCase() === "cardlicensetag"));
  if (hi < 0) return [];
  const h = aoa[hi].map(c => String(c || "").toLowerCase());
  const col = nazwa => h.indexOf(nazwa);
  const I = {
    plate: col("cardlicensetag"), country: col("countryisocode"), qty: col("quantity"),
    product: col("productname"), ts: col("datetime"), station: col("placeofdeliveryname"),
    net: col("pricetotalnet"), prelim: col("preliminarytotalprice"), deleted: col("deleted"),
  };
  const out = [];
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i]; if (!r || !r.length) continue;
    if (String(cell(r, I.deleted)).toLowerCase() === "true") continue;
    const product = productOf(cell(r, I.product));
    if (product !== "on" && product !== "adblue") continue;
    const liters = numOf(cell(r, I.qty));
    const zafakturowane = String(cell(r, I.net)).trim() !== "" ? numOf(cell(r, I.net)) : null;
    const net = zafakturowane ?? numOf(cell(r, I.prelim));
    const ts = tsOf(cell(r, I.ts));                // „2026-10-22 19:19:00"
    if (!liters || net == null || !ts) continue;
    const country = String(cell(r, I.country) || "DE").toUpperCase().slice(0, 2);
    out.push({
      card: "tankpool", plateRaw: cell(r, I.plate), ts, product, liters, country,
      storno: net < 0 || liters < 0,
      station: String(cell(r, I.station) || "").trim(), address: "",
      currency: "EUR",
      netLocal: net, grossLocal: net * (1 + (VAT[country] ?? 0.19)),
    });
  }
  return out;
}

export function detectAndParse(aoa, stationCountry = {}) {
  const flat = aoa.slice(0, 12).flat().map(c => String(c).toLowerCase()).join(" | ");
  if (flat.includes("tablica rejestracyjna")) return { kind: "eurowag", rows: parseEurowag(aoa) };
  if (flat.includes("numer samochodu")) return { kind: "e100", rows: parseE100(aoa) };
  if (flat.includes("moje zużycie") || (flat.includes("stacja") && flat.includes("litry")))
    return { kind: "andamur", rows: parseAndamur(aoa, stationCountry) };
  if (flat.includes("kennzeichen") && flat.includes("tankmenge"))
    return { kind: "tankpool", rows: parseTankpool(aoa) };
  // Także pozycje z faktury tankpoola (np. 26084461.csv) — kwota w `PriceTotalNet`.
  if (flat.includes("cardlicensetag") && (flat.includes("preliminarytotalprice") || flat.includes("pricetotalnet")))
    return { kind: "tankpool", rows: parseTankpool(aoa) };
  return { kind: null, rows: [] };
}

// ══════════════════════════════════════════════════════════════════
// STORNO (korekta) — wiersz z kwotą ujemną
// ══════════════════════════════════════════════════════════════════
// Karta potrafi zaksięgować transakcję i ją wycofać; E100 dodatkowo dubluje wpis
// w portalu, a storno kasuje wtedy kopię, nie oryginał (w raporcie widać wówczas
// dwa wiersze dodatnie i jeden ujemny z TYM SAMYM znacznikiem czasu).
//
// Do 17.09.2026 parsery brały `Math.abs`, więc storno wchodziło jako kolejne
// tankowanie: korekta nie odejmowała nic, a klucz dedup (liczony z tych samych
// wartości bezwzględnych) zlepiał ją z oryginałem. Wycofane tankowanie zostawało
// w kosztach, a przy innym znaczniku czasu kwota policzyłaby się dwa razy.
//
// Reguła: jedno storno kasuje JEDEN pasujący wiersz dodatni z tego samego importu
// (karta, rejestracja, czas, produkt, litry, kwota). Storno bez pary zostaje jako
// wiersz ujemny — odejmie transakcję wciągniętą wcześniejszym importem.
export function nettujStorno(rows) {
  const klucz = t => [t.card, norm(t.plateRaw), t.ts, t.product,
    Math.round(Math.abs(t.liters) * 100), Math.round(Math.abs(t.grossLocal) * 100)].join("|");
  const dodatnie = new Map();
  rows.forEach((t, i) => {
    if (t.storno) return;
    const k = klucz(t);
    if (!dodatnie.has(k)) dodatnie.set(k, []);
    dodatnie.get(k).push(i);
  });
  const usuniete = new Set();
  const osierocone = [];
  let sparowane = 0;
  rows.forEach((t, i) => {
    if (!t.storno) return;
    const lista = dodatnie.get(klucz(t));
    if (lista && lista.length) { usuniete.add(lista.shift()); usuniete.add(i); sparowane++; }
    else osierocone.push(t);
  });
  return { rows: rows.filter((_, i) => !usuniete.has(i)), sparowane, osierocone };
}

// ── Dopasowanie do floty — wspólne dla importu w przeglądarce i z maila (Cloud Function) ──
export function dopasujDoFloty(rows, vehicles) {
  const aktywne = (vehicles || []).filter(v => v && !v.archived && norm(v.plate));
  const mapped = [], skipped = [];
  for (const t of rows) {
    const pr = norm(t.plateRaw);
    if (!pr || SKIP_PLATE.test(pr)) { skipped.push(pr || "(brak)"); continue; }
    const v = aktywne.find(x => norm(x.plate) === pr || pr.includes(norm(x.plate)) || norm(x.plate).includes(pr));
    if (!v) { skipped.push(pr); continue; }
    mapped.push({ ...t, vehicleId: v.id, plate: v.plate });
  }
  return { mapped, skipped };
}

// ── Netto w EUR + zaokrąglenia + id. Kolejność ma znaczenie: zaokrąglenia PRZED `txId`,
// inaczej ta sama transakcja z maila i z pliku dostałaby dwa różne klucze.
// `kursWaluty` i `kursEur` = kursy NBP z dnia transakcji; brak kursu → netEUR null.
export function przeliczTransakcje(t, kursWaluty, kursEur) {
  const gr = n => Math.round(n * 100) / 100;
  const netEUR = t.currency === "EUR" ? gr(t.netLocal)
    : kursWaluty && kursEur ? gr(t.netLocal * kursWaluty / kursEur) : null;
  const o = { ...t, netEUR, netLocal: gr(t.netLocal), grossLocal: gr(t.grossLocal), liters: gr(t.liters) };
  o.pricePerLNet = o.netEUR && o.liters ? Math.round(o.netEUR / o.liters * 1000) / 1000 : null;
  o.month = o.ts.slice(0, 7);
  o.id = txId(o);
  return o;
}

// ── Klucz dedup: ta sama transakcja z tego samego raportu = ten sam dokument ──
export function txId(t) {
  return `${t.card}_${norm(t.plate || t.plateRaw)}_${t.ts}_${t.liters}_${Math.round(t.grossLocal * 100)}`
    .replace(/[/.#$[\]]/g, "-");
}

// ══════════════════════════════════════════════════════════════════
// GEOKOD — kandydaci zapytań do Nominatim (od najbardziej precyzyjnego)
// ══════════════════════════════════════════════════════════════════
const BRANDS = ["eurowag", "tp24", "andamur", "orlen", "shell", "avia", "repsol", "mol", "omv",
  "total", "esso", "agip", "eni", "bp", "q8", "circle k", "lukoil", "galp", "prio", "moya", "gexa"];

export function stationQueries(t) {
  const out = [];
  if (t.address) {
    const a = t.address.replace(/\s+/g, " ").trim().replace(/,+$/, "");
    out.push(a, a.split(",")[0]);
  }
  let s = t.station || "";
  if (s.includes(" - ")) s = s.split(" - ").slice(1).join(" - ");       // "Eurowag - Gorzyczki"
  s = s.replace(new RegExp(`\\b(${BRANDS.join("|")})\\b`, "gi"), " ")
       .replace(/\b[A-Z]{2}\d{2,6}\b/g, " ")                           // kody stacji E100
       .replace(/\b(I{1,3}|IV)\b\s*$/i, " ")                           // "Zaragoza II"
       .replace(/[,\s]+/g, " ").trim().replace(/^[-–]|[-–]$/g, "").trim();
  if (s) out.push(s, s.split("/")[0].trim(), s.split("–")[0].trim());
  return [...new Set(out)].filter(q => q && q.length > 2);
}

export const stationKey = t => `${t.country || "XX"}__${(t.station || t.address || "").toLowerCase()}`
  .replace(/[/.#$[\]]/g, "-").slice(0, 400);
