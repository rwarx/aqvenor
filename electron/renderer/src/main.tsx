import { useEffect, useState } from "react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./globals.css";
import { AqvenorApp } from "./components/aqvenor/AqvenorApp";
import { useAqvenor } from "./lib/aqvenor/store";
import { hydrateFromBackend } from "./lib/aqvenor/sync";
import { RecoveryBoundary } from "./components/aqvenor/RecoveryBoundary";
import { installRuntimeErrorReporting } from "./lib/aqvenor/runtime-errors";

function Boot() {
  const [backendSettled, setBackendSettled] = useState(false);
  const hydrated = useAqvenor((s) => s.hydrated);

  useEffect(() => {
    let cancelled = false;
    const timeout = setTimeout(() => {
      if (!cancelled) setBackendSettled(true);
    }, 4000);
    hydrateFromBackend()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          clearTimeout(timeout);
          setBackendSettled(true);
        }
      });
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, []);

  if (!hydrated || !backendSettled) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-app">
        <span className="h-6 w-6 animate-spin-slow rounded-full border-2 border-line border-t-accent" />
      </div>
    );
  }
  return <AqvenorApp />;
}

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("The Aqvenor root element is missing.");

function RecoverableBoot() {
  const locale = useAqvenor((state) => state.ui.locale);
  useEffect(() => installRuntimeErrorReporting((kind) => {
    const state = useAqvenor.getState();
    const copy = {
      ru: { runtime: "Не удалось выполнить действие. Попробуйте ещё раз.", cache: "Локальный кэш недоступен. Изменения интерфейса сохраняются только до закрытия окна." },
      en: { runtime: "The action failed. Please try again.", cache: "The local cache is unavailable. Interface changes are kept only until this window closes." },
      de: { runtime: "Die Aktion ist fehlgeschlagen. Versuchen Sie es erneut.", cache: "Der lokale Cache ist nicht verfügbar. Änderungen an der Oberfläche bleiben nur bis zum Schließen dieses Fensters erhalten." },
    };
    state.pushToast(copy[state.ui.locale][kind], undefined, "destructive");
  }), []);
  return <RecoveryBoundary locale={locale}><Boot /></RecoveryBoundary>;
}

createRoot(rootElement).render(
  <StrictMode>
    <RecoverableBoot />
  </StrictMode>,
);
