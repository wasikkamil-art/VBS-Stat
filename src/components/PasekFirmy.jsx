// Pasek „Moja firma” (XII.2026) — wspólny nagłówek z zakładkami nad Pracownikami biura, Kierowcami
// i Dokumentami firmowymi. Sam niczego nie rozstrzyga o uprawnieniach: dostaje gotową listę zakładek.
import { KOLOR } from "./czesciKarty";

export default function PasekFirmy({ zakladki, aktywna, onWybierz }) {
  return (
    <div className="mb-5">
      <h1 className="text-2xl font-bold mb-3" style={{ color: KOLOR.granat }}>Moja firma</h1>
      <div role="tablist" aria-label="Moja firma" className="flex flex-wrap gap-1" style={{ borderBottom: `2px solid ${KOLOR.ramka}` }}>
        {zakladki.map(z => (
          <button key={z.id} type="button" role="tab" aria-selected={aktywna === z.id} onClick={() => onWybierz(z.id)}
            className="px-4 py-2.5 text-sm font-semibold rounded-t-lg"
            style={aktywna === z.id
              ? { color: KOLOR.granat, background: KOLOR.tlo, borderBottom: `3px solid ${KOLOR.zolty}`, marginBottom: -2 }
              : { color: "#4b5563", borderBottom: "3px solid transparent", marginBottom: -2 }}>
            {z.label}{z.licznik != null && <span className="font-normal text-gray-500"> ({z.licznik})</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
