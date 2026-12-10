// Agregacja wskaźników w Trendach. Wyjęte z App.jsx, żeby dało się to przetestować.
//
// Wskaźniki „stawkowe" (spalanie L/100, €/km paliwa) to ŚREDNIE, nie sumy:
//  - flota w miesiącu = średnia z aut, które mają dane,
//  - okres (YTD, kwartał, półrocze, rok) = średnia z miesięcy, które mają dane.
// Brak danych to `null` albo 0 — nie wchodzi do średniej. Wcześniej porównanie rok do roku
// sumowało spalanie po autach i po miesiącach (4 auta × 28 L = „112 L/100"), a auta bez
// kilometrów zaniżały średnią floty na wykresie (audyt 2026-12, W34).

export const WSKAZNIKI_SREDNIE = ["spalanie", "eurKm", "eurkm"];

const maDane = (v) => typeof v === "number" && Number.isFinite(v) && v !== 0;

/** Średnia z wartości, które mają dane. Null, gdy żadna nie ma. */
export function sredniaZDanych(vals) {
  const z = (vals || []).filter(maDane);
  return z.length ? z.reduce((s, v) => s + v, 0) / z.length : null;
}

/** Wartość floty w jednym miesiącu: suma, a dla wskaźnika średniego — średnia z aut z danymi. */
export function wartoscFloty(vals, srednia) {
  if (srednia) return sredniaZDanych(vals) ?? 0;
  return (vals || []).reduce((s, v) => s + (v || 0), 0);
}

/** Wartość okresu [od, doWyl) z tablicy 12 miesięcy: suma albo średnia z miesięcy z danymi. */
export function wartoscOkresu(vals, od, doWyl, srednia) {
  const wycinek = (vals || []).slice(od, Math.max(od, doWyl));
  if (srednia) return sredniaZDanych(wycinek) ?? 0;
  return wycinek.reduce((s, v) => s + (v || 0), 0);
}
