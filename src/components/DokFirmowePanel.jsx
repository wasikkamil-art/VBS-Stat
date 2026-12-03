// Dokumenty firmowe — nowy panel (XII.2026): jedno miejsce wgrywania z rozpoznaniem AI, terminy, kolory VBS.
// Układ i styl jak w panelu Kierowcy. Komponent jest prezentacyjny: nie importuje Firebase, zapisy idą
// przez callbacki — dzięki temu działa w aplikacji i w atrapie `podglad/kierowcy/?widok=firmowe`.
import { useMemo, useRef, useState } from "react";
import { KOLOR, fmtData, POLE, Znaczek, Ikona, I } from "./czesciKarty";
import {
  GRUPY_FIRMOWE, RODZAJE_FIRMOWE, nazwaRodzaju, grupaRodzaju, numerDokumentu, kontrahentDokumentu, pustyDokument, formularzZDokumentu,
  daneDokumentu, bladDokumentu, dniDoTerminu, terminyFirmowe, licznikiFirmowe, wGrupachFirmowych, dokumentZOdczytu,
} from "../utils/dokumentyFirmy";

const BIALE = { background: "#fff" };
const KARTA = "bg-white rounded-2xl border border-gray-100 overflow-hidden";
const UWAGA = {
  pilne: { background: "#fef2f2", borderColor: "#fecaca", color: "#991b1b" },
  uwaga: { background: "#fffbeb", borderColor: "#fde68a", color: "#78350f" },
  info: { background: "#eff6ff", borderColor: "#bfdbfe", color: "#1e3a8a" },
};
const losowyId = () => Math.random().toString(36).slice(2, 10);

/** Okno dokumentu: nowy z pliku (po odczycie AI), nowy bez pliku albo edycja. */
function OknoDokumentu({ pozycja, zostalo, onZapisz, onClose, safeHref }) {
  const [f, setF] = useState(pozycja.pola);
  const [zapis, setZapis] = useState(false);
  const [blad, setBlad] = useState("");
  const ustaw = (pole) => (e) => setF(p => ({ ...p, [pole]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const zapisz = async (e) => {
    e.preventDefault();
    const b = bladDokumentu(f);
    setBlad(b);
    if (b) return;
    setZapis(true);
    const ok = await onZapisz(daneDokumentu(f));
    setZapis(false);
    if (ok !== false) onClose();
  };
  const tytul = pozycja.doc ? "Edycja dokumentu" : pozycja.plik ? "Nowy dokument — sprawdź odczyt" : "Nowy dokument bez pliku";
  const podglad = pozycja.podgladUrl || pozycja.doc?.fileUrl;
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: "rgba(0,0,0,0.35)" }}>
      <form onSubmit={zapisz} role="dialog" aria-label={tytul} className="w-full sm:max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col" style={{ maxHeight: "92vh" }}>
        <div className="flex items-center gap-3 px-5 py-4" style={{ background: KOLOR.granat, borderBottom: `4px solid ${KOLOR.zolty}`, borderRadius: "1rem 1rem 0 0" }}>
          <h3 className="flex-1 text-base font-bold text-white min-w-0 truncate">{tytul}</h3>
          {zostalo > 0 && <span className="text-xs whitespace-nowrap" style={{ color: "#dfe1f7" }}>w kolejce jeszcze {zostalo}</span>}
          <button type="button" onClick={onClose} aria-label="Zamknij" className="w-8 h-8 rounded-lg text-sm" style={{ background: "#fff", color: KOLOR.granat }}>✕</button>
        </div>
        <div className="p-5 overflow-y-auto">
          {(pozycja.plik || podglad) && (
            <p className="text-xs text-gray-600 mb-3">Plik: <span className="text-gray-900">{pozycja.plik?.name || pozycja.doc?.fileName || "dokument"}</span>
              {podglad && <> · <a href={safeHref ? safeHref(podglad) : podglad} target="_blank" rel="noopener noreferrer" className="font-medium underline" style={{ color: KOLOR.granat }}>otwórz, żeby sprawdzić</a></>}
            </p>
          )}
          {pozycja.stan === "blad" && <p className="text-sm rounded-lg px-3 py-2 mb-3 border" style={UWAGA.uwaga}>AI nie odczytało dokumentu ({pozycja.blad}). Plik jest gotowy do zapisu — uzupełnij pola ręcznie.</p>}
          {pozycja.coToJest && <p className="text-sm rounded-lg px-3 py-2 mb-3" style={{ background: KOLOR.tlo, border: `1px solid ${KOLOR.ramka}`, color: "#1f2156" }}><b>Rozpoznano:</b> {pozycja.coToJest}</p>}
          {(pozycja.uwagi || []).map((u, i) => <p key={i} className="text-sm rounded-lg px-3 py-2 mb-2 border" style={UWAGA[u.waga] || UWAGA.info}>{u.tekst}</p>)}
          <div className="grid sm:grid-cols-6 gap-2 mt-1">
            <label className="text-xs text-gray-600 sm:col-span-3">Rodzaj dokumentu
              <select value={f.type} onChange={ustaw("type")} className={POLE} style={BIALE}>
                {GRUPY_FIRMOWE.map(g => <optgroup key={g} label={g}>{RODZAJE_FIRMOWE.filter(r => r.group === g).map(r => <option key={r.id} value={r.id}>{r.label}</option>)}</optgroup>)}
                {!RODZAJE_FIRMOWE.some(r => r.id === f.type) && <option value={f.type}>{nazwaRodzaju(f.type)} (dawny rodzaj)</option>}
              </select>
            </label>
            <label className="text-xs text-gray-600 sm:col-span-3">Nazwa dokumentu
              <input type="text" required value={f.label} onChange={ustaw("label")} className={POLE} style={BIALE} autoComplete="off" />
            </label>
            <label className="text-xs text-gray-600 sm:col-span-3">Kontrahent / wystawca
              <input type="text" value={f.kontrahent} onChange={ustaw("kontrahent")} className={POLE} style={BIALE} autoComplete="off" />
            </label>
            <label className="text-xs text-gray-600 sm:col-span-3">Numer dokumentu
              <input type="text" value={f.number} onChange={ustaw("number")} className={POLE} style={BIALE} autoComplete="off" />
            </label>
            <label className="text-xs text-gray-600 sm:col-span-2">Data dokumentu
              <input type="date" value={f.issueDate} onChange={ustaw("issueDate")} className={POLE} style={BIALE} />
            </label>
            <label className="text-xs text-gray-600 sm:col-span-2">Obowiązuje od
              <input type="date" value={f.coverageStart} onChange={ustaw("coverageStart")} className={POLE} style={BIALE} />
            </label>
            <label className="text-xs text-gray-600 sm:col-span-2">Ważny do <span className="text-gray-500">(pilnowany termin)</span>
              <input type="date" value={f.bezterminowo ? "" : f.expiryDate} onChange={ustaw("expiryDate")} disabled={f.bezterminowo} className={POLE} style={BIALE} />
            </label>
            <label className="sm:col-span-3 flex items-center gap-2 text-sm text-gray-800 mt-1">
              <input type="checkbox" checked={f.bezterminowo} onChange={ustaw("bezterminowo")} /> Bezterminowo / czas nieokreślony
            </label>
            <label className="text-xs text-gray-600 sm:col-span-3">Okres wypowiedzenia
              <input type="text" value={f.okresWypowiedzenia} onChange={ustaw("okresWypowiedzenia")} className={POLE} style={BIALE} autoComplete="off" placeholder="np. 3 miesiące" />
            </label>
            <label className="text-xs text-gray-600 sm:col-span-6">Uwagi
              <input type="text" value={f.notes} onChange={ustaw("notes")} className={POLE} style={BIALE} autoComplete="off" />
            </label>
          </div>
          {blad && <p role="alert" className="mt-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{blad}</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-2 px-5 py-4 border-t border-gray-100">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 bg-gray-100">{pozycja.plik ? "Nie zapisuj" : "Anuluj"}</button>
          <button type="submit" disabled={zapis} className="px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={{ background: KOLOR.granat }}>{zapis ? "Zapisuję…" : "Zapisz dokument"}</button>
        </div>
      </form>
    </div>
  );
}

function Kafel({ ile, opis, kolor }) {
  return (
    <div className="rounded-xl px-4 py-2.5" style={{ background: "rgba(255,255,255,0.12)" }}>
      <div className="text-xl font-bold" style={{ color: kolor || "#fff" }}>{ile}</div>
      <div className="text-xs" style={{ color: "#dfe1f7" }}>{opis}</div>
    </div>
  );
}

const TH = "py-2 pr-3 text-xs font-semibold text-[#2e3192] uppercase tracking-wider whitespace-nowrap text-left";

export default function DokFirmowePanel({ docs = [], vehicles = [], canEdit = false, dzis: dzisZewn, onOdczytaj, onZapiszNowy, onEdytuj, onUsun, safeHref }) {
  const dzis = useMemo(() => dzisZewn ?? new Date().setHours(0, 0, 0, 0), [dzisZewn]);
  const [grupa, setGrupa] = useState("wszystkie");
  const [kolejka, setKolejka] = useState([]);       // pliki czekające: { id, plik, stan: "czytam" | "gotowe" | "blad", ... }
  const [okno, setOkno] = useState(null);           // { doc } edycja albo { nowy: true } bez pliku
  const plikRef = useRef(null);

  const liczniki = useMemo(() => licznikiFirmowe(docs, dzis), [docs, dzis]);
  const pilne = useMemo(() => terminyFirmowe(docs, dzis).filter(x => x.dni <= 60), [docs, dzis]);
  const widoczne = grupa === "wszystkie" ? docs : docs.filter(d => grupaRodzaju(d.type) === grupa);
  const grupy = useMemo(() => wGrupachFirmowych(widoczne, dzis), [widoczne, dzis]);
  const grupyZLiczba = useMemo(() => wGrupachFirmowych(docs, dzis).map(([g, l]) => [g, l.length]), [docs, dzis]);
  const autoDokumentu = (d) => (d.vehicleId ? vehicles.find(v => v.id === d.vehicleId)?.plate || d.vehiclePlate || "" : "");

  // Wgrywanie: każdy plik idzie do kolejki, AI czyta po kolei; okno pokazuje pierwszy gotowy.
  const wgraj = async (e) => {
    const pliki = [...(e.target.files || [])]; e.target.value = "";
    if (!pliki.length) return;
    const nowe = pliki.map(plik => ({ id: losowyId(), plik, stan: "czytam", podgladUrl: URL.createObjectURL(plik), pola: { ...pustyDokument(), label: plik.name.replace(/\.[^.]+$/, "") }, uwagi: [] }));
    setKolejka(k => [...k, ...nowe]);
    for (const p of nowe) {
      let patch;
      try {
        const odp = onOdczytaj ? await onOdczytaj(p.plik) : null;
        patch = odp ? { stan: "gotowe", ...dokumentZOdczytu(odp, p.plik.name) } : { stan: "gotowe" };
      } catch (err) { console.error("dok. firmowe: odczyt AI", err); patch = { stan: "blad", blad: err?.message || String(err) }; }
      setKolejka(k => k.map(x => (x.id === p.id ? { ...x, ...patch } : x)));
    }
  };
  const pierwszy = kolejka[0];
  const dalej = () => setKolejka(k => k.slice(1));
  const czytane = kolejka.filter(k => k.stan === "czytam").length;

  return (
    <div>
      <div className={`${KARTA} mb-4`}>
        <header className="px-5 py-4" style={{ background: KOLOR.granat, borderBottom: `4px solid ${KOLOR.zolty}` }}>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-0">
              <h1 className="text-xl font-bold text-white">Dokumenty firmowe</h1>
              <p className="text-xs mt-0.5" style={{ color: "#dfe1f7" }}>Licencje, ubezpieczenia firmy, umowy z dostawcami, certyfikaty — wszystko, co dotyczy firmy, a nie jednego auta.</p>
            </div>
            {canEdit && (
              <>
                <input ref={plikRef} type="file" multiple accept="application/pdf,image/*,.heic,.heif" className="hidden" onChange={wgraj} />
                <button type="button" onClick={() => plikRef.current?.click()} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold" style={{ background: KOLOR.zolty, color: "#1f2156" }}>
                  <Ikona d={I.wgraj} /> Wgraj dokument
                </button>
                <button type="button" onClick={() => setOkno({ nowy: true, pola: pustyDokument() })} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold" style={{ background: "#fff", color: KOLOR.granat }}>
                  <Ikona d={I.plus} /> Dodaj bez pliku
                </button>
              </>
            )}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3">
            <Kafel ile={liczniki.wszystkie} opis="dokumentów" />
            <Kafel ile={liczniki.poTerminie} opis="po terminie" kolor={liczniki.poTerminie ? "#fecaca" : undefined} />
            <Kafel ile={liczniki.do30} opis="termin w ciągu 30 dni" kolor={liczniki.do30 ? KOLOR.zolty : undefined} />
            <Kafel ile={liczniki.do60} opis="termin za 31–60 dni" />
          </div>
        </header>
        {canEdit && (
          <p className="px-5 py-2.5 text-xs" style={{ background: KOLOR.tlo, borderBottom: `1px solid ${KOLOR.ramka}`, color: "#1f2156" }}>
            Wgraj skan, zdjęcie albo PDF — AI rozpozna rodzaj dokumentu i odczyta numer, kontrahenta i daty. Nic nie zapisze się, dopóki nie zatwierdzisz w oknie.
            {czytane > 0 && <b> AI czyta: {czytane} {czytane === 1 ? "plik" : "pliki"}…</b>}
          </p>
        )}
        <div className="p-5">
          <h2 className="text-sm font-bold mb-2" style={{ color: KOLOR.granat }}>Terminy — do załatwienia</h2>
          {pilne.length === 0 ? <p className="text-sm text-gray-600">Żaden dokument nie jest po terminie ani nie wygasa w ciągu 60 dni.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr><th className={TH}>Dokument</th><th className={TH}>Kontrahent</th><th className={TH}>Ważny do</th><th className={TH}>Termin</th></tr></thead>
                <tbody>
                  {pilne.map(({ d, dni }) => (
                    <tr key={d.id} className="border-t border-gray-100">
                      <td className="py-2 pr-3"><span className="font-semibold text-gray-900">{d.label || nazwaRodzaju(d.type)}</span> <span className="text-xs text-gray-500">· {nazwaRodzaju(d.type)}</span></td>
                      <td className="py-2 pr-3 text-gray-700">{kontrahentDokumentu(d) || "—"}</td>
                      <td className="py-2 pr-3 whitespace-nowrap tabular-nums">{fmtData(d.expiryDate)}</td>
                      <td className="py-2"><Znaczek dni={dni} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-gray-500 mt-2">Terminy z tej listy trafiają też do maila „Terminy” (poniedziałki i czwartki o 7:00), gdy do końca zostaje 30 dni albo mniej.</p>
        </div>
      </div>

      <div className={KARTA}>
        <div className="px-5 py-3 flex flex-wrap items-center gap-2" style={{ background: KOLOR.tlo, borderBottom: `1px solid ${KOLOR.ramka}` }}>
          <h2 className="text-sm font-bold mr-2" style={{ color: KOLOR.granat }}>Kartoteka</h2>
          {[["wszystkie", docs.length], ...grupyZLiczba].map(([g, n]) => (
            <button key={g} type="button" onClick={() => setGrupa(g)} aria-pressed={grupa === g} className="px-3 py-1.5 rounded-lg text-xs font-semibold"
              style={grupa === g ? { background: KOLOR.granat, color: "#fff" } : { background: "#fff", color: KOLOR.granat, border: `1px solid ${KOLOR.ramka}` }}>
              {g === "wszystkie" ? "Wszystkie" : g} ({n})
            </button>
          ))}
        </div>
        <div className="p-5">
          {docs.length === 0 && <p className="text-sm text-gray-600">Brak dokumentów. Wgraj pierwszy przyciskiem „Wgraj dokument”.</p>}
          {grupy.map(([g, lista]) => (
            <div key={g} className="mb-4">
              <div className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">{g}</div>
              <ul className="divide-y divide-gray-100 rounded-xl border border-gray-100">
                {lista.map(d => {
                  const dni = dniDoTerminu(d, dzis), auto = autoDokumentu(d);
                  return (
                    <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
                      <span className="flex-shrink-0" style={{ color: KOLOR.granat }}><Ikona d={I.plik} /></span>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold text-gray-900 truncate">{d.label || nazwaRodzaju(d.type)}</div>
                        <div className="text-xs text-gray-600 truncate">
                          {[nazwaRodzaju(d.type), kontrahentDokumentu(d), numerDokumentu(d) && `nr ${numerDokumentu(d)}`, d.coverageStart && `od ${fmtData(d.coverageStart)}`,
                            d.bezterminowo ? "bezterminowo" : d.expiryDate && `ważny do ${fmtData(d.expiryDate)}`, d.okresWypowiedzenia && `wypowiedzenie: ${d.okresWypowiedzenia}`, auto && `auto ${auto}`, d.notes].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                      {dni != null ? <Znaczek dni={dni} /> : <span className="text-xs text-gray-500 px-2">{d.bezterminowo ? "bezterminowo" : "bez terminu"}</span>}
                      {d.fileUrl
                        ? <a href={safeHref ? safeHref(d.fileUrl) : "#"} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs font-medium px-2 py-1.5 rounded-lg hover:bg-gray-100" style={{ color: KOLOR.granat }} aria-label={`Otwórz: ${d.label}`}><Ikona d={I.oko} /> Otwórz</a>
                        : <span className="text-xs text-gray-500 px-2">bez pliku</span>}
                      {canEdit && <button type="button" onClick={() => setOkno({ doc: d, pola: formularzZDokumentu(d) })} aria-label={`Edytuj: ${d.label}`} className="text-gray-500 hover:text-gray-900 p-1.5"><Ikona d={I.olowek} /></button>}
                      {canEdit && <button type="button" onClick={() => onUsun?.(d)} aria-label={`Usuń: ${d.label}`} className="text-gray-500 hover:text-red-700 p-1.5"><Ikona d={I.kosz} /></button>}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      </div>

      {pierwszy && pierwszy.stan !== "czytam" && (
        <OknoDokumentu key={pierwszy.id} pozycja={pierwszy} zostalo={kolejka.length - 1} safeHref={safeHref} onClose={dalej}
          onZapisz={(dane) => onZapiszNowy(dane, pierwszy.plik)} />
      )}
      {okno && !pierwszy && (
        <OknoDokumentu key={okno.doc?.id || "nowy"} pozycja={okno} zostalo={0} safeHref={safeHref} onClose={() => setOkno(null)}
          onZapisz={(dane) => (okno.doc ? onEdytuj(okno.doc, dane) : onZapiszNowy(dane, null))} />
      )}
    </div>
  );
}
