import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { defaultDrawingStyle, drawingStyleSchema, styleRanges, type DrawingStyle, type StyleMeasure } from "@/lib/drawing-style";
import { useT } from "@/lib/i18n";

const measures = Object.keys(styleRanges) as StyleMeasure[];
const routingMeasures: StyleMeasure[] = ["cornerRadius", "strokeWidth", "gridSize", "laneGap", "clearance"];
type StyleOption = Exclude<keyof DrawingStyle, StyleMeasure>;
type Draft = Omit<DrawingStyle, StyleMeasure> & Record<StyleMeasure, string>;
const asDraft = (style: DrawingStyle): Draft => ({
  ...style,
  cornerRadius: String(style.cornerRadius),
  strokeWidth: String(style.strokeWidth),
  gridSize: String(style.gridSize),
  laneGap: String(style.laneGap),
  clearance: String(style.clearance),
  jumpRadius: String(style.jumpRadius),
});

function parseDraft(draft: Draft) {
  const value = { ...draft, ...Object.fromEntries(measures.map(key => [
    key, draft[key].trim() === "" ? NaN : Number(draft[key]),
  ])) };
  return drawingStyleSchema.safeParse(value);
}

const inputClass = "min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-foreground";

export function DrawingStylePanel({
  initial, cad, onPreview, onApply, onClose,
}: {
  initial: DrawingStyle;
  cad: boolean;
  onPreview: (style?: DrawingStyle) => void;
  onApply: (style: DrawingStyle) => void;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const lastJumpRadius = useRef(String(initial.jumpRadius));
  const [draft, setDraft] = useState(() => asDraft(initial));
  const valid = parseDraft(draft);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const update = (change: Partial<Draft>) => {
    const next = { ...draft, ...change };
    const radius = next.jumpRadius.trim() === "" ? NaN : Number(next.jumpRadius);
    if (radius >= styleRanges.jumpRadius.min && radius <= styleRanges.jumpRadius.max) {
      lastJumpRadius.current = next.jumpRadius;
    } else if (next.jumpMode === "off") {
      next.jumpRadius = lastJumpRadius.current;
    }
    setDraft(next);
    const checked = parseDraft(next);
    onPreview(checked.success ? checked.data : undefined);
  };

  const number = (key: StyleMeasure, disabled = false) => {
    const { min, max } = styleRanges[key];
    const error = !valid.success && valid.error.issues.some(issue => issue.path[0] === key);
    return (
      <label key={key} className="grid grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-x-2 gap-y-1">
        <span id={id + key + "-label"}>{t("drawingStyle." + key)} <span className="text-xs text-muted-foreground">(px)</span></span>
        <input className={inputClass} type="number" min={min} max={max}
          step={key === "gridSize" ? 1 : "any"} value={draft[key]} disabled={disabled}
          onChange={e => update({ [key]: e.currentTarget.value })}
          aria-labelledby={id + key + "-label"} aria-invalid={error || undefined}
          aria-describedby={error ? id + key : undefined} />
        {error && <span id={id + key} className="col-span-2 text-xs text-destructive">
          {t(key === "gridSize" ? "drawingStyle.wholeRange" : "drawingStyle.range")
            .replace("{min}", String(min)).replace("{max}", String(max))}
        </span>}
      </label>
    );
  };

  const choice = <K extends StyleOption>(key: K, options: DrawingStyle[K][], disabled = false) => (
    <label className="grid grid-cols-[minmax(0,1fr)_minmax(0,11rem)] items-center gap-2">
      <span>{t("drawingStyle." + key)}</span>
      <select className={inputClass} value={draft[key]} disabled={disabled}
        aria-label={t("drawingStyle." + key)}
        onChange={(e: ChangeEvent<HTMLSelectElement>) => update({ [key]: e.currentTarget.value })}>
        {options.map(value => <option key={value} value={value}>{t("drawingStyle." + value)}</option>)}
      </select>
    </label>
  );

  const jumpsOff = draft.jumpMode === "off";
  return (
    <dialog ref={dialog} aria-labelledby={id} onCancel={onClose} onKeyDown={e => e.stopPropagation()}
      className="mx-3 my-4 w-auto max-h-[calc(100dvh-2rem)] max-w-none sm:w-96 overflow-y-auto rounded-xl border border-border bg-background p-4 text-sm text-foreground shadow-xl backdrop:bg-black/10 sm:ml-auto sm:mr-4">
      <header className="mb-3">
        <h2 id={id} className="text-base font-semibold">{t("drawingStyle.title")}</h2>
        <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
          {t(valid.success ? "drawingStyle.preview" : "drawingStyle.invalid")}
        </p>
      </header>
      <div className="grid gap-4">
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-xs font-semibold text-muted-foreground">{t("drawingStyle.routing")}</legend>
          {routingMeasures.map(key => number(key))}
        </fieldset>
        <fieldset className="grid gap-1.5 border-t border-border pt-2">
          <legend className="pr-2 text-xs font-semibold text-muted-foreground">{t("Line jumps")}</legend>
          {choice("jumpMode", ["off", "arc"])}
          {choice("jumpOrientation", ["up", "down", "left", "right"], jumpsOff)}
          {number("jumpRadius", jumpsOff)}
        </fieldset>
        <fieldset className="grid gap-1.5 border-t border-border pt-2">
          <legend className="pr-2 text-xs font-semibold text-muted-foreground">{t("drawingStyle.labels")}</legend>
          {choice("labelPlacement", ["inline", "callout"])}
          {choice("labelAlignment", ["bundle", "center"])}
        </fieldset>
      </div>
      <footer className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <button className="mr-auto rounded-md border border-border px-2.5 py-1.5 hover:bg-muted"
          onClick={() => update(asDraft(defaultDrawingStyle(cad)))}>{t("drawingStyle.reset")}</button>
        <button className="rounded-md px-2.5 py-1.5 hover:bg-muted" onClick={onClose}>{t("Cancel")}</button>
        <button className="rounded-md bg-primary px-3 py-1.5 text-primary-foreground disabled:opacity-50"
          disabled={!valid.success} onClick={() => { if (valid.success) onApply(valid.data); }}>
          {t("Apply")}
        </button>
      </footer>
    </dialog>
  );
}
