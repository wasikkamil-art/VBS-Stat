// monitoringDokumentow — jedna lista „Terminy i braki” dla aut, kierowców i dokumentów firmy
// (czysta logika, bez Reacta i Firebase). Ekran: Moja firma → „Terminy i braki” (user, 18.12.2026).
//
// Pozycja: { grupa: "auta" | "kierowcy" | "firma", kto, ktoId, nazwa, data, dni, stan, uwaga? }
//   stan: "po" (po terminie) | "blisko" (do 30 dni) | "dalej" (31–60 dni) | "ok" (ponad 60) | "brak".
// „Brak” = rzecz obowiązkowa bez wpisanej daty albo bez dokumentu. Co jest obowiązkowe przy aucie,
// mówi `REGULY_AUT` — lista jest pokazana na ekranie, żeby było jasne, skąd bierze się brak.
// U kierowców obowiązuje lista uzgodniona 30.11.2026 (`terminyKierowcy`), przy dokumentach firmy
// brakiem jest dokument bez daty, który nie został oznaczony jako bezterminowy.
import { terminyWszystkich, nazwaKierowcy, poprawnaData } from "./kierowcy.js";
import { umowyZDokumentow } from "./umowyKierowcy.js";

const DZIEN = 86400000;
export const OKNO_DNI = 60;
const dniDo = (data, dzis) => Math.round((Date.parse(`${data}T00:00:00`) - dzis) / DZIEN);
const iso = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const stanZDni = (dni) => (dni < 0 ? "po" : dni <= 30 ? "blisko" : dni <= OKNO_DNI ? "dalej" : "ok");

// Rodzaje dokumentów auta, których termin siedzi w polu karty (nie dublujemy ich z dokumentu).
const Z_POLEM_KARTY = ["polisa", "gap", "udt", "dowod", "badanie", "gasnica"];
const maWinde = (v) => (v.equipment || []).includes("winda");

/** Co uznajemy za obowiązkowe przy aktywnym aucie — tekst do pokazania na ekranie. */
export const REGULY_AUT = [
  "Każde auto: przegląd techniczny, OC, dwie gaśnice, kalibracja tachografu, skan dowodu rejestracyjnego.",
  "Auto z przyczepą: dodatkowo OC przyczepy.",
  "Auto z windą w wyposażeniu: dodatkowo UDT windy.",
  "AC, GAP i koniec leasingu pokazujemy, gdy mają datę — ich brak nie jest brakiem.",
];

/** Terminy i braki aktywnych aut. `nazwaRodzaju(kind)` — etykieta rodzaju dokumentu z panelu Pojazdy. */
export function pozycjeAut(vehicles = [], docs = [], dzis, nazwaRodzaju = () => "") {
  const lista = [];
  for (const v of vehicles) {
    if (!v || v.archived) continue;
    const moje = docs.filter(d => d.vehicleId === v.id);
    const kto = v.plate || "auto";
    const dodaj = (nazwa, data, wymagane, brakOpis = "brak daty") => {
      if (poprawnaData(data)) { const dni = dniDo(data, dzis); lista.push({ grupa: "auta", kto, ktoId: v.id, nazwa, data, dni, stan: stanZDni(dni) }); }
      else if (wymagane) lista.push({ grupa: "auta", kto, ktoId: v.id, nazwa, data: "", dni: null, stan: "brak", uwaga: brakOpis });
    };
    dodaj("Przegląd techniczny", v.inspectionExpiry, true);
    dodaj("OC", v.ocExpiry, true);
    if (v.plate2) dodaj(`OC przyczepy ${v.plate2}`, v.ocExpiry2, true);
    dodaj("AC", v.acExpiry, false);
    dodaj("GAP", v.gapExpiry, false);
    dodaj("UDT windy", v.udtExpiry, maWinde(v));
    dodaj("Gaśnica 1", v.gasnicaExpiry, true);
    dodaj("Gaśnica 2", v.gasnica2Expiry, true);
    dodaj("Koniec leasingu", v.leasing?.koniec, false);
    // Tachograf: liczy się NAJPÓŹNIEJSZA kalibracja — nowsza zastępuje starszą.
    const tacho = moje.filter(d => d.kind === "tachograf" && poprawnaData(d.expiryDate)).map(d => d.expiryDate).sort().pop();
    dodaj("Kalibracja tachografu", tacho, true, moje.some(d => d.kind === "tachograf") ? "dokument bez daty" : "brak dokumentu");
    if (!moje.some(d => d.kind === "dowod")) lista.push({ grupa: "auta", kto, ktoId: v.id, nazwa: "Dowód rejestracyjny", data: "", dni: null, stan: "brak", uwaga: "brak skanu" });
    for (const d of moje) {
      if (!poprawnaData(d.expiryDate) || d.kind === "tachograf" || Z_POLEM_KARTY.includes(d.kind)) continue;
      dodaj(nazwaRodzaju(d.kind) || d.label || "Dokument", d.expiryDate, false);
    }
  }
  return lista;
}

/**
 * Terminy i braki kierowców (bez tych, którzy zakończyli współpracę).
 * `docs` = `kierowcyDocs` albo null — skany i umowy widzi tylko admin; bez nich nie ma wierszy o umowie.
 * Koniec umowy liczony jak w mailu „Terminy”: ostatni dzień, w którym kierowca ma jakąkolwiek umowę;
 * umowa na czas nieokreślony = nie ma czego pilnować.
 */
export function pozycjeKierowcow(kierowcy = [], docs = null, dzis) {
  const lista = terminyWszystkich(kierowcy, dzis)
    .filter(t => t.stan !== "bezterminowo")
    .map(t => ({ grupa: "kierowcy", kto: t.kierowca, ktoId: t.kierowcaId, nazwa: t.nazwa, data: t.data, dni: t.dni,
      stan: t.stan === "brak" ? "brak" : stanZDni(t.dni), ...(t.stan === "brak" ? { uwaga: "brak daty" } : {}) }));
  if (!docs) return lista;
  const dzisIso = iso(dzis);
  for (const k of kierowcy) {
    if (!k || k.status === "zakonczony") continue;
    const kto = nazwaKierowcy(k);
    const umowy = umowyZDokumentow(docs.filter(d => d.kierowcaId === k.id)).filter(u => poprawnaData(u.od));
    const zywe = umowy.filter(u => !poprawnaData(u.do) || u.do >= dzisIso);
    if (zywe.some(u => !poprawnaData(u.do))) continue;
    if (zywe.length) {
      const koniec = zywe.map(u => u.do).sort().pop(); const dni = dniDo(koniec, dzis);
      lista.push({ grupa: "kierowcy", kto, ktoId: k.id, nazwa: "Koniec umowy", data: koniec, dni, stan: stanZDni(dni) });
    } else if (k.status === "pracuje") {
      const ostatnia = umowy.map(u => u.do).sort().pop();
      lista.push({ grupa: "kierowcy", kto, ktoId: k.id, nazwa: "Umowa", data: "", dni: null, stan: "brak",
        uwaga: ostatnia ? `ostatnia skończyła się ${ostatnia.split("-").reverse().join(".")}` : "brak umowy w panelu" });
    }
  }
  return lista;
}

/** Terminy i braki dokumentów firmy (`fleetv2_docs`). `nazwaRodzaju(typ)` — etykieta rodzaju. */
export function pozycjeFirmowe(docs = [], dzis, nazwaRodzaju = () => "") {
  const lista = [];
  for (const d of docs) {
    if (!d || d.bezterminowo) continue;
    const kto = String(d.label || "").trim() || nazwaRodzaju(d.kind || d.type) || "Dokument";
    const nazwa = String(d.kontrahent || d.insurer || "").trim() || nazwaRodzaju(d.kind || d.type) || "—";
    if (poprawnaData(d.expiryDate)) { const dni = dniDo(d.expiryDate, dzis); lista.push({ grupa: "firma", kto, ktoId: d.id, nazwa, data: d.expiryDate, dni, stan: stanZDni(dni) }); }
    else lista.push({ grupa: "firma", kto, ktoId: d.id, nazwa: "Data ważności", data: "", dni: null, stan: "brak", uwaga: "brak daty" });
  }
  return lista;
}

/** Terminy do pokazania: najpilniejsze na górze. `wszystkie` = także te ponad 60 dni. */
export function terminyDoPokazania(pozycje = [], wszystkie = false) {
  return pozycje.filter(p => p.stan !== "brak" && (wszystkie || p.stan !== "ok"))
    .sort((a, b) => a.dni - b.dni || a.kto.localeCompare(b.kto, "pl") || a.nazwa.localeCompare(b.nazwa, "pl"));
}

/** Braki pogrupowane po aucie / kierowcy / dokumencie, w kolejności wejścia. */
export function brakiWGrupach(pozycje = []) {
  const mapa = new Map();
  for (const p of pozycje) {
    if (p.stan !== "brak") continue;
    const klucz = `${p.grupa}|${p.ktoId || p.kto}`;
    if (!mapa.has(klucz)) mapa.set(klucz, { grupa: p.grupa, kto: p.kto, ktoId: p.ktoId, braki: [] });
    mapa.get(klucz).braki.push(p);
  }
  return [...mapa.values()];
}

export function licznikiMonitoringu(pozycje = []) {
  const ile = (s) => pozycje.filter(p => p.stan === s).length;
  return { po: ile("po"), blisko: ile("blisko"), dalej: ile("dalej"), brak: ile("brak") };
}
