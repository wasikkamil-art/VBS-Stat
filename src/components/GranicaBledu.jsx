// GranicaBledu — łapie wyjątek renderu w swoim poddrzewie i pokazuje komunikat zamiast białego ekranu.
//
// Audyt 2026-12-03 (W18): w aplikacji nie było ani jednej granicy błędów — dowolny wyjątek w którymkolwiek
// module wywracał CAŁY interfejs, także zakładki, które z błędem nie miały nic wspólnego. Używana w dwóch
// miejscach: wokół treści zakładki w App (z `key={tab}`, więc zmiana zakładki ją zeruje) i wokół całej
// aplikacji w main.jsx (ekran logowania, panel kierowcy, publiczny tracker).
//
// Granica błędów musi być komponentem klasowym — React nie ma odpowiednika w hookach.
import { Component } from "react";
import { logAction } from "../utils/logAction";

// Nieudane pobranie kawałka aplikacji (karta otwarta sprzed wdrożenia sięga po plik, którego już nie ma).
const czyBladWersji = (e) => /dynamically imported module|Importing a module script failed|Loading chunk|error loading dynamically/i.test(String(e?.message || e));

export default class GranicaBledu extends Component {
  constructor(props) {
    super(props);
    this.state = { blad: null };
  }

  static getDerivedStateFromError(blad) {
    return { blad };
  }

  componentDidCatch(blad, info) {
    console.error(`[GranicaBledu:${this.props.nazwa || "app"}]`, blad, info?.componentStack);
    // Ślad dla admina (zakładka Logi). Sam zapis nie może wywrócić ekranu błędu.
    try {
      logAction("blad_ekranu", this.props.nazwa || "app", {
        message: String(blad?.message || blad).slice(0, 300),
        gdzie: String(info?.componentStack || "").split("\n").slice(1, 4).join(" ").trim().slice(0, 300),
      });
    } catch { /* brak zalogowanego użytkownika albo sieci — komunikat i tak się pokaże */ }
  }

  render() {
    if (!this.state.blad) return this.props.children;
    const wersja = czyBladWersji(this.state.blad);
    return (
      <div style={{ maxWidth: 520, margin: "48px auto", padding: 24, background: "#fff", border: "1px solid #e5e7eb", borderRadius: 16, textAlign: "center", fontFamily: "inherit" }}>
        <div style={{ fontSize: 16, fontWeight: 600, color: "#111827", marginBottom: 8 }}>
          {wersja ? "Jest nowa wersja aplikacji" : "Ten ekran się nie wczytał"}
        </div>
        <div style={{ fontSize: 14, color: "#4b5563", marginBottom: 16, lineHeight: 1.5 }}>
          {wersja
            ? "Odśwież stronę, żeby ją wczytać."
            : "Reszta aplikacji działa — możesz przejść do innej zakładki albo odświeżyć stronę. Błąd został zapisany w logach."}
        </div>
        <button onClick={() => window.location.reload()}
          style={{ padding: "8px 16px", borderRadius: 10, border: "none", background: "#111827", color: "#fff", fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
          Odśwież stronę
        </button>
      </div>
    );
  }
}
