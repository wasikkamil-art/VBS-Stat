import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import GranicaBledu from "./components/GranicaBledu";
import "./index.css";

// Karta otwarta sprzed wdrożenia sięga po kawałek aplikacji, którego już nie ma na serwerze — Vite zgłasza
// wtedy `vite:preloadError`. Przeładowujemy stronę (nowy index + nowe pliki), najwyżej raz na minutę,
// żeby awaria sieci nie zapętliła odświeżania. Audyt 2026-12-03, W18.
window.addEventListener("vite:preloadError", (e) => {
  try {
    const ostatnio = Number(sessionStorage.getItem("fs_przeladowanie") || 0);
    if (Date.now() - ostatnio < 60000) return; // drugi raz z rzędu — pokaże się komunikat GranicaBledu
    sessionStorage.setItem("fs_przeladowanie", String(Date.now()));
    e.preventDefault();
    window.location.reload();
  } catch { /* sessionStorage niedostępny — zostaje komunikat GranicaBledu */ }
});

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <GranicaBledu nazwa="app">
      <App />
    </GranicaBledu>
  </React.StrictMode>
);
