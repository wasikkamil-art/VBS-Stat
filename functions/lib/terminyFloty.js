// Mail „Terminy aut" (od XII.2026 także terminy kierowców) — poniedziałki i czwartki 7:00, do wszystkich kont biura (user, 23.11.2026):
// w treści ma być jasno, co jest PO TERMINIE, a czemu termin SIĘ ZBLIŻA (przypominamy 30 dni przed).
// Czysta logika bez Firebase, żeby dało się ją sprawdzić skryptem.
//
// Lista terminów to KOPIA `terminyPojazdu` z `src/components/PojazdyPanel.jsx` (front jest ESM i nie
// trafia do paczki funkcji): pola karty auta + dokumenty z datą ważności; rat leasingu tu nie ma —
// to płatności, nie terminy do dopilnowania. Dodajesz nowy termin w panelu → dodaj go też tutaj.

const ILE_DNI_PRZED = 30;
const RODZAJE = { coc: "Świadectwo zgodności (COC)", oswiadczenie: "Oświadczenie do rejestracji", cemt: "Certyfikat CEMT / Euro", protokol: "Protokół przekazania", umowa: "Umowa leasingu", aneks: "Aneks do umowy", harmonogram: "Harmonogram rat", upowaznienie: "Upoważnienie leasingodawcy", winda: "Dokumenty windy", tachograf: "Kalibracja tachografu", gwarancja: "Gwarancja / serwis", faktura: "Faktura", inne: "" };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dzien = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split("-"); return `${d}.${m}.${y}`; };
const poprawnaData = (x) => /^\d{4}-\d{2}-\d{2}$/.test(String(x || "")) && !isNaN(Date.parse(`${x}T00:00:00Z`));
const dniDo = (data, dzis) => Math.round((Date.parse(`${data}T00:00:00Z`) - Date.parse(`${dzis}T00:00:00Z`)) / 86400000);

/** Terminy aktywnych aut, które są po terminie albo wypadają w ciągu 30 dni. Najpilniejsze na górze. */
function terminyDoMaila(pojazdy, docs, dzis) {
  const lista = [];
  for (const v of pojazdy || []) {
    if (!v || v.archived) continue;
    const dodaj = (nazwa, data) => { if (poprawnaData(data)) lista.push({ plate: v.plate || "", nazwa, data, dni: dniDo(data, dzis) }); };
    dodaj("Przegląd techniczny", v.inspectionExpiry);
    dodaj("OC", v.ocExpiry);
    if (v.plate2) dodaj(`OC przyczepy ${v.plate2}`, v.ocExpiry2);
    dodaj("AC", v.acExpiry);
    dodaj("GAP", v.gapExpiry);
    dodaj("UDT windy", v.udtExpiry);
    dodaj(v.gasnica2Expiry ? "Gaśnica 1" : "Gaśnica", v.gasnicaExpiry);
    dodaj("Gaśnica 2", v.gasnica2Expiry);
    dodaj("Koniec leasingu", v.leasing?.koniec);
    for (const d of docs || []) {
      if (d.vehicleId !== v.id || !d.expiryDate) continue;
      if (["polisa", "gap", "udt", "dowod", "badanie", "gasnica"].includes(d.kind)) continue; // mają swój termin w polach karty
      dodaj(RODZAJE[d.kind] || d.label || "Dokument", d.expiryDate);
    }
  }
  return lista.filter(t => t.dni <= ILE_DNI_PRZED).sort((a, b) => a.dni - b.dni || a.plate.localeCompare(b.plate));
}

const ile = (dni) => dni < 0 ? `${-dni} ${-dni === 1 ? "dzień" : "dni"} po terminie` : dni === 0 ? "termin DZIŚ" : dni === 1 ? "został 1 dzień" : `zostało ${dni} dni`;

// ── KIEROWCY (etap 4 panelu kierowców, XII.2026) ──────────────────────────────────────────────
// Lista dokumentów to KOPIA `DOKUMENTY_KIEROWCY` z `src/utils/kierowcy.js` (front jest ESM i nie trafia
// do paczki funkcji). Dodajesz pilnowany dokument w panelu → dodaj go też tutaj.
const DOKUMENTY_KIEROWCY = {
  prawoJazdy: "Prawo jazdy", kategoriaC: "Prawo jazdy — kategoria C/CE", kod95: "Karta kwalifikacji kierowcy (kod 95)", kartaKierowcy: "Karta kierowcy (tachograf)",
  badania: "Badania lekarskie", psychotesty: "Psychotesty", a1: "A1 — zaświadczenie ZUS (praca za granicą)", paszport: "Paszport",
  pobyt: "Dokument pobytowy (wiza / karta pobytu)", oswiadczenie: "Oświadczenie o powierzeniu pracy", swiadectwo: "Świadectwo kierowcy",
};
const nazwaKierowcy = (k) => `${k.imie || ""} ${k.nazwisko || ""}`.trim() || k.email || "kierowca";

/**
 * Terminy kierowców do maila: dokumenty z WPISANĄ datą, które są po terminie albo wypadają w ciągu
 * 30 dni, oraz koniec umowy. Decyzje usera (30.11.2026):
 *   • dokumenty bez daty i „bezterminowe” do maila NIE idą (widać je w panelu),
 *   • kierowcy ze statusem „zakończony” są pomijani,
 *   • koniec umowy idzie do całego biura — sama data i nazwisko, bez rodzaju, numeru i stawki.
 * Koniec umowy = ostatni dzień, w którym kierowca ma jeszcze jakąkolwiek umowę (z umów, które dziś
 * trwają albo dopiero się zaczną). Gdy któraś z nich jest na czas nieokreślony — nie ma czego pilnować.
 * Kierowca „pracuje”, którego wszystkie umowy już minęły, trafia do „po terminie”. Brak jakiejkolwiek
 * umowy w panelu nie idzie do maila (nie ma daty) — to widzi admin w panelu.
 */
function terminyKierowcowDoMaila(kierowcy, docs, dzis) {
  const lista = [];
  for (const k of kierowcy || []) {
    if (!k || k.status === "zakonczony") continue;
    const kto = nazwaKierowcy(k);
    for (const [pole, nazwa] of Object.entries(DOKUMENTY_KIEROWCY)) {
      const data = k.terminy?.[pole];
      if (poprawnaData(data)) lista.push({ kto, nazwa, data, dni: dniDo(data, dzis) });
    }
    const umowy = (docs || []).filter(d => d && d.kierowcaId === k.id && d.kind === "umowa" && poprawnaData(d.od));
    if (!umowy.length) continue;
    const zywe = umowy.filter(u => !poprawnaData(u.do) || u.do >= dzis);
    if (zywe.some(u => !poprawnaData(u.do))) continue;                      // jest umowa na czas nieokreślony
    const konce = (zywe.length ? zywe : k.status === "pracuje" ? umowy : []).map(u => u.do).filter(poprawnaData).sort();
    if (konce.length) { const koniec = konce[konce.length - 1]; lista.push({ kto, nazwa: "Koniec umowy", data: koniec, dni: dniDo(koniec, dzis) }); }
  }
  return lista.filter(t => t.dni <= ILE_DNI_PRZED).sort((a, b) => a.dni - b.dni || a.kto.localeCompare(b.kto, "pl"));
}

// ── DOKUMENTY FIRMOWE (XII.2026) — tablica `fleetv2_docs` w `fleet/data`; panel „Dok. firmowe”. ──
// Do maila idą dokumenty z wpisaną datą „ważny do”, które są po terminie albo wypadają w ciągu 30 dni.
// Bezterminowe i bez daty — nie. W mailu: nazwa dokumentu i kontrahent, bez numerów i treści.
function terminyFirmoweDoMaila(docs, dzis) {
  const lista = [];
  for (const d of docs || []) {
    if (!d || d.bezterminowo || !poprawnaData(d.expiryDate)) continue;
    const kontrahent = String(d.kontrahent || d.insurer || "").trim();
    lista.push({ kto: String(d.label || "Dokument").trim().slice(0, 60), nazwa: kontrahent || "—", data: d.expiryDate, dni: dniDo(d.expiryDate, dzis) });
  }
  return lista.filter(t => t.dni <= ILE_DNI_PRZED).sort((a, b) => a.dni - b.dni || a.kto.localeCompare(b.kto, "pl"));
}

function tabela(lista, kolor) {
  return `<table style="border-collapse:collapse;width:100%">${lista.map(t => `<tr>
<td style="padding:6px 12px 6px 0;border-top:1px solid #e5e7eb;white-space:nowrap;width:${t.kto ? 170 : 110}px"><b>${esc(t.kto || t.plate)}</b></td>
<td style="padding:6px 12px 6px 0;border-top:1px solid #e5e7eb">${esc(t.nazwa)}</td>
<td style="padding:6px 12px 6px 0;border-top:1px solid #e5e7eb;white-space:nowrap;width:100px">${dzien(t.data)}</td>
<td style="padding:6px 0;border-top:1px solid #e5e7eb;white-space:nowrap;width:180px;color:${kolor};font-weight:bold">${ile(t.dni)}</td></tr>`).join("")}</table>`;
}

// Jeden blok maila (auta albo kierowcy): „po terminie” i „termin się zbliża”. Pusty string, gdy nie ma czego pokazać.
function blok(tytul, lista) {
  if (!lista.length) return "";
  const po = lista.filter(t => t.dni < 0), blisko = lista.filter(t => t.dni >= 0);
  return `<h2 style="font-size:16px;margin:26px 0 4px;padding-bottom:6px;border-bottom:2px solid #111827">${tytul}</h2>
${po.length ? `<h3 style="font-size:15px;color:#b91c1c;margin:14px 0 6px">PO TERMINIE (${po.length})</h3>${tabela(po, "#b91c1c")}` : ""}
${blisko.length ? `<h3 style="font-size:15px;color:#92400e;margin:18px 0 6px">TERMIN SIĘ ZBLIŻA — najbliższe ${ILE_DNI_PRZED} dni (${blisko.length})</h3>${tabela(blisko, "#92400e")}` : ""}`;
}

/**
 * { subject, html } — jeden mail dla wszystkich odbiorców. Wołać tylko, gdy któraś lista nie jest pusta.
 * `kierowcy` = wynik `terminyKierowcowDoMaila` (od XII.2026); bez niego mail wygląda jak dotąd.
 */
function mailTerminy(lista, dzis, kierowcy = [], firmowe = []) {
  const razem = [...lista, ...kierowcy, ...firmowe];
  const po = razem.filter(t => t.dni < 0).length, blisko = razem.length - po;
  const czesci = [po && `po terminie: ${po}`, blisko && `termin się zbliża: ${blisko}`].filter(Boolean).join(", ");
  const czesciTytulu = [lista.length && "aut", kierowcy.length && "kierowców", firmowe.length && "dokumentów firmy"].filter(Boolean);
  const czego = czesciTytulu.length > 1 ? `${czesciTytulu.slice(0, -1).join(", ")} i ${czesciTytulu[czesciTytulu.length - 1]}` : czesciTytulu[0] || "aut";
  return {
    subject: `📅 Terminy ${czego} — ${czesci} · ${dzien(dzis)}`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111827;max-width:680px">
<p style="font-size:17px;font-weight:bold;margin:0">Terminy ${czego} — stan na ${dzien(dzis)}</p>
${blok("Auta", lista)}
${blok("Kierowcy", kierowcy)}
${blok("Dokumenty firmowe", firmowe)}
<p style="margin:18px 0 0"><a href="https://fleetstat.pl" style="color:#1d4ed8">Otwórz FleetStat</a>${lista.length ? " → Pojazdy: po odnowieniu wpisz nową datę w karcie auta." : ""}${kierowcy.length ? " Terminy kierowców: Panel kierowców → Kartoteka i terminy (daty zmienia administrator)." : ""} Termin z nową datą znika z przypomnień.</p>
<p style="font-size:12px;color:#4b5563;margin:14px 0 0">Przypomnienie przychodzi w poniedziałki i czwartki o 7:00 do wszystkich kont biura, dopóki jakiś termin jest po dacie albo wypada w ciągu ${ILE_DNI_PRZED} dni.</p></div>`,
  };
}

module.exports = { ILE_DNI_PRZED, terminyDoMaila, terminyKierowcowDoMaila, terminyFirmoweDoMaila, mailTerminy };
