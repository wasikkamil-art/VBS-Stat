// Rentowność → Trendy: wykres (pojazdy / metryki / rok do roku) i porównanie dwóch lat.
// Wydzielone z App.jsx (XII.2026, audyt Rentowności). Liczenie: src/utils/rentownosc.js i trendy.js.
import { useEffect, useState } from "react";
import { XAxis, YAxis, Tooltip, ResponsiveContainer, LineChart, Line, CartesianGrid } from "recharts";
import { wartoscFloty, wartoscOkresu, sredniaZDanych } from "../utils/trendy";
import { lataAplikacji, sredniaMiesieczna, stanMiesiaca, sumaKosztow } from "../utils/rentownosc";

const MS = ["Sty","Lut","Mar","Kwi","Maj","Cze","Lip","Sie","Wrz","Paź","Lis","Gru"];

export default function RentownoscTrendy({ vehicles, operacyjne, selYear, getRecord, isSettled }) {
  const METRYKI = [
    { id: "frachty",  label: "Frachty €",      color: "#3b82f6" },
    { id: "koszty",   label: "Koszty €",       color: "#b91c1c" },
    { id: "zysk",     label: "Zysk €",         color: "#15803d" },
    { id: "kmLicznik",label: "KM licznik",     color: "#6d28d9" },
    { id: "paliwoL",  label: "Paliwo L",       color: "#b45309" },
    { id: "spalanie", label: "Spalanie L/100", color: "#06b6d4" },
    { id: "eurKm",    label: "€/km paliwo",     color: "#ec4899" },
    { id: "dni",      label: "Dni w trasie",   color: "#64748b" },
  ];
  const [tVehicles, setTVehicles] = useState([]);
  const [tYears,    setTYears]    = useState([selYear]);
  const [tMetryki,  setTMetryki]  = useState(["frachty","zysk"]);
  const [tMode,     setTMode]     = useState("vehicle");
  // ── Tryb "Rok do roku" (user 2026-09-11) ──
  // hlVid: kliknięte auto zostaje w pełnym kolorze, reszta przygasa (anti-"plątanina kabli").
  // tSumLine: dodatkowa gruba linia Σ = suma zaznaczonych aut (dla metryk stawkowych — średnia,
  // zgodnie z regułą z ZASADY-VBS-STAT: rate agregujemy średnią, nie sumą).
  const [hlVid,     setHlVid]     = useState(null);
  const [tSumLine,  setTSumLine]  = useState(true);
  // isSettled przychodzi z RentownoscTab — jedna definicja na cały moduł.
  useEffect(() => {
    if (vehicles.length && tVehicles.length === 0) setTVehicles([vehicles[0].id]);
  }, [vehicles]);
  const toggleArr = (arr, setArr, val) => setArr(p => p.includes(val) ? p.filter(x=>x!==val) : [...p, val]);
  const getVal = (vid, year, mi, metId) => {
    const stan = stanMiesiaca(year, mi, isSettled(year, mi));
    // Przyszły — null (Recharts pomija punkt). Trwający i nierozliczony — TYLKO frachty: są kompletne
    // od razu, a koszty dopiero po zamknięciu miesiąca.
    if (stan === "przyszly" || (stan !== "zamkniety" && metId !== "frachty")) return null;
    // Single source of truth: getRecord handles all corrections (2025 Excel, 2026 fleet)
    const r = getRecord(vid, year, mi);
    const op = operacyjne.find(o => o.vehicleId===vid && o.year===year && o.month===mi+1);
    // Brak wpisu = null (przerwa na wykresie), zero z wpisu = prawdziwe zero.
    if (metId==="frachty")   return r ? r.frachty : null;
    if (metId==="koszty")    return r ? sumaKosztow(r) : null;
    if (metId==="zysk")      return r ? r.frachty - sumaKosztow(r) : null;
    if (metId==="kmLicznik") return op?.kmLicznik || null;
    if (metId==="paliwoL")   return op?.paliwoL || null;
    // Wskaźniki średnie: brak danych = null (kreska), NIE zero. Zero wchodziło do średniej
    // floty i auta bez kilometrów (archiwum, nowe v7–v9) ją zaniżały (audyt 2026-12, W34).
    if (metId==="spalanie")  return op?.spalanie || null;
    if (metId==="eurKm")     {
      const fuelCost = r?.costs?.paliwo || 0;
      return (op?.kmLicznik && fuelCost) ? parseFloat((fuelCost / op.kmLicznik).toFixed(2)) : null;
    }
    if (metId==="dni")       return op?.dni || null;
    return null;
  };
  const COLORS = ["#3b82f6","#ef4444","#16a34a","#8b5cf6","#f59e0b","#06b6d4","#ec4899","#64748b","#f97316","#0ea5e9"];
  const RATE_IDS = ["spalanie","eurKm"];
  // ── Okno porównania: ostatni ZAMKNIĘTY miesiąc bieżącego roku ──
  // Rok do roku porównujemy tylko w zakresie faktycznie rozliczonym (user 2026-09-11:
  // "w przestrzeni już rozliczonych miesięcy"), inaczej niepełny wrzesień 2026 wyglądałby
  // jak załamanie względem pełnego września 2025. Ta sama zasada co w scorecardzie YoY niżej.
  const _nowY = new Date().getFullYear(), _nowM = new Date().getMonth();
  // Okno kończy się na ostatnim ROZLICZONYM miesiącu (nie na ostatnim kalendarzowym) —
  // dla metryk kosztowych. Frachty są kompletne wcześniej, więc dla nich wystarczy kalendarz.
  const _metIsFrachty = (tMetryki[0] || "frachty") === "frachty";
  const closedMi = (() => {
    if (!tYears.includes(_nowY)) return 12;
    if (_metIsFrachty) return _nowM;
    let last = 0;
    for (let mi = 0; mi < _nowM; mi++) if (isSettled(_nowY, mi)) last = mi + 1;
    return last;
  })();
  const series = [];
  if (tMode === "yoy") {
    // KOLOR = AUTO, STYL = ROK (pomysł usera 2026-09-11): auto zostaje jednym obiektem
    // wizualnym niosącym 2-3 lata, zamiast rozpadać się na osobne kolory per rok.
    //   • rok bieżący  → pełna, gruba linia
    //   • rok starszy  → ten sam kolor, cieńszy i półprzezroczysty (CIĄGŁY)
    //   • poza oknem   → PRZERYWANY (osobne znaczenie niż "starszy rok", patrz tail niżej)
    const met = tMetryki[0] || "frachty";
    const isRate = RATE_IDS.includes(met);
    // Bez zaznaczonego auta rysujemy SAMO Σ z całej floty. Wcześniej leciał fallback na
    // pierwszy pojazd — user klikał "Σ Razem", a dostawał WGM 0475M i jego 124 € za czerwiec
    // zamiast 2 904 € floty (zgłoszone 2026-09-11).
    const vids = tVehicles.filter(Boolean);
    const sumVids = (vids.length ? vids : vehicles.map(v=>v.id)).filter(Boolean);
    const yearsAsc = [...tYears].sort();
    const newestYr = yearsAsc[yearsAsc.length-1];
    // Gdy rysujemy JEDNĄ encję (jedno auto albo samo Σ), kolor nie jest zajęty przez auto —
    // więc niech koduje ROK, a linie mają równą grubość (user 2026-09-11: "w totalu powinna
    // być takiej samej grubości tylko inny kolor"). Przy wielu autach wracamy do
    // kolor = auto / grubość = rok, bo inaczej nie da się rozróżnić pojazdów.
    const singleEntity = vids.length <= 1;
    const sumOnly = vids.length === 0;   // na wykresie jest WYŁĄCZNIE linia zbiorcza
    const YEAR_COLORS = { 0:"#3b82f6", 1:"#94a3b8", 2:"#c4b5fd" };  // najnowszy → najstarszy
    // Σ na tle aut musi się wyróżniać (czarna), ale gdy jest sama — czarne byłyby OBA lata
    // i nie dałoby się ich rozróżnić. Wtedy Σ przejmuje paletę roczną.
    const SUM_YEAR_COLORS = { 0:"#0f172a", 1:"#94a3b8", 2:"#c4b5fd" };
    const mkSeries = (label, color, vid, year, rawPts) => {
      const isNewest = year === newestYr;
      // Rozbicie na dwa odcinki: w oknie porównania (pełny) + ogon poza oknem (przerywany).
      // Recharts nie zmienia stylu w połowie linii, więc to muszą być dwie serie.
      // Punkt styku (closedMi-1) należy do OBU, żeby linia nie miała dziury.
      const inWin = rawPts.map((v,mi) => mi < closedMi ? v : null);
      const hasTail = closedMi < 12 && rawPts.some((v,mi) => mi >= closedMi && v !== null);
      const yIdx = yearsAsc.length - 1 - yearsAsc.indexOf(year);   // 0 = najnowszy
      const col = vid === "__SUM__"
        ? (sumOnly ? (SUM_YEAR_COLORS[yIdx] || "#cbd5e1") : color)
        : (singleEntity ? (YEAR_COLORS[yIdx] || "#cbd5e1") : color);
      series.push({ label, color: col, pts: inWin, vid, year, met, isNewest, kind: "main", singleEntity, sumOnly });
      if (hasTail) {
        const tail = rawPts.map((v,mi) => mi >= closedMi-1 ? v : null);
        series.push({ label: `${label} (poza oknem)`, color: col, pts: tail, vid, year, met, isNewest, kind: "tail", singleEntity, sumOnly });
      }
    };
    vids.forEach((vid, i) => {
      const veh = vehicles.find(v=>v.id===vid);
      const color = COLORS[i % COLORS.length];
      yearsAsc.forEach(year => {
        const pts = Array.from({length:12}, (_,mi) => getVal(vid, year, mi, met));
        mkSeries(`${veh?.plate||vid} ${year}`, color, vid, year, pts);
      });
    });
    // Linia zbiorcza Σ — suma zaznaczonych aut, a przy pustym zaznaczeniu CAŁEJ floty
    // (rate: średnia, nie suma — reguła z ZASADY-VBS-STAT).
    if (tSumLine && sumVids.length > 1) {
      yearsAsc.forEach(year => {
        const pts = Array.from({length:12}, (_,mi) => {
          const vals = sumVids.map(vid => getVal(vid, year, mi, met)).filter(v => v !== null);
          if (!vals.length) return null;
          const sum = vals.reduce((a,b)=>a+b,0);
          return isRate ? parseFloat((sum/vals.length).toFixed(2)) : sum;
        });
        mkSeries(`${vids.length ? "Σ Razem" : "Σ Flota"} ${year}`, "#0f172a", "__SUM__", year, pts);
      });
    }
  } else if (tMode === "vehicle") {
    const met = tMetryki[0] || "frachty";
    tVehicles.forEach((vid, i) => {
      const veh = vehicles.find(v=>v.id===vid);
      tYears.forEach((year, j) => {
        const pts = Array.from({length:12}, (_,mi) => getVal(vid, year, mi, met));
        series.push({ label: `${veh?.plate||vid} ${year}`, color: COLORS[(i*tYears.length+j)%COLORS.length], pts, year, met });
      });
    });
  } else {
    // Agreguj po WSZYSTKICH zaznaczonych pojazdach (flota): suma, a dla metryk stawkowych średnia.
    // Wcześniej brało tylko tVehicles[0] → gdy pierwsze auto nie miało danych w miesiącu (np. v1 sty-mar 2025),
    // wychodziły kreski mimo że reszta floty miała dane.
    const vids = (tVehicles.length ? tVehicles : [vehicles[0]?.id]).filter(Boolean);
    const RATE = ["spalanie","eurKm"];
    const isFleet = vids.length > 1;
    tYears.forEach((year, j) => {
      tMetryki.forEach((met, i) => {
        const metDef = METRYKI.find(m=>m.id===met);
        const isRate = RATE.includes(met);
        const pts = Array.from({length:12}, (_,mi) => {
          const vals = vids.map(vid => getVal(vid, year, mi, met)).filter(v => v !== null);
          if (!vals.length) return null;
          const sum = vals.reduce((s,v)=>s+v,0);
          return isRate ? parseFloat((sum/vals.length).toFixed(2)) : sum;
        });
        series.push({ label: `${metDef?.label} ${year}${isFleet?" (flota)":""}`, color: COLORS[(i*tYears.length+j)%COLORS.length], pts, year, met });
      });
    });
  }
  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-gray-100 px-5 py-4 space-y-3">
        <div className="flex gap-2 items-center flex-wrap">
          <span className="text-xs text-gray-500 w-20">Tryb:</span>
          {[["vehicle","Porównaj pojazdy"],["metric","Porównaj metryki"],["yoy","Rok do roku"]].map(([m,l])=>(
            <button key={m} onClick={()=>{
              setTMode(m);
              // Wejście w "Rok do roku" z jednym zaznaczonym rokiem nie pokazywałoby
              // żadnego porównania — dobieramy poprzedni rok automatycznie.
              if (m==="yoy") setTYears(ys => ys.length===1 ? [ys[0]-1, ys[0]].sort() : ys);
              setHlVid(null);
            }}
              className={"px-3 py-1 rounded-lg text-xs font-medium transition-all "+(tMode===m?"bg-blue-500 text-white":"bg-gray-100 text-gray-500 hover:bg-gray-200")}>{l}</button>
          ))}
          {tMode==="yoy" && (
            <button onClick={()=>setTSumLine(v=>!v)}
              title="Gruba ciemna linia = suma zaznaczonych aut (dla spalania i €/km — średnia)"
              className={"px-3 py-1 rounded-lg text-xs font-medium transition-all ml-2 "+(tSumLine?"bg-slate-800 text-white":"bg-gray-100 text-gray-500 hover:bg-gray-200")}>
              Σ Razem
            </button>
          )}
          {tMode==="yoy" && closedMi < 12 && (
            <span className="text-[11px] text-gray-500 ml-1">
              porównanie Sty–{MS[closedMi-1]} (miesiące rozliczone)
            </span>
          )}
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          <span className="text-xs text-gray-500 w-20">Rok:</span>
          {lataAplikacji().map(y=>(
            <button key={y} onClick={()=>toggleArr(tYears,setTYears,y)}
              className={"px-3 py-1 rounded-lg text-xs font-medium transition-all "+(tYears.includes(y)?"bg-blue-500 text-white":"bg-gray-100 text-gray-500 hover:bg-gray-200")}>{y}</button>
          ))}
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          <span className="text-xs text-gray-500 w-20">Pojazd:</span>
          {vehicles.map(v=>(
            <button key={v.id} onClick={()=>tMode==="metric"?setTVehicles([v.id]):toggleArr(tVehicles,setTVehicles,v.id)}
              className={"px-3 py-1 rounded-lg text-xs font-medium transition-all "+(tVehicles.includes(v.id)?"bg-indigo-500 text-white":"bg-gray-100 text-gray-500 hover:bg-gray-200")}>{v.plate}</button>
          ))}
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          <span className="text-xs text-gray-500 w-20">Metryka:</span>
          {METRYKI.map(m=>(
            <button key={m.id} onClick={()=>tMode==="metric"?toggleArr(tMetryki,setTMetryki,m.id):setTMetryki([m.id])}
              className={"px-3 py-1 rounded-lg text-xs font-medium transition-all "+(tMetryki.includes(m.id)?"text-white":"bg-gray-100 text-gray-500 hover:bg-gray-200")}
              style={tMetryki.includes(m.id)?{background:m.color}:{}}>{m.label}</button>
          ))}
        </div>
      </div>
      <div className="bg-white rounded-2xl border border-gray-100 px-5 py-4">
        <div className="flex gap-3 flex-wrap mb-3 items-center">
          {tMode==="yoy" ? (() => {
            // Jedna pozycja na AUTO (nie na serię) — auto niesie 2-3 lata w jednym kolorze.
            // Klik = podświetlenie: wybrane auto zostaje, reszta przygasa. To jest odpowiedź
            // na "plątaninę kabli" przy wielu autach (user 2026-09-11).
            const seen = new Map();
            const sumOnlyView = series.length > 0 && series.every(s => s.vid === "__SUM__");
            if (sumOnlyView) {
              // Sam agregat — legenda musi rozróżniać LATA, bo to one niosą kolor.
              const byYear = new Map();
              series.forEach(s => { if (s.kind==="main" && !byYear.has(s.year)) byYear.set(s.year, s); });
              return [...byYear.entries()].sort((a,b)=>b[0]-a[0]).map(([yr,s]) => (
                <span key={yr} className="flex items-center gap-1.5 px-2 py-1">
                  <span className="rounded-full flex-shrink-0" style={{background:s.color, width:12, height:12}}/>
                  <span className={"text-xs "+(s.isNewest?"font-semibold text-slate-800":"text-gray-500")}>
                    {s.label.replace(/^Σ \S+ /, "")} · {s.label.replace(/ \d{4}$/,"")}
                  </span>
                </span>
              ));
            }
            const oneEntity = series.some(s => s.singleEntity && s.vid !== "__SUM__");
            if (oneEntity) {
              // Kolor koduje rok → legenda wymienia lata, nie pojazdy.
              const byYear = new Map();
              series.forEach(s => { if (s.kind==="main" && s.vid!=="__SUM__" && !byYear.has(s.year)) byYear.set(s.year, s); });
              const sumS = series.find(s => s.kind==="main" && s.vid==="__SUM__");
              return [...[...byYear.entries()].sort((a,b)=>b[0]-a[0]).map(([yr,s]) => (
                <span key={yr} className="flex items-center gap-1.5 px-2 py-1">
                  <span className="rounded-full flex-shrink-0" style={{background:s.color, width:12, height:12}}/>
                  <span className="text-xs text-gray-600">{yr}</span>
                </span>
              )), ...(sumS ? [(
                <span key="sum" className="flex items-center gap-1.5 px-2 py-1">
                  <span className="rounded-full flex-shrink-0" style={{background:"#0f172a", width:14, height:14}}/>
                  <span className="text-xs font-semibold text-slate-800">{sumS.label.replace(/ \d{4}$/,"")} (prawa oś)</span>
                </span>
              )] : [])];
            }
            series.forEach(s => { if (s.kind==="main" && !seen.has(s.vid)) seen.set(s.vid, s); });
            return [...seen.values()].map(s => {
              const dim = hlVid && hlVid !== s.vid;
              const isSum = s.vid === "__SUM__";
              return (
                <button key={s.vid} onClick={()=>setHlVid(h => h===s.vid ? null : s.vid)}
                  title={dim ? "Kliknij, żeby podświetlić" : "Kliknij, żeby wyróżnić to auto"}
                  className={"flex items-center gap-1.5 px-2 py-1 rounded-lg transition-all "+(hlVid===s.vid?"bg-gray-100":"hover:bg-gray-50")}
                  style={{opacity: dim ? 0.35 : 1}}>
                  <div className="rounded-full flex-shrink-0" style={{background:s.color, width:isSum?14:12, height:isSum?14:12}}/>
                  <span className={"text-xs "+(isSum?"font-semibold text-slate-800":"text-gray-600")}>
                    {s.label.replace(/ \d{4}$/, "")}
                  </span>
                </button>
              );
            });
          })() : series.map((s,i)=>(
            <div key={i} className="flex items-center gap-1.5">
              <div className="w-3 h-3 rounded-full flex-shrink-0" style={{background:s.color}}/>
              <span className="text-xs text-gray-600">{s.label}</span>
            </div>
          ))}
          {tMode==="yoy" && (
            <span className="text-[11px] text-gray-500 ml-auto">
              {tVehicles.length <= 1
                ? "kolor = rok · przerywana = poza oknem porównania"
                : `gruba = ${[...tYears].sort().slice(-1)[0]} · cienka = lata wcześniejsze · przerywana = poza oknem`}
            </span>
          )}
        </div>
        {(() => {
          // Jeden wiersz tabeli = JEDNA metryka w jednym roku. Wcześniej grupowaliśmy tylko po roku, więc
          // „Porównaj metryki" dodawało do siebie np. frachty i zysk (audyt 2026-12-17).
          // Metryki stawkowe (spalanie, €/km) → średnia, reszta → suma.
          const wieleMetryk = tMode === "metric" && tMetryki.length > 1;
          const grupy = new Map();
          series.forEach(s => {
            // Ogon leży poza oknem porównania — nigdy nie wchodzi do sum.
            // Σ pomijamy tylko wtedy, gdy na wykresie są też auta (inaczej wiersz roku
            // liczyłby te same dane dwa razy). Gdy Σ jest jedyną serią, to ONA jest treścią tabeli.
            if (s.kind === "tail") return;
            if (s.vid === "__SUM__" && !s.sumOnly) return;
            const key = `${s.met}|${s.year}`;
            if (!grupy.has(key)) grupy.set(key, { key, met: s.met, year: s.year, isRate: RATE_IDS.includes(s.met), color: s.color, serie: [] });
            grupy.get(key).serie.push(s.pts);
          });
          const wiersze = [...grupy.values()].map(g => ({
            ...g,
            // null = żadne auto nie ma danych w tym miesiącu
            vals: MS.map((_, mi) => {
              const v = g.serie.map(p => p[mi]).filter(x => x !== null && x !== undefined);
              return v.length ? wartoscFloty(v, g.isRate) : null;
            }),
          })).sort((a, b) => tMetryki.indexOf(a.met) - tMetryki.indexOf(b.met) || b.year - a.year);
          // Δ dla DWÓCH NAJNOWSZYCH wybranych lat, tylko gdy na tapecie jest jedna metryka.
          const isRate = !wieleMetryk && RATE_IDS.includes(tMetryki[0]);
          const [wCur, wPrev] = wieleMetryk ? [] : wiersze;
          const hasDiff = !!(wCur && wPrev);
          const ROK_KOLOR = ["#3b82f6", "#64748b", "#8b5cf6"], ROK_TLO = ["#eff6ff", "#f8fafc", "#faf5ff"];   // od najnowszego
          const fmtTk = (v, rate) => {
            if (v === null || v === undefined || v === 0) return "—";
            const abs = Math.abs(v);
            if (abs >= 1000) return (v/1000).toFixed(1) + "k";
            return rate ? v.toFixed(abs < 1 ? 2 : 1) : String(Math.round(v));
          };
          // Marginesy wykresu — muszą pasować do tabeli pod spodem
          const CHART_LEFT = 55; // margin.left(10) + YAxis width(45)
          const TOTAL_COL = 80;  // szerokość kolumny total po prawej
          // margin.right wykresu = TOTAL_COL → tabela repeat(12,1fr) + TOTAL_COL px pasuje idealnie

          const showTable = wiersze.length > 0;
          const lataMalejaco = [...new Set(wiersze.map(w => w.year))].sort((a, b) => b - a);
          return (
            <div>
              {/* ── WYKRES ── */}
              <ResponsiveContainer width="100%" height={270}>
                <LineChart margin={{top:10,right:TOTAL_COL,left:10,bottom:8}}
                  data={MS.map((m,mi)=>({name:m,...Object.fromEntries(series.map((s,si)=>[si,s.pts[mi]??null]))}))}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false}/>
                  <XAxis dataKey="name" scale="band" tick={false} height={4} axisLine={false} tickLine={false} padding={{left:0,right:0}}/>
                  <YAxis yAxisId="left" tick={{fontSize:10,fill:"#94a3b8"}} axisLine={false} tickLine={false} width={45}
                    tickFormatter={v=>v>=1000?(v/1000).toFixed(1)+"k":v}/>
                  {/* Σ na WŁASNEJ osi (prawa) — suma aut jest o rząd wielkości wyżej niż
                      pojedyncze auto i na wspólnej skali spłaszczała je do płaskiej kreski
                      przy dolnej krawędzi (zweryfikowane na podglądzie 2026-09-11). */}
                  {tMode==="yoy" && tSumLine && series.some(s=>s.vid==="__SUM__" && !s.sumOnly) && (
                    <YAxis yAxisId="sum" orientation="right" tick={{fontSize:10,fill:"#475569"}}
                      axisLine={false} tickLine={false} width={52}
                      tickFormatter={v=>v>=1000?(v/1000).toFixed(1)+"k":v}/>
                  )}
                  <Tooltip formatter={(v,n)=>{
                      const rate = RATE_IDS.includes(series[n]?.met);
                      return [Math.abs(v)>=1000 ? (v/1000).toFixed(1)+"k" : rate ? v?.toFixed(v<1?2:1) : v?.toFixed(0), series[n]?.label||n];
                    }}
                    contentStyle={{fontSize:12,borderRadius:8,border:"1px solid #e2e8f0"}}
                    cursor={false}/>
                  {series.map((s,si)=>{
                    if (tMode !== "yoy") return (
                      <Line key={si} yAxisId="left" type="monotone" dataKey={si} stroke={s.color} strokeWidth={2.5}
                        dot={{r:3.5,fill:s.color,strokeWidth:2,stroke:"white"}}
                        activeDot={{r:5}} connectNulls={false}/>
                    );
                    // Rok do roku: kolor niesie AUTO, a rok/okno kodujemy grubością, przezroczystością
                    // i kreskowaniem — dzięki temu 3 auta × 2 lata czyta się jako 3 obiekty, nie 6 linii.
                    const isSum = s.vid === "__SUM__";
                    const dimmed = hlVid && hlVid !== s.vid;
                    // Im więcej aut na wykresie, tym mocniej gasimy starsze lata — przy 6 autach
                    // × 3 lata widok bez podświetlenia robi się nieczytelny (sprawdzone na
                    // podglądzie 2026-09-11). Kliknięcie auta w legendzie i tak wygrywa.
                    const dense = tVehicles.length >= 4 && tYears.length >= 3;
                    // Gdy rok jest kodowany KOLOREM (jedna encja), grubość i krycie zostają
                    // równe — inaczej starszy rok wyglądałby na "mniej ważny", a to jest
                    // pełnoprawna druga strona porównania.
                    let baseOp = s.singleEntity ? 1 : (s.isNewest ? 1 : (dense ? 0.25 : 0.45));
                    if (s.kind === "tail") baseOp *= 0.55;
                    const op = dimmed ? baseOp * 0.15 : baseOp;      // nie-podświetlone auto przygasa
                    let w = s.singleEntity ? (isSum ? 3.5 : 3)
                                           : (isSum ? (s.isNewest ? 4 : 2.5) : (s.isNewest ? 3 : 1.8));
                    // Ogon to kontekst, nie treść — ma być cieńszy i bledszy od linii w oknie,
                    // inaczej kropkowana gruba krecha przeciąga na siebie cały wykres.
                    if (s.kind === "tail") w = Math.max(1.4, w * 0.55);
                    return (
                      <Line key={si} yAxisId={isSum && !s.sumOnly ? "sum" : "left"} type="monotone" dataKey={si} stroke={s.color}
                        strokeWidth={w} strokeOpacity={op}
                        strokeDasharray={s.kind==="tail" ? "4 5" : undefined}
                        dot={dimmed || s.kind==="tail" || (!s.singleEntity && !s.isNewest) ? false
                          : {r: isSum?4:3.5, fill:s.color, strokeWidth:2, stroke:"white"}}
                        activeDot={dimmed ? false : {r:5}} connectNulls={false}/>
                    );
                  })}
                </LineChart>
              </ResponsiveContainer>

              {/* ── TABELA POD WYKRESEM — wariant C ── */}
              {/* Nazwy miesięcy jako pierwszy wiersz tabeli — idealnie wyrównane z danymi */}
              {showTable && (
                <div style={{marginLeft:CHART_LEFT, fontSize:11}}>

                  {/* Nagłówek miesięcy */}
                  <div style={{display:"grid", gridTemplateColumns:`repeat(12,1fr) ${TOTAL_COL}px`,
                    textAlign:"center", padding:"2px 0 4px"}}>
                    {MS.map(m=><div key={m} style={{fontSize:11,color: "#94a3b8",fontWeight:500}}>{m}</div>)}
                    <div/>
                  </div>

                  {/* Wiersze: jedna metryka w jednym roku, najnowszy rok pierwszy */}
                  {wiersze.map(w=>{
                    const nrRoku = lataMalejaco.indexOf(w.year);
                    const isCur = nrRoku === 0;
                    const metDef = METRYKI.find(m=>m.id===w.met);
                    const col = wieleMetryk ? w.color : (ROK_KOLOR[nrRoku] || "#64748b");
                    const bg = ROK_TLO[nrRoku] || "#f8fafc";
                    // Średnia z miesięcy z danymi (nie z 12). Miesiąc na minusie to też dane.
                    const sr = sredniaMiesieczna(w.vals);
                    const yrTotal = w.isRate ? (sr?.srednia ?? 0) : w.vals.reduce((s,v)=>s+(v||0),0);
                    return (
                      <div key={w.key} style={{background:bg, borderRadius:6, padding:"4px 0", marginTop:2}}>
                        {wieleMetryk && <div style={{color:col, fontSize:10, fontWeight:600, padding:"0 8px 2px"}}>{metDef?.label} · {w.year}</div>}
                        <div style={{display:"grid", gridTemplateColumns:`repeat(12,1fr) ${TOTAL_COL}px`, textAlign:"center", alignItems:"center"}}>
                        {w.vals.map((v,mi)=>(
                            <div key={mi} style={{color: !v?"#d1d5db":col, fontWeight:isCur?700:400, fontSize:11}}>
                              {fmtTk(v, w.isRate)}
                            </div>
                        ))}
                        <div style={{paddingLeft:8,paddingRight:4,color: col,fontSize:10,whiteSpace:"nowrap",
                          borderLeft:"1px solid "+(isCur?"#dbeafe":"#e5e7eb"), lineHeight:1.25}}>
                          <div style={{fontWeight:700}}>{w.year}{w.isRate?" ⌀":""}: {fmtTk(yrTotal, w.isRate)}</div>
                          {!w.isRate && sr && (
                            <div style={{fontWeight:400, opacity:.7, fontSize:9}}
                              title={`Średnia na miesiąc — ${Math.round(yrTotal)} ÷ ${sr.miesiecy} ${sr.miesiecy===1?"miesiąc":"mies."} z danymi`}>
                              ⌀ {fmtTk(sr.srednia)}/mc
                            </div>
                          )}
                        </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* Wiersz Δ — dwa najnowsze wybrane lata (etykieta mówi które) */}
                  {hasDiff && (()=>{
                    // Porównujemy tylko miesiące, które nowszy rok JUŻ MA — inaczej grudzień i inne
                    // brakujące miesiące wyglądałyby jak spadek o całą kwotę z zeszłego roku.
                    const prevVals = wPrev.vals.map((v,mi)=> wCur.vals[mi]===null ? null : v);
                    const licz = (vals) => isRate ? (sredniaZDanych(vals) ?? 0) : vals.reduce((s,v)=>s+(v||0),0);
                    const basePrev = licz(prevVals);
                    const totalDiff = licz(wCur.vals) - basePrev;
                    // Procent obok kwoty — sama różnica nie mówi, czy to dużo (user 2026-09-11).
                    const pct = basePrev ? (totalDiff / Math.abs(basePrev)) * 100 : null;
                    const totalC = totalDiff>0?"#15803d":totalDiff<0?"#dc2626":"#6b7280";
                    return (
                      <div style={{display:"grid", gridTemplateColumns:`repeat(12,1fr) ${TOTAL_COL}px`,
                        borderTop:"1px solid #e5e7eb", marginTop:4, paddingTop:4, textAlign:"center", alignItems:"center",
                        position:"relative"}}
                        title={`Różnica ${wCur.year} − ${wPrev.year}, miesiące z danymi w ${wCur.year}`}>
                        {MS.map((_,mi)=>{
                          const d = wCur.vals[mi]===null ? 0 : (wCur.vals[mi]||0)-(prevVals[mi]||0);
                          const c = d===0?"#6b7280":d>0?"#15803d":"#dc2626";
                          return (
                            <div key={mi} style={{fontWeight:700,fontSize:10,color: c}}>
                              {d===0?"—":(d>0?"+":"")+fmtTk(d, isRate)}
                            </div>
                          );
                        })}
                        <div style={{paddingLeft:8,paddingRight:4,fontWeight:700,color: totalC,fontSize:10,whiteSpace:"nowrap",
                          borderLeft:"1px solid #e5e7eb"}}>
                          Δ: {totalDiff>0?"+":""}{fmtTk(totalDiff, isRate)}
                          {pct !== null && (
                            <span style={{fontSize:9,opacity:.75,marginLeft:3}}>
                              ({pct>0?"+":""}{Math.abs(pct)>=100?pct.toFixed(0):pct.toFixed(1)}%)
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          );
        })()}
      </div>

      <PorownanieLat vehicles={vehicles} operacyjne={operacyjne} getRecord={getRecord} isSettled={isSettled} />
    </div>
  );
}

// Porównanie rok do roku (miesiące, kwartały, półrocza, rok) — osobny komponent, bo ma własne useState.
function PorownanieLat({ vehicles, operacyjne, getRecord, isSettled }) {
  // lowerIsBetter: metryki, gdzie spadek = sukces (koszty, spalanie, paliwo) — odwraca kolory.
  const opM = (vid,y,mi) => operacyjne.find(o=>o.vehicleId===vid&&o.year===y&&o.month===mi+1);
  const METRICS = [
    { id:"frachty",  label:"Frachty €",      lowerIsBetter:false, fn:(vid,y,mi)=>getRecord(vid,y,mi)?.frachty||0 },
    { id:"koszty",   label:"Koszty €",       lowerIsBetter:true,  fn:(vid,y,mi)=>sumaKosztow(getRecord(vid,y,mi)) },
    { id:"zysk",     label:"Zysk €",         lowerIsBetter:false, fn:(vid,y,mi)=>{ const r=getRecord(vid,y,mi); return (r?.frachty||0)-sumaKosztow(r); } },
    { id:"km",       label:"KM licznik",     lowerIsBetter:false, fn:(vid,y,mi)=>opM(vid,y,mi)?.kmLicznik||0 },
    { id:"paliwo",   label:"Paliwo L",       lowerIsBetter:true,  fn:(vid,y,mi)=>opM(vid,y,mi)?.paliwoL||0 },
    { id:"spalanie", label:"Spalanie L/100", lowerIsBetter:true,  fn:(vid,y,mi)=>opM(vid,y,mi)?.spalanie||0 },
    { id:"eurkm",    label:"€/km paliwo",     lowerIsBetter:true,  fn:(vid,y,mi)=>{ const km=opM(vid,y,mi)?.kmLicznik; const fc=getRecord(vid,y,mi)?.costs?.paliwo||0; return (km&&fc)?parseFloat((fc/km).toFixed(2)):0; } },
    { id:"dni",      label:"Dni w trasie",   lowerIsBetter:false, fn:(vid,y,mi)=>opM(vid,y,mi)?.dni||0 },
  ];
  // Helper: "good" change (sukces) wymaga: lowerIsBetter=true → pct<=0; false → pct>=0
  const isGoodChange = (pct, lib) => lib ? pct <= 0 : pct >= 0;
  // Helper: "good" trend dla miesięcznego bar (v26 vs v25): lowerIsBetter → v26<=v25 OK
  const isGoodTrend = (v26, v25, lib) => lib ? v26 <= v25 : v26 >= v25;
  const [yoyMode, setYoyMode] = useState("flota");
  const [yoyMet, setYoyMet] = useState("frachty");
  const [yoyCumul, setYoyCumul] = useState(false);   // narastająco (suma running total)
  const met = METRICS.find(m=>m.id===yoyMet);
  const isRateMet = ["spalanie","eurkm"].includes(yoyMet);
  // Narastająco: suma od stycznia do danego miesiąca (średnia narastająca dla metryk stawkowych).
  // upto != null → licz tylko do tego indeksu (2026 = zamknięte miesiące), dalej null (linia się urywa).
  const cumulate = (vals, upto) => {
    const out = Array(12).fill(null);
    let sum = 0, cnt = 0;
    for (let mi = 0; mi < 12; mi++) {
      if (upto != null && mi >= upto) break;
      sum += (vals[mi] || 0);
      if (vals[mi]) cnt++;
      out[mi] = isRateMet ? (cnt ? parseFloat((sum / cnt).toFixed(2)) : 0) : sum;
    }
    return out;
  };
  // Miesiąc trwający i nierozliczony pokazuje TYLKO frachty. Wcześniej wchodziły tu same koszty stałe
  // i tabela pokazywała kilka tysięcy euro „straty" za miesiąc, który jeszcze trwa (audyt 2026-12-17).
  const wazny = (y, mi) => { const st = stanMiesiaca(y, mi, isSettled(y, mi)); return st === "zamkniety" || (yoyMet === "frachty" && st !== "przyszly"); };
  // Flota: suma, a dla spalania i €/km — średnia z aut z danymi (było: suma, czyli „112 L/100").
  const getFlotaVal = (y, mi) => wazny(y, mi) ? wartoscFloty(vehicles.map(v => met.fn(v.id, y, mi)), isRateMet) : null;
  // Jednostka wg wskaźnika — wcześniej „€" stało przy kilometrach, litrach i dniach.
  const JEDN = { frachty:" €", koszty:" €", zysk:" €", km:" km", paliwo:" L", spalanie:" L/100", eurkm:" €/km", dni:" dni" }[yoyMet] || "";
  const getVehVal   = (vid, y, mi) => wazny(y, mi) ? met.fn(vid, y, mi) : null;
  const fmtV = (v) => !v ? "—" : yoyMet==="eurkm" ? v.toFixed(2) : Math.abs(v)>=1000?(v/1000).toFixed(1)+"k" : v.toFixed(v<10&&v>-10?1:0);
  const fmtFull = (v) => !v ? "—" : v.toLocaleString("pl-PL",{maximumFractionDigits: yoyMet==="eurkm" ? 2 : yoyMet==="spalanie" ? 1 : 0});
  // Apples-to-apples compare 2026 vs 2025 — tylko miesiące zamknięte w 2026
  // User 2026-05-13: porównujemy tylko zamknięte okresy żeby nie wyciągać błędnych
  // wniosków z niepełnych miesięcy/kwartałów. compareMaxMi = bieżący month index
  // (0-indexed) — dla maja 2026 = 4 → compare zakres = Sty-Kwi (mi 0..3).
  const _now = new Date();
  // Do ostatniego ROZLICZONEGO miesiąca (user 2026-09-11) — nie do ostatniego
  // kalendarzowego. Frachty są kompletne od razu, więc dla nich wystarcza kalendarz.
  // Przy okazji: było `=== 2026` na sztywno, co w 2027 dawałoby compareMaxMi=12
  // i porównanie pełnego roku z niepełnym.
  const _curY = _now.getFullYear(), _curM = _now.getMonth();
  const maxMiDla = (y) => {
    const granica = y < _curY ? 12 : _curM;
    if (yoyMet === "frachty") return granica;
    let last = 0;
    for (let mi = 0; mi < granica; mi++) if (isSettled(y, mi)) last = mi + 1;
    return last;
  };
  // Porównywane lata wynikają z kalendarza — było „2025 vs 2026" na sztywno, więc od stycznia
  // 2027 tabela pokazywałaby wciąż te same dwa lata z oknem liczonym dla 2027. Dopóki bieżący
  // rok nie ma żadnego rozliczonego miesiąca, pokazujemy dwa poprzednie.
  const yB = maxMiDla(_curY) > 0 ? _curY : _curY - 1;
  const yA = yB - 1;
  const compareMaxMi = maxMiDla(yB);
  // Sum tylko miesięcy w zakresie [startMi, endMi) AND zamkniętych
  // Dla spalania i €/km to ŚREDNIA z miesięcy z danymi, nie suma (src/utils/trendy.js).
  const sumClosed = (vals, startMi=0, endMi=12) => wartoscOkresu(vals, startMi, Math.min(endMi, compareMaxMi), isRateMet);
  // Ile zamkniętych miesięcy w zakresie [startMi, endMi)
  const closedInRange = (startMi, endMi) => Math.max(0, Math.min(endMi, compareMaxMi) - startMi);
  const rows = yoyMode==="flota"
    ? [{ label:"Flota total", vals25: MS.map((_,mi)=>getFlotaVal(yA,mi)), vals26: MS.map((_,mi)=>getFlotaVal(yB,mi)) }]
    : vehicles.map(v=>({ label:v.plate, vals25: MS.map((_,mi)=>getVehVal(v.id,yA,mi)), vals26: MS.map((_,mi)=>getVehVal(v.id,yB,mi)) }));
  return (
    <div className="bg-white rounded-2xl border border-gray-100 px-5 py-4">
      {/* Header + toggles */}
      <div className="flex gap-3 items-center flex-wrap mb-4">
        <span className="text-sm font-semibold text-gray-700">Porównanie Y2Y</span>
        <div className="flex gap-1 ml-2">
          {[["flota","Flota total"],["pojazd","Per pojazd"]].map(([m,l])=>(
            <button key={m} onClick={()=>setYoyMode(m)}
              className={"px-3 py-1 rounded-lg text-xs font-medium transition-all "+(yoyMode===m?"bg-blue-500 text-white":"bg-gray-100 text-gray-500 hover:bg-gray-200")}>{l}</button>
          ))}
        </div>
        <button onClick={()=>setYoyCumul(c=>!c)}
          title={`Narastająco — suma od stycznia do wybranego miesiąca (porównanie z ${yA} w tym samym zakresie)`}
          className={"px-3 py-1 rounded-lg text-xs font-medium transition-all "+(yoyCumul?"bg-emerald-500 text-white":"bg-gray-100 text-gray-500 hover:bg-gray-200")}>
          {yoyCumul?"📈 Narastająco":"Σ Narastająco"}
        </button>
        <div className="flex gap-1 flex-wrap">
          {METRICS.map(m=>(
            <button key={m.id} onClick={()=>setYoyMet(m.id)}
              className={"px-3 py-1 rounded-lg text-xs font-medium transition-all "+(yoyMet===m.id?"bg-indigo-500 text-white":"bg-gray-100 text-gray-500 hover:bg-gray-200")}>{m.label}</button>
          ))}
        </div>
      </div>

      {/* Per-row rendering */}
      {rows.map((row,ri)=>{
        // Apples-to-apples (user 2026-05-13): YTD/Q/H/Rok liczone tylko z zamkniętych miesięcy
        // w 2026 (compareMaxMi). 2025 sum z tych samych miesięcy żeby porównanie było fair.
        const closedMonths = compareMaxMi; // ile zamkniętych miesięcy 2026 (4 dla maja 2026)
        const ytd26 = sumClosed(row.vals26);
        const ytd25 = sumClosed(row.vals25);
        const full25 = wartoscOkresu(row.vals25, 0, 12, isRateMet);
        const pctYtd = ytd25 ? ((ytd26-ytd25)/Math.abs(ytd25)*100) : 0;
        const projection = isRateMet ? ytd26 : (closedMonths>0 ? Math.round(ytd26/closedMonths*12) : 0);
        const disp26 = yoyCumul ? cumulate(row.vals26, compareMaxMi) : row.vals26;
        const disp25 = yoyCumul ? cumulate(row.vals25, null) : row.vals25;
        // Wartości bezwzględne: miesiąc na minusie też ma słupek (ujemna szerokość w CSS = słupek na całą kolumnę).
        const rowMax = Math.max(...disp25.map(v=>Math.abs(v||0)), ...disp26.map(v=>Math.abs(v||0)));

        return (
          <div key={ri} style={{marginBottom: rows.length>1?24:0}}>
            {rows.length>1&&<div style={{fontSize:11,fontWeight:700,color: "#475569",marginBottom:8,paddingBottom:4,borderBottom:"1px solid #f1f5f9"}}>{row.label}</div>}

            {/* KPI Strip */}
            <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,marginBottom:14}}>
              {[
                {label:(isRateMet?"ŚREDNIA ":"YTD ")+yB,value:fmtFull(ytd26)+JEDN,sub:closedMonths+" mies. zamknięte"+(isRateMet?" · średnia z miesięcy z danymi":" · "+(full25?(ytd26/full25*100).toFixed(0):0)+"% rocznego "+yA),vc:"#1d4ed8",bg:"#eff6ff",bc:"#bfdbfe"},
                {label:(isRateMet?"ŚREDNIA ":"YTD ")+yA,value:fmtFull(ytd25)+JEDN,sub:closedMonths+" mies. porównywalne",vc:"#64748b",bg:"#f8fafc",bc:"#e5e7eb"},
                {label:"ZMIANA YTD",value:(pctYtd>=0?"+":"")+pctYtd.toFixed(1)+"%",sub:(pctYtd>=0?"+":"")+fmtFull(ytd26-ytd25)+JEDN,vc:isGoodChange(pctYtd,met.lowerIsBetter)?"#15803d":"#dc2626",bg:isGoodChange(pctYtd,met.lowerIsBetter)?"#f0fdf4":"#fef2f2",bc:isGoodChange(pctYtd,met.lowerIsBetter)?"#bbf7d0":"#fecaca"},
                {label:isRateMet?"ŚREDNIA ROKU "+yA:"PROJEKCJA ROCZNA",value:fmtFull(isRateMet?full25:projection)+JEDN,sub:isRateMet?"cały rok, miesiące z danymi":"vs "+fmtFull(full25)+JEDN+" w "+yA,vc:"#6366f1",bg:"#f5f3ff",bc:"#ddd6fe"},
              ].map((c,i)=>(
                <div key={i} style={{background:c.bg,borderRadius:10,padding:"10px 14px",border:"1px solid "+c.bc}}>
                  <div style={{fontSize:9,fontWeight:600,color: "#94a3b8",textTransform:"uppercase",letterSpacing:"0.06em",marginBottom:4}}>{c.label}</div>
                  <div style={{fontSize:20,fontWeight:800,color: c.vc,lineHeight:1.2}}>{c.value}</div>
                  <div style={{fontSize:10,color: "#94a3b8",marginTop:3}}>{c.sub}</div>
                </div>
              ))}
            </div>

            {/* Table header */}
            <div style={{display:"grid",gridTemplateColumns:"44px 1fr 68px 68px 52px",gap:8,padding:"7px 12px",borderBottom:"1px solid #e5e7eb",background:"#f8fafc",borderRadius:"8px 8px 0 0"}}>
              {["",yoyCumul?"NARASTAJĄCO":"PORÓWNANIE",String(yB),String(yA),"YoY"].map((h,i)=>(
                <div key={i} style={{fontSize:9,fontWeight:600,color: i===2?"#1d4ed8":"#94a3b8",textTransform:"uppercase",letterSpacing:"0.06em",textAlign:i>=2?"right":"left"}}>{h}</div>
              ))}
            </div>

            {/* Monthly rows */}
            {MS.map((m,mi)=>{
              const v25=disp25[mi], v26=disp26[mi];
              const isFut=!v26;
              const isOpen = mi >= compareMaxMi; // bieżący lub przyszły miesiąc 2026 = NIE porównywalny
              // YoY tylko gdy miesiąc zamknięty w 2026 (apples-to-apples)
              const pct=(!isOpen && v25 && v26) ? ((v26-v25)/Math.abs(v25)*100) : null;
              const bW25=rowMax?(Math.abs(v25||0)/rowMax*100):0;
              const bW26=rowMax?(Math.abs(v26||0)/rowMax*100):0;
              const isQEnd=mi===2||mi===5||mi===8||mi===11;
              return (
                <div key={mi}>
                  <div style={{display:"grid",gridTemplateColumns:"44px 1fr 68px 68px 52px",gap:8,padding:"5px 12px",alignItems:"center",opacity:isFut?0.28:1,background:mi%2===0?"#fff":"#fafbfc",borderBottom:isQEnd?"none":"1px solid #f3f4f6",transition:"background 0.15s"}}>
                    <div style={{fontSize:11,fontWeight:600,color: "#334155"}}>{m}</div>
                    <div style={{display:"flex",flexDirection:"column",gap:2}}>
                      {/* Bar 2026 — niezamknięte miesiące dostają jaśniejszy odcień (user 2026-05-13)
                          żeby wizualnie odróżnić od zamkniętych. Open = mi >= compareMaxMi. */}
                      <div style={{width:bW26+"%",height:8,background:
                        !v26 ? "#e5e7eb"
                        : v26 < 0 ? "linear-gradient(90deg,#f87171,#dc2626)"
                        : isGoodTrend(v26,v25,met.lowerIsBetter)
                          ? (isOpen ? "linear-gradient(90deg,#bfdbfe,#93c5fd)" : "linear-gradient(90deg,#3b82f6,#2563eb)")
                          : (isOpen ? "linear-gradient(90deg,#fed7aa,#fdba74)" : "linear-gradient(90deg,#f97316,#ea580c)"),
                        borderRadius:4,transition:"width 0.4s ease",minWidth:v26?3:0}}/>
                      <div style={{width:bW25+"%",height:5,background:v25<0?"#fecaca":isOpen?"#f1f5f9":"#e2e8f0",borderRadius:3}}/>
                    </div>
                    <div style={{fontSize:12,fontWeight:700,color: v26<0?"#dc2626":"#1d4ed8",textAlign:"right"}}>{fmtV(v26)}</div>
                    <div style={{fontSize:11,color: "#94a3b8",textAlign:"right"}}>{fmtV(v25)}</div>
                    <div style={{textAlign:"right"}}>
                      {pct!==null?<span style={{fontSize:10,fontWeight:700,color: isGoodChange(pct,met.lowerIsBetter)?"#15803d":"#dc2626"}}>{pct>=0?"▲":"▼"}{Math.abs(pct).toFixed(0)}%</span>:<span style={{color: "#d1d5db",fontSize:10}}>—</span>}
                    </div>
                  </div>
                  {!yoyCumul&&isQEnd&&(()=>{
                    const q=Math.floor(mi/3);
                    // Apples-to-apples: sum tylko zamkniętych miesięcy w Q (oba lata te same indices)
                    const q26 = sumClosed(row.vals26, q*3, q*3+3);
                    const q25 = sumClosed(row.vals25, q*3, q*3+3);
                    const monthsInQ = closedInRange(q*3, q*3+3);
                    const hasQ = monthsInQ > 0 && q26 !== 0;
                    const qPct = (q25 && q26) ? ((q26-q25)/Math.abs(q25)*100) : null;
                    const isPartial = monthsInQ < 3 && monthsInQ > 0;
                    return (
                      <div style={{display:"grid",gridTemplateColumns:"44px 1fr 68px 68px 52px",gap:8,padding:"5px 12px",background:"#f0f4ff",borderTop:"1px solid #e0e7ff",borderBottom:"1px solid #e0e7ff",alignItems:"center",opacity:hasQ?1:0.3,marginBottom:2}}>
                        <div style={{fontSize:11,fontWeight:800,color: "#4338ca"}}>Q{q+1}{isPartial && <span style={{fontSize:9,fontWeight:600,color: "#7c3aed",marginLeft:4}}>({monthsInQ}/3)</span>}</div>
                        <div/>
                        <div style={{fontSize:12,fontWeight:700,color: "#1d4ed8",textAlign:"right"}}>{fmtV(q26)}</div>
                        <div style={{fontSize:11,fontWeight:500,color: "#94a3b8",textAlign:"right"}}>{fmtV(q25)}</div>
                        <div style={{textAlign:"right"}}>
                          {qPct!==null?<span style={{fontSize:10,fontWeight:800,color: isGoodChange(qPct,met.lowerIsBetter)?"#15803d":"#dc2626"}}>{qPct>=0?"+":""}{qPct.toFixed(1)}%</span>:<span style={{color: "#d1d5db",fontSize:10}}>—</span>}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              );
            })}

            {/* Half-year cards — apples-to-apples (tylko zamknięte miesiące); ukryte w trybie narastająco */}
            {!yoyCumul && (
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginTop:10}}>
              {[0,1].map(h=>{
                const h25 = sumClosed(row.vals25, h*6, h*6+6);
                const h26 = sumClosed(row.vals26, h*6, h*6+6);
                const monthsInH = closedInRange(h*6, h*6+6);
                const hasH = monthsInH > 0 && h26 !== 0;
                const hPct = (h25 && h26) ? ((h26-h25)/Math.abs(h25)*100) : null;
                const isPartial = monthsInH < 6 && monthsInH > 0;
                return (
                  <div key={h} style={{background:"#f8fafc",borderRadius:10,padding:"10px 14px",border:"1px solid #e5e7eb",opacity:hasH?1:0.3,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                    <div>
                      <div style={{fontSize:10,fontWeight:700,color: "#64748b",marginBottom:2}}>H{h+1}{isPartial && <span style={{fontSize:9,fontWeight:600,color: "#7c3aed",marginLeft:4}}>({monthsInH}/6)</span>}</div>
                      <div style={{display:"flex",gap:12}}>
                        <span style={{fontSize:14,fontWeight:700,color: "#1d4ed8"}}>{fmtV(h26)}</span>
                        <span style={{fontSize:13,color: "#94a3b8"}}>vs {fmtV(h25)}</span>
                      </div>
                    </div>
                    {hPct!==null?<span style={{fontSize:13,fontWeight:800,padding:"3px 10px",borderRadius:8,background:isGoodChange(hPct,met.lowerIsBetter)?"#f0fdf4":"#fef2f2",color: isGoodChange(hPct,met.lowerIsBetter)?"#15803d":"#dc2626",border:"1px solid "+(isGoodChange(hPct,met.lowerIsBetter)?"#bbf7d0":"#fecaca")}}>{hPct>=0?"+":""}{hPct.toFixed(1)}%</span>:<span style={{color: "#d1d5db"}}>—</span>}
                  </div>
                );
              })}
            </div>
            )}

            {/* Year total — apples-to-apples: sum closed months in both years (ytd26 vs ytd25) */}
            <div style={{marginTop:8,background:"#f8fafc",borderRadius:10,padding:"10px 14px",border:"1px solid #e5e7eb",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div>
                <div style={{fontSize:10,fontWeight:700,color: "#64748b",marginBottom:2}}>ROK TOTAL{closedMonths<12 && <span style={{fontSize:9,fontWeight:600,color: "#7c3aed",marginLeft:4}}>(do {MS[Math.max(0,closedMonths-1)]} — {closedMonths}/12 mies.)</span>}</div>
                <div style={{display:"flex",gap:12,alignItems:"baseline"}}>
                  <span style={{fontSize:16,fontWeight:800,color: "#1d4ed8"}}>{fmtV(ytd26)} <span style={{fontSize:10,fontWeight:500}}>({closedMonths} mies. zamknięte)</span></span>
                  <span style={{fontSize:14,color: "#94a3b8"}}>vs {fmtV(ytd25)} (te same mies.)</span>
                </div>
              </div>
              {pctYtd?<span style={{fontSize:14,fontWeight:800,padding:"4px 12px",borderRadius:8,background:isGoodChange(pctYtd,met.lowerIsBetter)?"#f0fdf4":"#fef2f2",color: isGoodChange(pctYtd,met.lowerIsBetter)?"#15803d":"#dc2626",border:"1px solid "+(isGoodChange(pctYtd,met.lowerIsBetter)?"#bbf7d0":"#fecaca")}}>{pctYtd>=0?"+":""}{pctYtd.toFixed(1)}% YTD</span>:<span style={{color: "#d1d5db"}}>—</span>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
