// Listy kontrolne kierowcy: przyjęcie i zakończenie współpracy (etap 5 panelu kierowców, XII.2026).
// Sekcja karty kierowcy — tylko admin. Czysto prezentacyjna: stan przychodzi w propsach, zapis przez callback.
//
// Każde odhaczenie zapisuje się od razu (kto i kiedy) — tu nie ma kwot ani długich formularzy, więc osobny
// przycisk „Zapisz” tylko by przeszkadzał. Wydruk idzie tym samym mechanizmem co lista wydania auta:
// klon pod <body>, reszta strony ukryta na czas druku.
import { useState } from "react";
import { POLE, Ikona, I, fmtData } from "./czesciKarty";
import { nazwaKierowcy } from "../utils/kierowcy";
import {
  RODZAJE_LIST, RODZAJ_LISTY, nowaListaKierowcy, przelaczPozycje, ustawUwagi, usunPozycje, dodajPozycje, postepListy, wGrupach,
} from "../utils/listyKierowcy";

const CIEMNY = { background: "#111827" };
const dzisIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function Uwagi({ p, onZapisz, zablokowane }) {
  const [tekst, setTekst] = useState(p.uwagi || "");
  return (
    <input type="text" value={tekst} disabled={zablokowane} onChange={e => setTekst(e.target.value)}
      onBlur={() => { if (tekst.trim() !== (p.uwagi || "")) onZapisz(tekst); }}
      placeholder="uwagi" aria-label={`Uwagi: ${p.nazwa}`}
      className="w-full sm:w-56 px-2 py-1 rounded-md text-xs bg-gray-50 border border-gray-200" />
  );
}

export default function ListyKierowcy({ k, listy, auto, uzytkownik, onZapisz }) {
  const [rodzaj, setRodzaj] = useState(k.status === "zakonczony" ? "zakonczenie" : "przyjecie");
  const [zapis, setZapis] = useState(false);
  const [nowa, setNowa] = useState("");
  const opis = RODZAJ_LISTY[rodzaj];
  const lista = listy?.[rodzaj] || null;
  const postep = postepListy(lista || []);

  const zapisz = async (nowaLista) => {
    setZapis(true);
    try { return await onZapisz(k, rodzaj, nowaLista); }
    finally { setZapis(false); }
  };
  const dodaj = async (e) => {
    e.preventDefault();
    if (!nowa.trim()) return;
    if ((await zapisz(dodajPozycje(lista, nowa, "Inne"))) !== false) setNowa("");
  };
  const usun = (p) => { if (window.confirm(`Usunąć z listy pozycję „${p.nazwa}”?`)) zapisz(usunPozycje(lista, p.id)); };

  const drukuj = () => {
    const src = document.getElementById("lista-kierowcy-print");
    if (!src) return;
    const holder = document.createElement("div");
    holder.id = "lista-kierowcy-portal"; holder.innerHTML = src.innerHTML;
    document.body.appendChild(holder); document.body.classList.add("lista-kierowcy-printing");
    const sprzatnij = () => { document.body.classList.remove("lista-kierowcy-printing"); holder.remove(); window.removeEventListener("afterprint", sprzatnij); };
    window.addEventListener("afterprint", sprzatnij);
    const obrazy = [...holder.querySelectorAll("img")];
    const gotowy = (i) => (i.complete ? Promise.resolve() : new Promise(r => { i.addEventListener("load", r, { once: true }); i.addEventListener("error", r, { once: true }); }));
    Promise.race([Promise.all(obrazy.map(gotowy)), new Promise(r => setTimeout(r, 1500))]).then(() => { try { window.print(); } finally { setTimeout(sprzatnij, 500); } });
  };

  return (
    <section className="border-t border-gray-100 px-5 py-4" aria-label={`Listy kontrolne: ${nazwaKierowcy(k)}`}>
      <style>{`
        #lista-kierowcy-portal { display: none; }
        @media print {
          @page { size: A4 portrait; margin: 12mm; }
          html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
          body.lista-kierowcy-printing > *:not(#lista-kierowcy-portal) { display: none !important; }
          body.lista-kierowcy-printing #lista-kierowcy-portal { display: block !important; }
          #lista-kierowcy-portal, #lista-kierowcy-portal * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        }
        .lk-doc { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #0f172a; }
        .lk-doc h1 { font-size: 16px; font-weight: 700; margin: 0; }
        .lk-doc h2 { font-size: 11.5px; font-weight: 700; margin: 12px 0 3px; text-transform: uppercase; letter-spacing: .4px; color: #334155; }
        .lk-doc table { width: 100%; border-collapse: collapse; }
        .lk-doc td { border-bottom: 1px solid #cbd5e1; padding: 4px 6px 4px 0; vertical-align: top; }
        .lk-kratka { display: inline-block; width: 13px; height: 13px; border: 1.3px solid #0f172a; text-align: center; line-height: 11px; font-size: 11px; font-weight: 700; }
      `}</style>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h3 className="flex-1 text-sm font-semibold text-gray-900">Listy kontrolne</h3>
        <div className="flex gap-1" role="tablist">
          {RODZAJE_LIST.map(r => {
            const p = postepListy(listy?.[r.id] || []);
            return (
              <button key={r.id} type="button" role="tab" aria-selected={rodzaj === r.id} onClick={() => setRodzaj(r.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium" style={rodzaj === r.id ? { background: "#111827", color: "#fff" } : { background: "#f3f4f6", color: "#374151" }}>
                {r.label}{p.wszystkie ? ` · ${p.zrobione}/${p.wszystkie}` : ""}
              </button>
            );
          })}
        </div>
      </div>

      {!lista ? (
        <div className="rounded-xl border border-dashed border-gray-300 p-4">
          <p className="text-sm text-gray-700 mb-3">
            {rodzaj === "przyjecie" ? "Ten kierowca nie ma jeszcze listy przyjęcia." : "Lista zakończenia współpracy nie została jeszcze założona."}
            {" "}Lista powstaje z wzorca{k.cudzoziemiec ? " (z pozycjami dla cudzoziemca)" : ""}; potem możesz dopisywać i usuwać pozycje.
          </p>
          <button type="button" disabled={zapis} onClick={() => zapisz(nowaListaKierowcy(rodzaj, k))}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={CIEMNY}>
            <Ikona d={I.plus} /> {rodzaj === "przyjecie" ? "Załóż listę przyjęcia" : "Załóż listę zakończenia współpracy"}
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 mb-3">
            <div className="flex-1 min-w-40">
              <div className="h-2 rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={postep.wszystkie} aria-valuenow={postep.zrobione} aria-label={`${opis.label}: postęp`}>
                <div className="h-full rounded-full" style={{ width: `${postep.wszystkie ? (postep.zrobione / postep.wszystkie) * 100 : 0}%`, background: postep.komplet ? "#16a34a" : "#2563eb" }} />
              </div>
              <div className="text-xs text-gray-600 mt-1">{postep.komplet ? "Wszystko odhaczone" : `Odhaczone ${postep.zrobione} z ${postep.wszystkie}`}</div>
            </div>
            <button type="button" onClick={drukuj} className="px-3 py-1.5 rounded-lg text-sm font-medium bg-gray-100 text-gray-900">Drukuj do podpisu</button>
          </div>

          {wGrupach(lista).map(({ grupa, pozycje }) => (
            <div key={grupa} className="mb-3">
              <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">{grupa}</div>
              <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
                {pozycje.map(p => (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
                    <label className="flex-1 min-w-56 flex items-start gap-2.5 text-sm text-gray-900 cursor-pointer">
                      <input type="checkbox" checked={p.zrobione} disabled={zapis} onChange={() => zapisz(przelaczPozycje(lista, p.id, uzytkownik, dzisIso()))} className="w-4 h-4 mt-0.5 flex-shrink-0" />
                      <span style={p.zrobione ? { color: "#4b5563" } : undefined}>
                        {p.nazwa}
                        {p.zrobione && <span className="block text-xs text-gray-500">{[p.kiedy && fmtData(p.kiedy), p.kto].filter(Boolean).join(" · ")}</span>}
                      </span>
                    </label>
                    <Uwagi key={`${p.id}-${p.uwagi}`} p={p} zablokowane={zapis} onZapisz={(t) => zapisz(ustawUwagi(lista, p.id, t))} />
                    <button type="button" disabled={zapis} onClick={() => usun(p)} aria-label={`Usuń z listy: ${p.nazwa}`} className="text-gray-400 hover:text-red-700 p-1"><Ikona d={I.kosz} /></button>
                  </li>
                ))}
              </ul>
            </div>
          ))}

          <form onSubmit={dodaj} className="flex flex-wrap items-end gap-2">
            <label className="flex-1 min-w-56 text-xs text-gray-600">Dopisz pozycję do tej listy
              <input type="text" value={nowa} onChange={e => setNowa(e.target.value)} className={POLE} placeholder="np. Buty robocze wydane" />
            </label>
            <button type="submit" disabled={zapis || !nowa.trim()} className="px-3 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50" style={CIEMNY}>Dodaj</button>
          </form>
        </>
      )}
      <p className="text-xs text-gray-500 mt-2">Każde odhaczenie zapisuje się od razu, z datą i kontem. Listy widzi tylko administrator.</p>

      {/* ═══ WYDRUK DO PODPISU ═══ */}
      {lista && (
        <div id="lista-kierowcy-print" style={{ display: "none" }}>
          <div className="lk-doc">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderBottom: "2px solid #0f172a", paddingBottom: 6 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <img src="/app-fleetstat.png" alt="FleetStat" style={{ height: 30 }} />
                <div><h1>{opis.tytul}</h1>
                  <div style={{ color: "#475569" }}>{[nazwaKierowcy(k), auto?.plate && `auto ${auto.plate}`].filter(Boolean).join(" · ")}</div></div>
              </div>
              <div style={{ textAlign: "right", color: "#334155" }}>{new Date().toLocaleDateString("pl-PL")}</div>
            </div>
            {wGrupach(lista).map(({ grupa, pozycje }) => (
              <div key={grupa}>
                <h2>{grupa}</h2>
                <table><tbody>
                  {pozycje.map(p => (
                    <tr key={p.id}>
                      <td style={{ width: 24 }}><span className="lk-kratka">{p.zrobione ? "✓" : ""}</span></td>
                      <td>{p.nazwa}</td>
                      <td style={{ width: 70, color: "#475569", whiteSpace: "nowrap" }}>{p.zrobione && p.kiedy ? fmtData(p.kiedy) : ""}</td>
                      <td style={{ width: "30%", color: p.uwagi ? "#0f172a" : "#94a3b8" }}>{p.uwagi || "uwagi: "}</td>
                    </tr>
                  ))}
                </tbody></table>
              </div>
            ))}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 40, marginTop: 34, breakInside: "avoid" }}>
              <div style={{ borderTop: "1px solid #0f172a", paddingTop: 4 }}>Biuro — data i podpis</div>
              <div style={{ borderTop: "1px solid #0f172a", paddingTop: 4 }}>Kierowca — data i podpis</div>
            </div>
            <div style={{ color: "#475569", fontSize: 9.5, marginTop: 8 }}>{opis.podpis}</div>
          </div>
        </div>
      )}
    </section>
  );
}
