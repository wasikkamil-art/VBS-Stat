// Dane techniczne auta ze świadectwa zgodności (COC) — kafelek karty pojazdu i okno sprawdzania odczytu.
// Zgłoszenie usera 29.12.2026, wariant „skrót + pełna tabela”. Komponent CZYSTO PREZENTACYJNY (jak PojazdyPanel):
// odczyt, zapis i podgląd skanu przychodzą w propsach. Logika i lista rubryk: `utils/daneTechniczne.js`.
import { useMemo, useState } from "react";
import { GRUPY_DANYCH, cocPojazdu, daneDoZapisu, polaZZapisu, pokazWartosc, poleMono, skrotDanych, tabelaDanych } from "../utils/daneTechniczne";
import { KOLOR, Ikona, I } from "./czesciKarty";

const MONO = { fontFamily: "'DM Mono', monospace" };
const fmtKiedy = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "");
const bezOdstepow = (x) => String(x || "").replace(/[\s-]/g, "").toUpperCase();

/** Opis kafelka na karcie auta. */
export function opisDanychTechnicznych(docs) {
  const { zDanymi, doOdczytu } = cocPojazdu(docs);
  if (zDanymi.length) return zDanymi.length === 1 ? "Ze świadectwa zgodności" : `Z ${zDanymi.length} świadectw zgodności`;
  return doOdczytu.length ? "Świadectwo wgrane — dane do odczytania" : "Brak świadectwa zgodności (COC)";
}

function TabelaPelna({ zapis }) {
  return (
    <div className="mt-3 rounded-xl border border-gray-100 overflow-hidden">
      <table className="w-full text-sm">
        <caption className="sr-only">Wszystkie rubryki świadectwa zgodności</caption>
        <thead className="sr-only"><tr><th scope="col">Rubryka</th><th scope="col">Nazwa</th><th scope="col">Wartość</th></tr></thead>
        {tabelaDanych(zapis).map(g => (
          <tbody key={g.grupa}>
            <tr><th colSpan={3} scope="colgroup" className="text-left text-xs font-semibold uppercase tracking-wider text-gray-600 px-3 py-2" style={{ background: KOLOR.tlo }}>{g.grupa}</th></tr>
            {g.pola.map(p => (
              <tr key={p.k} className="border-t border-gray-100 align-top">
                <td className="px-3 py-1.5 text-xs text-gray-500 whitespace-nowrap" style={{ width: 84 }}>{p.nr}</td>
                <td className="px-2 py-1.5 text-gray-700">{p.nazwa}</td>
                <td className="px-3 py-1.5 font-medium text-gray-900 text-right break-words" style={poleMono(p) ? MONO : undefined}>{pokazWartosc(p)}</td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

function JednoSwiadectwo({ d, v, canEdit, onCzytaj, onPopraw }) {
  const [cala, setCala] = useState(false);
  const z = d.daneTechniczne;
  const skrot = skrotDanych(z), wszystkich = polaZZapisu(z).length;
  const vinRozny = z.pola?.vin && v.vin && bezOdstepow(z.pola.vin) !== bezOdstepow(v.vin);
  return (
    <div className="mb-6 last:mb-0">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-2">
        <h4 className="text-sm font-bold text-gray-900">{d.label}</h4>
        <span className="text-xs text-gray-600">{[z.rodzaj, z.zapisano && `sprawdzone ${fmtKiedy(z.zapisano)}`, z.zapisal].filter(Boolean).join(" · ")}</span>
      </div>
      {z.niekompletny && (
        <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
          To świadectwo <b>pojazdu niekompletnego</b> (samo podwozie) — masy i wymiary są bez zabudowy. Ładowność auta bierz z dowodu rejestracyjnego, nie stąd.
        </p>
      )}
      {vinRozny && (
        <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">
          VIN na świadectwie (<span style={MONO}>{z.pola.vin}</span>) jest inny niż w karcie auta (<span style={MONO}>{v.vin}</span>) — sprawdź, czy to dokument tego auta.
        </p>
      )}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-3">
        {skrot.map(p => (
          <div key={p.k} className="min-w-0">
            <div className="text-xs text-gray-500">{p.nazwa}</div>
            <div className="text-sm font-medium text-gray-900 break-words">{pokazWartosc(p)}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2 mt-3">
        <button type="button" onClick={() => setCala(x => !x)} aria-expanded={cala} className="px-3 py-1.5 rounded-lg text-sm font-medium bg-white text-gray-900" style={{ border: `1px solid ${KOLOR.ramka}` }}>
          {cala ? "Zwiń pełną tabelę" : `Pokaż wszystkie rubryki (${wszystkich})`}
        </button>
        {canEdit && onPopraw && <button type="button" onClick={() => onPopraw(d)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium text-gray-800 hover:bg-gray-100"><Ikona d={I.olowek} /> Popraw</button>}
        {canEdit && onCzytaj && d.fileUrl && <button type="button" onClick={() => onCzytaj(d)} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-sm font-medium text-gray-800 hover:bg-gray-100"><Ikona d={I.skan} /> Odczytaj ponownie</button>}
      </div>
      {cala && <TabelaPelna zapis={z} />}
    </div>
  );
}

/** Zawartość kafelka „Dane techniczne”: skrót + pełna tabela dla każdego świadectwa z danymi. */
export default function DaneTechniczne({ v, docs, canEdit, onCzytaj, onPopraw }) {
  const { zDanymi, doOdczytu } = cocPojazdu(docs);
  return (
    <div>
      {zDanymi.map(d => <JednoSwiadectwo key={d.id} d={d} v={v} canEdit={canEdit} onCzytaj={onCzytaj} onPopraw={onPopraw} />)}
      {doOdczytu.length > 0 && (
        <ul className={`divide-y divide-gray-100 rounded-xl border border-gray-100 ${zDanymi.length ? "mt-5" : ""}`}>
          {doOdczytu.map(d => (
            <li key={d.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <span className="flex-1 min-w-0 text-sm text-gray-900 truncate">{d.label}<span className="text-gray-500"> · dane nieodczytane</span></span>
              {canEdit && onCzytaj && (
                <button type="button" onClick={() => onCzytaj(d)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold text-white" style={{ background: KOLOR.granat }}>
                  <Ikona d={I.skan} /> Odczytaj dane techniczne
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!zDanymi.length && !doOdczytu.length && (
        <p className="text-sm text-gray-600">Przy tym aucie nie ma świadectwa zgodności (COC). Wgraj je przyciskiem „Wgraj dokument” — aplikacja rozpozna je sama i zaproponuje odczyt danych technicznych.</p>
      )}
      <p className="text-xs text-gray-500 mt-4">Dane pochodzą wyłącznie ze świadectwa zgodności i nie zmieniają karty auta. Każdy odczyt jest robiony dwa razy i porównywany; zapisuje się dopiero po sprawdzeniu przez człowieka.</p>
    </div>
  );
}

const STAN = {
  zgodne: ["#f3f4f6", "#374151", "oba odczyty zgodne"],
  rozni: ["#fef3c7", "#92400e", "odczyty się różnią"],
  jeden: ["#fef3c7", "#92400e", "tylko w jednym odczycie"],
  ok: ["#dcfce7", "#166534", "sprawdzone"],
};

/** Skan obok tabeli: ramka z podglądem, którą da się obrócić (skany bywają bokiem). */
function SkanObok({ url, tytul, katStartowy = 0 }) {
  // Startujemy od kąta, przy którym skan był czytany — po otwarciu jest od razu ustawiony do czytania.
  const [kat, setKat] = useState(katStartowy);
  const bokiem = kat % 180 !== 0;
  return (
    <div className="flex flex-col min-h-0 h-full">
      <div className="flex items-center gap-2 mb-2">
        <span className="flex-1 text-xs text-gray-600">Skan — do porównania z tabelą</span>
        <button type="button" onClick={() => setKat(k => (k + 90) % 360)} className="px-2.5 py-1 rounded-lg text-xs font-medium text-gray-800 bg-gray-100">Obróć ↻</button>
      </div>
      {/* Ramka obrócona bokiem ma zamienione boki — jednostki cqw/cqh biorą je z pudełka, bez mierzenia w kodzie. */}
      <div className="relative flex-1 bg-gray-100 rounded-lg overflow-hidden" style={{ minHeight: 420, containerType: "size" }}>
        <iframe src={`${url}#toolbar=0&navpanes=0`} title={tytul} className="border-0"
          style={{ position: "absolute", top: "50%", left: "50%", width: bokiem ? "100cqh" : "100%", height: bokiem ? "100cqw" : "100%", transform: `translate(-50%, -50%) rotate(${kat}deg)` }} />
      </div>
    </div>
  );
}

/**
 * Okno sprawdzania odczytu. `okno`: { doc, stan: "czytam" | "gotowe" | "blad", postep?, blad?, wynik? }.
 * `wynik` = `zestawOdczyty(...)` + { stron, podwojny } albo — przy „Popraw” — zapisane dane (`zZapisu: true`).
 * Zapis jest zablokowany, dopóki pola, w których dwa odczyty się różnią, nie zostaną sprawdzone ze skanem.
 */
export function OknoDanychTechnicznych({ v, okno, onZapisz, onPonow, onPodglad, onClose, safeHref }) {
  const { doc: d, stan, wynik } = okno;
  const start = useMemo(() => (wynik?.pola || []).map(p => ({ ...p })), [wynik]);
  const [pola, setPola] = useState(null);
  const lista = pola ?? start;
  const [sprawdzone, setSprawdzone] = useState({});
  const [tylkoSporne, setTylkoSporne] = useState(false);
  const [zapis, setZapis] = useState(false);
  const [skan, setSkan] = useState(null); // null | { stan: "laduje" | "gotowe" | "blad", url?, blad? }
  const podwojny = wynik?.podwojny !== false;
  const sporne = lista.filter(p => p.stan !== "zgodne");
  // Bez drugiego odczytu „sporne” jest wszystko — wtedy nie blokujemy zapisu, tylko mówimy wprost, że kontroli nie było.
  const doSprawdzenia = podwojny ? sporne.filter(p => !sprawdzone[p.k]) : [];
  const ustaw = (k, wartosc) => { setPola(lista.map(p => (p.k === k ? { ...p, wartosc } : p))); setSprawdzone(s => ({ ...s, [k]: true })); };
  const pokazSkan = async () => {
    setSkan({ stan: "laduje" });
    try { const w = await onPodglad(d); setSkan({ stan: "gotowe", url: safeHref ? safeHref(w.url) : w.url }); }
    catch (e) { console.error("dane techniczne: podgląd skanu", e); setSkan({ stan: "blad", blad: e?.message || String(e) }); }
  };
  const zapisz = async (e) => {
    e.preventDefault();
    if (doSprawdzenia.length) return;
    setZapis(true);
    const ok = await onZapisz(d, daneDoZapisu(lista, { rodzaj: wynik.rodzaj, niekompletny: wynik.niekompletny }));
    setZapis(false);
    if (ok !== false) onClose();
  };
  const vin = lista.find(p => p.k === "vin")?.wartosc;
  const vinRozny = vin && v.vin && bezOdstepow(vin) !== bezOdstepow(v.vin);
  const tytul = `Dane techniczne — ${v.plate}`;
  const widoczne = tylkoSporne ? sporne : lista;
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: "rgba(0,0,0,0.35)" }}>
      <form onSubmit={zapisz} role="dialog" aria-label={tytul} className={`w-full ${skan?.stan === "gotowe" ? "sm:max-w-7xl" : "sm:max-w-3xl"} bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col`} style={{ maxHeight: "94vh" }}>
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-100">
          <h3 className="flex-1 text-base font-bold text-gray-900 min-w-0 truncate">{tytul}</h3>
          <button type="button" onClick={onClose} aria-label="Zamknij" className="w-8 h-8 rounded-lg bg-gray-100 text-gray-600 text-sm">✕</button>
        </div>
        <div className={`p-5 overflow-y-auto ${skan?.stan === "gotowe" ? "lg:grid lg:grid-cols-2 lg:gap-5" : ""}`}>
          <div className="min-w-0">
            <p className="text-xs text-gray-600 mb-3 truncate">Dokument: <span className="text-gray-900">{d.label}</span></p>
            {stan === "czytam" && <p className="text-sm text-gray-700" role="status">{okno.postep || "Czytam świadectwo…"}</p>}
            {stan === "blad" && <p className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">Nie udało się odczytać świadectwa: {okno.blad}. Nic nie zostało zapisane — spróbuj ponownie.</p>}
            {stan === "gotowe" && (
              <>
                {wynik.zZapisu
                  ? <p className="text-sm rounded-lg px-3 py-2 mb-3" style={{ background: KOLOR.tlo, border: `1px solid ${KOLOR.ramka}`, color: KOLOR.granat }}>To zapisane dane — popraw, co trzeba, i zapisz. Wyczyszczenie pola usuwa rubrykę z tabeli.</p>
                  : !wynik.czyCoc
                  ? <p className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">Ten dokument <b>nie wygląda na świadectwo zgodności</b>. Sprawdź skan, zanim cokolwiek zapiszesz.</p>
                  : !podwojny
                  ? <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">Udał się tylko <b>jeden odczyt</b> — nie było z czym porównać, więc żadne pole nie jest potwierdzone. Sprawdź tabelę ze skanem albo odczytaj ponownie.</p>
                  : sporne.length === 0
                  ? <p className="text-sm rounded-lg px-3 py-2 mb-3" style={{ background: "#dcfce7", border: "1px solid #bbf7d0", color: "#166534" }}>Odczytano <b>{lista.length}</b> rubryk{wynik.stron ? ` z ${wynik.stron} ${wynik.stron === 1 ? "strony" : "stron"}` : ""}. Dwa niezależne odczyty dały to samo we wszystkich polach.</p>
                  : <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">Odczytano <b>{lista.length}</b> rubryk. W <b>{sporne.length}</b> dwa odczyty się różnią — sprawdź je ze skanem: popraw wartość albo kliknij „zgadza się”. Zostało: <b>{doSprawdzenia.length}</b>.</p>}
                {wynik.niekompletny && <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">Świadectwo <b>pojazdu niekompletnego</b> (samo podwozie) — masy i wymiary są bez zabudowy. Karta auta się nie zmieni.</p>}
                {vinRozny && <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mb-3">VIN na świadectwie (<span style={MONO}>{vin}</span>) jest inny niż w karcie auta (<span style={MONO}>{v.vin}</span>).</p>}
                <div className="flex flex-wrap items-center gap-3 mb-2">
                  {sporne.length > 0 && sporne.length < lista.length && (
                    <label className="inline-flex items-center gap-2 text-xs text-gray-700"><input type="checkbox" checked={tylkoSporne} onChange={() => setTylkoSporne(x => !x)} /> tylko do sprawdzenia ({sporne.length})</label>
                  )}
                  {onPodglad && !skan && <button type="button" onClick={pokazSkan} className="ml-auto inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-gray-800 bg-gray-100"><Ikona d={I.oko} /> Pokaż skan obok</button>}
                  {skan?.stan === "laduje" && <span className="ml-auto text-xs text-gray-600" role="status">Przygotowuję skan…</span>}
                  {skan?.stan === "blad" && <span className="ml-auto text-xs text-red-800">Skan się nie otworzył: {skan.blad}</span>}
                </div>
                {GRUPY_DANYCH.map(grupa => {
                  const wGrupie = widoczne.filter(p => p.grupa === grupa);
                  if (!wGrupie.length) return null;
                  return (
                    <fieldset key={grupa} className="mb-3 rounded-xl border border-gray-100">
                      <legend className="ml-2 px-1 text-xs font-semibold uppercase tracking-wider text-gray-600">{grupa}</legend>
                      <ul className="divide-y divide-gray-100">
                        {wGrupie.map(p => {
                          const sporny = p.stan !== "zgodne", ok = sporny && sprawdzone[p.k];
                          const [tlo, kolor, tekst] = STAN[ok ? "ok" : podwojny || !sporny ? p.stan : "jeden"];
                          return (
                            <li key={p.k} className="px-3 py-2" style={sporny && !ok && podwojny ? { background: "#fffbeb" } : undefined}>
                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                <label htmlFor={`dt-${p.k}`} className="flex-1 min-w-0 text-xs text-gray-700" style={{ minWidth: 170 }}>
                                  {p.nr && <span className="text-gray-500 mr-1.5">{p.nr}</span>}{p.nazwa}{p.jedn && <span className="text-gray-500"> [{p.jedn}]</span>}
                                </label>
                                <input id={`dt-${p.k}`} type="text" value={p.wartosc} onChange={(e) => ustaw(p.k, e.target.value)}
                                  className="px-2 py-1.5 rounded-lg text-sm bg-white border border-gray-200 text-gray-900" style={{ width: 230, maxWidth: "100%", ...(poleMono(p) ? MONO : {}) }} />
                                {(sporny || wynik.zZapisu !== true) && <span className="text-xs font-medium px-2 py-0.5 rounded-md whitespace-nowrap" style={{ background: tlo, color: kolor }}>{tekst}</span>}
                              </div>
                              {sporny && podwojny && !ok && (
                                <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs">
                                  {p.drugi && <>
                                    <span className="text-gray-700">drugi odczyt: <b style={poleMono(p) ? MONO : undefined}>{p.drugi}</b></span>
                                    <button type="button" onClick={() => ustaw(p.k, p.drugi)} className="px-2 py-1 rounded-md font-medium text-gray-900 bg-white border border-gray-300">użyj tej</button>
                                  </>}
                                  <button type="button" onClick={() => setSprawdzone(s => ({ ...s, [p.k]: true }))} className="px-2 py-1 rounded-md font-medium text-gray-900 bg-white border border-gray-300">zgadza się ze skanem</button>
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </fieldset>
                  );
                })}
              </>
            )}
          </div>
          {skan?.stan === "gotowe" && <div className="mt-4 lg:mt-0 lg:sticky lg:top-0" style={{ height: "74vh" }}><SkanObok url={skan.url} tytul={`Skan: ${d.label}`} katStartowy={wynik?.kat || 0} /></div>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-4 border-t border-gray-100">
          {stan !== "czytam" && onPonow && d.fileUrl && <button type="button" onClick={onPonow} className="px-4 py-2 rounded-lg text-sm font-medium text-gray-800 bg-gray-100 mr-auto">{stan === "blad" ? "Spróbuj ponownie" : "Odczytaj ponownie"}</button>}
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 bg-gray-100">{stan === "gotowe" ? "Anuluj" : "Zamknij"}</button>
          {stan === "gotowe" && (
            <button type="submit" disabled={zapis || doSprawdzenia.length > 0 || !lista.some(p => String(p.wartosc).trim())} className="px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-50" style={{ background: KOLOR.granat }}>
              {zapis ? "Zapisuję…" : doSprawdzenia.length ? `Do sprawdzenia: ${doSprawdzenia.length}` : "Zapisz dane techniczne"}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
