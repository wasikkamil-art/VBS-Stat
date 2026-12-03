// Pracownicy biura — zakładka panelu „Moja firma” (XII.2026). TYLKO ADMIN. Prezentacyjny: zapis przez callbacki.
import { useMemo, useState } from "react";
import { KOLOR, POLE, Ikona, I } from "./czesciKarty";
import KartaPracownika from "./KartaPracownika";
import { umowyPracownika, dokumentyPracownika, ostrzezeniaPracownika } from "../utils/pracownicyDocs";
import { DZIALY, DZIAL, STATUSY_PRACOWNIKA, nazwaPracownika, inicjaly, pustyPracownik, bladPracownika, kontoPracownika, listaPracownikow, licznikiDzialow } from "../utils/pracownicy";

const BIALE = { background: "#fff" };
const KARTA = "bg-white rounded-2xl border border-gray-100 overflow-hidden";
const TH = "py-2 pr-3 text-xs font-semibold text-[#2e3192] uppercase tracking-wider whitespace-nowrap text-left";
const ROLE = { admin: "administrator", dyspozytor: "dyspozytor", podglad: "podgląd", kierowca: "kierowca" };
const KOLORY_AWATARA = ["#2e3192", "#0f766e", "#9a3412", "#6d28d9", "#be123c", "#1d4ed8", "#4d7c0f"];

function OknoPracownika({ p, pozostali, onZapisz, onClose }) {
  const [f, setF] = useState(() => ({ ...pustyPracownik(), ...(p || {}) }));
  const [zapis, setZapis] = useState(false);
  const [blad, setBlad] = useState("");
  const ustaw = (pole) => (e) => setF(x => ({ ...x, [pole]: e.target.value }));
  const zapisz = async (e) => {
    e.preventDefault();
    const b = bladPracownika(f, pozostali);
    setBlad(b);
    if (b) return;
    setZapis(true);
    const ok = await onZapisz(p?.id || null, f);
    setZapis(false);
    if (ok !== false) onClose();
  };
  const tytul = p ? "Edycja pracownika" : "Nowy pracownik";
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center p-0 sm:p-4" style={{ background: "rgba(0,0,0,0.35)" }}>
      <form onSubmit={zapisz} role="dialog" aria-label={tytul} className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col" style={{ maxHeight: "92vh" }}>
        <div className="flex items-center gap-3 px-5 py-4" style={{ background: KOLOR.granat, borderBottom: `4px solid ${KOLOR.zolty}`, borderRadius: "1rem 1rem 0 0" }}>
          <h3 className="flex-1 text-base font-bold text-white">{tytul}</h3>
          <button type="button" onClick={onClose} aria-label="Zamknij" className="w-8 h-8 rounded-lg text-sm" style={{ background: "#fff", color: KOLOR.granat }}>✕</button>
        </div>
        <div className="p-5 overflow-y-auto grid sm:grid-cols-6 gap-2">
          <label className="text-xs text-gray-600 sm:col-span-3">Imię<input type="text" value={f.imie} onChange={ustaw("imie")} className={POLE} style={BIALE} autoComplete="off" /></label>
          <label className="text-xs text-gray-600 sm:col-span-3">Nazwisko<input type="text" value={f.nazwisko} onChange={ustaw("nazwisko")} className={POLE} style={BIALE} autoComplete="off" /></label>
          <label className="text-xs text-gray-600 sm:col-span-3">Dział
            <select value={f.dzial} onChange={ustaw("dzial")} className={POLE} style={BIALE}>{DZIALY.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}</select>
          </label>
          <label className="text-xs text-gray-600 sm:col-span-3">Stanowisko<input type="text" value={f.stanowisko} onChange={ustaw("stanowisko")} className={POLE} style={BIALE} autoComplete="off" placeholder="np. spedytor międzynarodowy" /></label>
          <label className="text-xs text-gray-600 sm:col-span-3">Telefon<input type="tel" value={f.telefon} onChange={ustaw("telefon")} className={POLE} style={BIALE} autoComplete="off" /></label>
          <label className="text-xs text-gray-600 sm:col-span-3">E-mail<input type="email" value={f.email} onChange={ustaw("email")} className={POLE} style={BIALE} autoComplete="off" /></label>
          <label className="text-xs text-gray-600 sm:col-span-3">Status
            <select value={f.status} onChange={ustaw("status")} className={POLE} style={BIALE}>{STATUSY_PRACOWNIKA.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select>
          </label>
          <label className="text-xs text-gray-600 sm:col-span-3">Uwagi<input type="text" value={f.uwagi} onChange={ustaw("uwagi")} className={POLE} style={BIALE} autoComplete="off" /></label>
          <p className="sm:col-span-6 text-xs text-gray-500">Kartoteka nie nadaje dostępu do FleetStat. Konta i uprawnienia ustawia się osobno w „Użytkownicy”.</p>
          {blad && <p role="alert" className="sm:col-span-6 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{blad}</p>}
        </div>
        <div className="flex justify-end gap-2 px-5 py-4 border-t border-gray-100">
          <button type="button" onClick={onClose} className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 bg-gray-100">Anuluj</button>
          <button type="submit" disabled={zapis} className="px-4 py-2 rounded-lg text-sm font-semibold text-white disabled:opacity-60" style={{ background: KOLOR.granat }}>{zapis ? "Zapisuję…" : "Zapisz"}</button>
        </div>
      </form>
    </div>
  );
}

export default function PracownicyPanel({ pracownicy = [], konta = [], docs = [], dzis: dzisZewn, onZapisz, onUstawDzial, onUsun, onZapiszUmowe, onOdczytajUmowe, onZakoncz, onWgrajDokument, onUsunDokument, safeHref }) {
  const dzis = useMemo(() => dzisZewn ?? new Date().setHours(0, 0, 0, 0), [dzisZewn]);
  const [otwartyId, setOtwartyId] = useState(null);
  const otwarty = pracownicy.find(x => x.id === otwartyId) || null;
  const [dzial, setDzial] = useState("wszystkie");
  const [szukaj, setSzukaj] = useState("");
  const [okno, setOkno] = useState(null);   // { p } albo { nowy: true }
  const liczniki = useMemo(() => licznikiDzialow(pracownicy), [pracownicy]);
  const lista = useMemo(() => listaPracownikow(pracownicy, { dzial, szukaj }), [pracownicy, dzial, szukaj]);
  const oknoEdycji = okno && <OknoPracownika key={okno.p?.id || "nowy"} p={okno.p || null} pozostali={pracownicy.filter(x => x.id !== okno.p?.id)} onZapisz={onZapisz} onClose={() => setOkno(null)} />;
  if (otwarty) return (
    <>
      <KartaPracownika p={otwarty} docs={docs} konto={kontoPracownika(otwarty, konta)} dzis={dzis} safeHref={safeHref}
        onWroc={() => setOtwartyId(null)} onEdytuj={(x) => setOkno({ p: x })}
        onZapiszUmowe={onZapiszUmowe} onOdczytajUmowe={onOdczytajUmowe} onZakoncz={onZakoncz} onWgrajDokument={onWgrajDokument} onUsunDokument={onUsunDokument} />
      {oknoEdycji}
    </>
  );
  return (
    <div className={KARTA}>
      <header className="px-5 py-4" style={{ background: KOLOR.granat, borderBottom: `4px solid ${KOLOR.zolty}` }}>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-0">
            <h2 className="text-xl font-bold text-white">Pracownicy biura</h2>
            <p className="text-xs mt-0.5" style={{ color: "#dfe1f7" }}>Osoby spoza kartoteki kierowców, przypisane do działów. Tę listę widzi tylko administrator.</p>
          </div>
          <button type="button" onClick={() => setOkno({ nowy: true })} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-semibold" style={{ background: KOLOR.zolty, color: "#1f2156" }}><Ikona d={I.plus} /> Dodaj pracownika</button>
        </div>
      </header>
      <div className="px-5 py-3 flex flex-wrap items-center gap-2" style={{ background: KOLOR.tlo, borderBottom: `1px solid ${KOLOR.ramka}` }}>
        <input type="search" value={szukaj} onChange={e => setSzukaj(e.target.value)} placeholder="Szukaj pracownika" aria-label="Szukaj pracownika" className="px-3 py-1.5 rounded-lg text-sm bg-white border border-gray-200 mr-2" style={{ minWidth: 220 }} />
        {[{ id: "wszystkie", label: "Wszyscy" }, ...DZIALY].map(d => (
          <button key={d.id} type="button" onClick={() => setDzial(d.id)} aria-pressed={dzial === d.id} className="px-3 py-1.5 rounded-lg text-xs font-semibold"
            style={dzial === d.id ? { background: KOLOR.granat, color: "#fff" } : { background: "#fff", color: KOLOR.granat, border: `1px solid ${KOLOR.ramka}` }}>{d.label} ({liczniki[d.id] || 0})</button>
        ))}
      </div>
      <div className="p-5 overflow-x-auto">
        {pracownicy.length === 0 ? <p className="text-sm text-gray-600">Kartoteka jest pusta. Dodaj pierwszą osobę przyciskiem „Dodaj pracownika”.</p>
          : lista.length === 0 ? <p className="text-sm text-gray-600">Nikt nie pasuje do wybranego działu albo wyszukiwania.</p> : (
          <table className="w-full text-sm">
            <thead><tr><th className={TH}>Imię i nazwisko</th><th className={TH}>Dział</th><th className={TH}>Telefon</th><th className={TH}>E-mail</th><th className={TH}>Umowy i dokumenty</th><th className={TH}>Dostęp do FleetStat</th><th className={TH}><span className="sr-only">Akcje</span></th></tr></thead>
            <tbody>
              {lista.map((p, i) => {
                const konto = kontoPracownika(p, konta), nazwa = nazwaPracownika(p), nieaktywny = p.status === "zakonczony";
                const umowy = umowyPracownika(docs, p.id), ileDok = dokumentyPracownika(docs, p.id).length, ostrz = ostrzezeniaPracownika(p, umowy, dzis)[0];
                return (
                  <tr key={p.id} className="border-t border-gray-100" style={nieaktywny ? { opacity: 0.6 } : undefined}>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-3">
                        <span className="w-9 h-9 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0" style={{ background: KOLORY_AWATARA[i % KOLORY_AWATARA.length] }} aria-hidden="true">{inicjaly(p)}</span>
                        <div className="min-w-0">
                          <button type="button" onClick={() => setOtwartyId(p.id)} className="font-semibold text-gray-900 underline-offset-2 hover:underline text-left">{nazwa}</button>
                          <div className="text-xs text-gray-600">{[p.stanowisko, nieaktywny && "współpraca zakończona", p.uwagi].filter(Boolean).join(" · ") || "—"}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <select value={DZIAL[p.dzial] ? p.dzial : "inne"} onChange={e => onUstawDzial(p, e.target.value)} aria-label={`Dział: ${nazwa}`} className="px-2 py-1.5 rounded-lg text-sm bg-white border border-gray-200">
                        {DZIALY.map(d => <option key={d.id} value={d.id}>{d.label}</option>)}
                      </select>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-gray-800">{p.telefon || "—"}</td>
                    <td className="py-2.5 pr-3 text-gray-800">{p.email || "—"}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap text-xs">
                      <span className="text-gray-800">{umowy.length} {umowy.length === 1 ? "umowa" : "umów"} · {ileDok} dok.</span>
                      {ostrz && <span className="ml-2 font-semibold px-2 py-0.5 rounded-md" style={ostrz.waga === "pilne" ? { background: "#fee2e2", color: "#991b1b" } : { background: "#fef3c7", color: "#92400e" }} title={ostrz.tekst}>{ostrz.waga === "pilne" ? "brak umowy" : "do sprawdzenia"}</span>}
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      {konto
                        ? <span className="text-xs font-semibold px-2 py-1 rounded-md" style={{ background: "#dcfce7", color: "#166534" }}>ma konto · {ROLE[konto.role] || konto.role || "bez roli"}</span>
                        : <span className="text-xs font-medium px-2 py-1 rounded-md" style={{ background: "#f3f4f6", color: "#374151" }}>bez konta</span>}
                    </td>
                    <td className="py-2.5 whitespace-nowrap text-right">
                      <button type="button" onClick={() => setOtwartyId(p.id)} className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-1.5 rounded-lg hover:bg-gray-100" style={{ color: KOLOR.granat }} aria-label={`Podgląd: ${nazwa}`}><Ikona d={I.oko} /> Podgląd</button>
                      <button type="button" onClick={() => setOkno({ p })} aria-label={`Edytuj: ${nazwa}`} className="text-gray-500 hover:text-gray-900 p-1.5"><Ikona d={I.olowek} /></button>
                      <button type="button" onClick={() => onUsun(p)} aria-label={`Usuń: ${nazwa}`} className="text-gray-500 hover:text-red-700 p-1.5"><Ikona d={I.kosz} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="text-xs text-gray-500 mt-3">„Ma konto” pokazuje, czy osoba ma dostęp do FleetStat i w jakiej roli — dopasowanie po e-mailu, a gdy go brak, po imieniu i nazwisku. Dostęp nadaje się w „Użytkownicy”.</p>
      </div>
      {oknoEdycji}
    </div>
  );
}
