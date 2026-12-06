import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronRight } from "lucide-react";
import { ReasoningIcon, UndoIcon } from "@/components/aqvenor/icons";
import { useAnchoredPopup } from "@/hooks/use-anchored-popup";
import { useAqvenor } from "@/lib/aqvenor/store";
import { useT } from "@/lib/aqvenor/useT";
import { REASONING_LEVELS, reasoningPreferences } from "@/lib/aqvenor/reasoning";
import { ModelPicker } from "./ModelPicker";

export function ReasoningPicker({ sessionId, modelName, disabled = false }: { sessionId: string; modelName: string; disabled?: boolean }) {
  const t = useT();
  const session = useAqvenor((state) => state.sessions.find((item) => item.id === sessionId));
  const setPreferences = useAqvenor((state) => state.setSessionReasoning);
  const { reasoningLevel } = reasoningPreferences(session);
  const [open, setOpen] = useState(false);
  const [models, setModels] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const range = useRef<HTMLInputElement>(null);
  const id = useId();
  const placement = useAnchoredPopup(open, trigger, { width: models ? 420 : 264, height: models ? 470 : 140 });
  const index = REASONING_LEVELS.indexOf(reasoningLevel);
  const close = () => { setOpen(false); setModels(false); trigger.current?.focus(); };

  useEffect(() => {
    if (!open) return;
    if (!models) range.current?.focus();
    const outside = (event: PointerEvent | FocusEvent) => {
      if (!popup.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) { setOpen(false); setModels(false); }
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.stopPropagation(); close(); }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
      document.removeEventListener("focusin", outside);
    };
  }, [open, models, placement?.left, placement?.top]);
  useEffect(() => { if (disabled) { setOpen(false); setModels(false); } }, [disabled]);

  return <>
    <button ref={trigger} type="button" disabled={disabled} onClick={() => { setModels(false); setOpen((value) => !value); }}
      aria-label={t("composer.selectModel") + ": " + modelName + ", " + t("reasoning.title") + ": " + t("reasoning." + reasoningLevel)}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      className="aq-focus-ring flex h-7 min-w-0 items-center gap-1.5 rounded-sm px-2 text-[11.5px] transition-colors hover:bg-surface-hover active:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50">
      <span className="max-w-28 truncate font-medium text-fg-1">{modelName}</span>
      <span className="text-fg-3" aria-hidden>·</span>
      <ReasoningIcon size={11} className="shrink-0 text-fg-3" aria-hidden />
      <span className="min-w-0 truncate text-fg-2">{t("reasoning." + reasoningLevel)}</span>
      <ChevronDown size={11} className="shrink-0 text-fg-2" aria-hidden />
    </button>
    {open && placement && createPortal(
      <div ref={popup} id={id} role="dialog" aria-label={t(models ? "composer.selectModel" : "reasoning.title")}
        className="fixed z-[70] overflow-y-auto rounded-lg border border-line bg-surface-2 shadow-overlay"
        style={{ left: placement.left, top: placement.top, width: placement.width, maxHeight: placement.maxHeight }}>
        {models ? <ModelPicker sessionId={sessionId} onClose={close} /> : <div className="p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-fg-1">{t("reasoning." + reasoningLevel)}</p>
              <button type="button" onClick={() => setModels(true)} aria-label={t("composer.selectModel")}
                className="aq-focus-ring mt-0.5 flex min-h-6 max-w-full items-center gap-1 rounded-sm text-[11px] text-fg-2 hover:text-fg-1">
                <span className="truncate">{modelName}</span><ChevronRight size={10} className="shrink-0" aria-hidden />
              </button>
            </div>
            <button type="button" onClick={() => setPreferences(sessionId, { reasoningLevel: "medium" })}
              className="aq-focus-ring flex h-6 w-6 shrink-0 items-center justify-center rounded-sm text-fg-2 hover:bg-surface-hover hover:text-fg-1 active:bg-accent-soft"
              aria-label={t("reasoning.reset")} title={t("reasoning.reset")}><UndoIcon size={12} aria-hidden /></button>
          </div>
          <div className="aq-reasoning-slider relative mt-2"
            style={{ "--aq-reasoning-progress": index / (REASONING_LEVELS.length - 1) } as CSSProperties}>
            <div className="aq-reasoning-track" aria-hidden />
            <div className="aq-reasoning-fill" aria-hidden />
            <div className="aq-reasoning-stops" aria-hidden>
              {REASONING_LEVELS.map((level, position) => <span key={level} data-selected={position <= index} />)}
            </div>
            <div className="aq-reasoning-travel" aria-hidden><div className="aq-reasoning-position"><span className="aq-reasoning-thumb" /></div></div>
            <input ref={range} type="range" min={0} max={4} step={1} value={index}
              onChange={(event) => setPreferences(sessionId, { reasoningLevel: REASONING_LEVELS[Number(event.target.value)] })}
              aria-label={t("reasoning.title")} aria-valuetext={t("reasoning." + reasoningLevel)}
              className="aq-reasoning-range relative w-full cursor-pointer" />
          </div>
        </div>}
      </div>, document.body)}
  </>;
}
