import { Component, type ErrorInfo, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import type { Locale } from "../../lib/aqvenor/types";

const copy = {
  ru: { title: "Не удалось показать интерфейс", detail: "Одна из панелей завершилась с ошибкой. Попробуйте открыть её снова. Несохранённые изменения могут потребовать восстановления.", retry: "Попробовать снова", reload: "Перезагрузить окно" },
  en: { title: "The interface could not be displayed", detail: "A panel encountered an error. Try opening it again. Unsaved changes may need to be recovered.", retry: "Try again", reload: "Reload window" },
  de: { title: "Die Oberfläche konnte nicht angezeigt werden", detail: "In einem Bereich ist ein Fehler aufgetreten. Versuchen Sie es erneut. Ungespeicherte Änderungen müssen möglicherweise wiederhergestellt werden.", retry: "Erneut versuchen", reload: "Fenster neu laden" },
};

/** Render failures remain local to this subtree; the stored workspace is kept. */
export class RecoveryBoundary extends Component<{ children: ReactNode; locale?: Locale }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, _info: ErrorInfo) {
    console.error(`[aqvenor] Interface rendering failed (${error.name}).`);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    const text = copy[this.props.locale ?? "en"];
    return (
      <main className="flex h-full min-h-screen items-center justify-center bg-app px-6 text-fg-1">
        <section role="alert" className="w-full max-w-lg space-y-5 border-l-2 border-error pl-6">
          <h1 className="text-xl font-semibold">{text.title}</h1>
          <p className="text-sm leading-relaxed text-fg-2">{text.detail}</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-medium text-on-accent hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" onClick={() => this.setState({ failed: false })}>
              <RotateCcw size={15} aria-hidden="true" />{text.retry}
            </button>
            <button type="button" className="rounded-md border border-line px-4 py-2 text-sm hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" onClick={() => window.location.reload()}>{text.reload}</button>
          </div>
        </section>
      </main>
    );
  }
}
