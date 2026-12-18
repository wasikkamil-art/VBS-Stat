// TerminyIBraki — Moja firma → „Terminy i braki” (user, 18.12.2026): jeden ekran z terminami aut,
// kierowców i dokumentów firmy oraz listą tego, czego brakuje. Sam odczyt — poprawia się u źródła
// (karta auta, kartoteka kierowcy, Dokumenty firmowe), do których prowadzi przycisk „Otwórz”.
// Ekran nie rozstrzyga o uprawnieniach: dostaje tylko te dane, które użytkownik i tak widzi
// (`widzi.auta / kierowcy / firma`); `kierowcyDocs` = null u osoby, która nie widzi skanów i umów.
import { useMemo, useState } from "react";
import { KOLOR, fmtData, Znaczek } from "./czesciKarty";
import { RODZAJE_DOKUMENTOW } from "./PojazdyPanel";
import { nazwaRodzaju as nazwaRodzajuFirmy } from "../utils/dokumentyFirmy";
import { pozycjeAut, pozycjeKierowcow, pozycjeFirmowe, terminyDoPokazania, brakiWGrupach, licznikiMonitoringu, REGULY_AUT, OKNO_DNI } from "../utils/monitoringDokumentow";

const RODZAJ_AUTA = Object.fromEntries(RODZAJE_DOKUMENTOW.map(r => [r.id, r.label]));
const GRUPY = { auta: "Auta", kierowcy: "Kierowcy", firma: "Firma" };
const ZNAK_GRUPY = { auta: ["#e0e7ff", "#3730a3"], kierowcy: ["#dcfce7", "#166534"], firma: ["#f3f4f6", "#374151"] };

function ZnakGrupy({ grupa }) {
  const [tlo, kolor] = ZNAK_GRUPY[grupa];
  return <span className="text-xs font-medium px-2 py-0.5 rounded-md whitespace-nowrap" style={{ background: tlo, color: kolor }}>{GRUPY[grupa]}</span>;
}

export default function TerminyIBraki({ vehicles = [], vehicleDocs = [], kierowcy = [], kierowcyDocs = null, firmowe = [], widzi = {}, dzis, onOtworz }) {
  const teraz = useMemo(() => { if (dzis) return dzis; const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); }, [dzis]);
  const [grupa, setGrupa] = useState("wszystko");
  const [wszystkie, setWszystkie] = useState(false);

  const pozycje = useMemo(() => [
    ...(widzi.auta ? pozycjeAut(vehicles, vehicleDocs, teraz, (k) => RODZAJ_AUTA[k] || "") : []),
    ...(widzi.kierowcy ? pozycjeKierowcow(kierowcy, kierowcyDocs, teraz) : []),
    ...(widzi.firma ? pozycjeFirmowe(firmowe, teraz, nazwaRodzajuFirmy) : []),
  ], [vehicles, vehicleDocs, kierowcy, kierowcyDocs, firmowe, widzi.auta, widzi.kierowcy, widzi.firma, teraz]);

  const dostepne = Object.keys(GRUPY).filter(g => widzi[g]);
  const wybrane = grupa === "wszystko" ? pozycje : pozycje.filter(p => p.grupa === grupa);
  const l = licznikiMonitoringu(wybrane);
  const terminy = terminyDoPokazania(wybrane, wszystkie);
  const braki = brakiWGrupach(wybrane);
  const ileDalszych = wybrane.filter(p => p.stan === "ok").length;

  const kafle = [
    ["Po terminie", l.po, "#fee2e2", "#991b1b"],
    ["W ciągu 30 dni", l.blisko, "#fef3c7", "#92400e"],
    [`Od 31 do ${OKNO_DNI} dni`, l.dalej, "#eef0fb", KOLOR.granat],
    ["Braki", l.brak, "#f3f4f6", "#374151"],
  ];

  return (
    <div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-4">
        {kafle.map(([opis, n, tlo, kolor]) => (
          <div key={opis} className="rounded-xl px-3 py-2.5" style={{ background: n ? tlo : "#f9fafb", color: n ? kolor : "#4b5563" }}>
            <div className="text-xl font-bold leading-tight">{n}</div>
            <div className="text-xs font-medium">{opis}</div>
          </div>
        ))}
      </div>

      {dostepne.length > 1 && (
        <div className="flex flex-wrap gap-1 mb-4" role="tablist" aria-label="Zakres">
          {[["wszystko", "Wszystko"], ...dostepne.map(g => [g, GRUPY[g]])].map(([id, opis]) => (
            <button key={id} type="button" role="tab" aria-selected={grupa === id} onClick={() => setGrupa(id)}
              className="px-3 py-1.5 rounded-lg text-sm font-medium"
              style={grupa === id ? { background: "#111827", color: "#fff" } : { background: "#f3f4f6", color: "#374151" }}>{opis}</button>
          ))}
        </div>
      )}

      <section className="bg-white rounded-2xl border border-gray-100 p-4 mb-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h2 className="text-base font-bold" style={{ color: KOLOR.granat }}>Terminy{wszystkie ? "" : ` — po terminie i najbliższe ${OKNO_DNI} dni`} ({terminy.length})</h2>
          {(ileDalszych > 0 || wszystkie) && (
            <button type="button" onClick={() => setWszystkie(x => !x)} className="text-sm font-medium text-blue-700 underline underline-offset-2">
              {wszystkie ? `Pokaż tylko do ${OKNO_DNI} dni` : `Pokaż też dalsze (${ileDalszych})`}
            </button>
          )}
        </div>
        {terminy.length === 0 ? <p className="text-sm text-gray-500">Nic po terminie ani w najbliższych {OKNO_DNI} dniach.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" style={{ minWidth: 640 }}>
              <thead>
                <tr className="text-left text-xs text-gray-500 border-b border-gray-100">
                  <th className="py-2 pr-3 font-medium">Zakres</th><th className="py-2 pr-3 font-medium">Auto / kierowca / dokument</th>
                  <th className="py-2 pr-3 font-medium">Co</th><th className="py-2 pr-3 font-medium">Termin</th><th className="py-2 pr-3 font-medium">Zostało</th><th className="py-2 font-medium"><span className="sr-only">Otwórz</span></th>
                </tr>
              </thead>
              <tbody>
                {terminy.map((t, i) => (
                  <tr key={`${t.grupa}-${t.ktoId}-${t.nazwa}-${t.data}-${i}`} className="border-b border-gray-50">
                    <td className="py-2 pr-3"><ZnakGrupy grupa={t.grupa} /></td>
                    <td className="py-2 pr-3 font-semibold text-gray-900 whitespace-nowrap">{t.kto}</td>
                    <td className="py-2 pr-3 text-gray-700">{t.nazwa}</td>
                    <td className="py-2 pr-3 whitespace-nowrap text-gray-700">{fmtData(t.data)}</td>
                    <td className="py-2 pr-3"><Znaczek dni={t.dni} /></td>
                    <td className="py-2 text-right">{onOtworz && <button type="button" onClick={() => onOtworz(t.grupa)} className="text-xs font-medium text-blue-700 underline underline-offset-2" aria-label={`Otwórz: ${GRUPY[t.grupa]}`}>otwórz</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="bg-white rounded-2xl border border-gray-100 p-4 mb-4">
        <h2 className="text-base font-bold mb-1" style={{ color: KOLOR.granat }}>Braki ({l.brak})</h2>
        <p className="text-xs text-gray-500 mb-3">Rzeczy obowiązkowe bez wpisanej daty albo bez dokumentu. Braki nie trafiają do maila „Terminy” — widać je tylko tutaj.</p>
        {braki.length === 0 ? <p className="text-sm text-gray-500">Brak braków.</p> : (
          <ul className="divide-y divide-gray-50">
            {braki.map(g => (
              <li key={`${g.grupa}-${g.ktoId || g.kto}`} className="py-2.5 flex flex-wrap items-start gap-x-3 gap-y-1.5">
                <div className="flex items-center gap-2" style={{ minWidth: 220 }}>
                  <ZnakGrupy grupa={g.grupa} /><span className="text-sm font-semibold text-gray-900">{g.kto}</span>
                </div>
                <div className="flex-1 flex flex-wrap gap-1.5" style={{ minWidth: 240 }}>
                  {g.braki.map(b => (
                    <span key={b.nazwa} className="text-xs px-2 py-1 rounded-md" style={{ background: "#fef3c7", color: "#92400e" }} title={b.uwaga || ""}>
                      {b.nazwa}{b.uwaga && b.uwaga !== "brak daty" ? ` — ${b.uwaga}` : ""}
                    </span>
                  ))}
                </div>
                {onOtworz && <button type="button" onClick={() => onOtworz(g.grupa)} className="text-xs font-medium text-blue-700 underline underline-offset-2" aria-label={`Otwórz: ${GRUPY[g.grupa]}`}>otwórz</button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="bg-white rounded-2xl border border-gray-100 p-4 text-sm text-gray-700">
        <summary className="font-semibold cursor-pointer" style={{ color: KOLOR.granat }}>Co uznajemy za obowiązkowe</summary>
        <ul className="list-disc pl-5 mt-2 space-y-1">
          {widzi.auta && REGULY_AUT.map(r => <li key={r}>{r}</li>)}
          {widzi.kierowcy && <li>Kierowca: prawo jazdy, kategoria C/CE, karta kwalifikacji (kod 95), karta kierowcy, badania lekarskie, psychotesty, A1; u cudzoziemca także paszport, dokument pobytowy, oświadczenie o powierzeniu pracy i świadectwo kierowcy. Dokument oznaczony jako bezterminowy nie jest brakiem.{kierowcyDocs ? " Kierowca, który pracuje, powinien mieć obowiązującą umowę." : ""}</li>}
          {widzi.firma && <li>Dokument firmy: data ważności albo oznaczenie „bezterminowo”.</li>}
          <li>Auta w archiwum i kierowcy po zakończeniu współpracy są pomijani.</li>
        </ul>
      </details>
    </div>
  );
}
