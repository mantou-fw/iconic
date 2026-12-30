import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";
import { evaluateClaims, readReview, sameModel, type DatasheetReview, type ReviewedProduct } from "@/lib/datasheet-review";
import type { Provenance } from "@/lib/ai-imports";
import { ReusableLibrary, type LibraryEntry } from "@/lib/reusable-library";

const button = "rounded-md border border-[var(--hairline)] px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50";
const input = "min-w-0 rounded-md border border-[var(--hairline)] bg-background px-2 py-1.5 text-sm";

type ClaimValue = NonNullable<Parameters<typeof evaluateClaims>[0]>[number]["value"];

function Fact<T extends ClaimValue>({ field, claims, suffix = "", needsRole = false }: {
  field: string;
  claims: Parameters<typeof evaluateClaims<T>>[0];
  suffix?: string;
  needsRole?: boolean;
}) {
  const t = useT();
  const result = evaluateClaims(claims);
  const status = needsRole && result.status === "supported" ? "needsRole" : result.status;
  const format = (value: T) => {
    if (typeof value === "number") return `${value.toLocaleString()} ${suffix}`;
    if (Array.isArray(value)) return value.join(", ");
    if (typeof value === "object") return `${value.w} × ${value.h} × ${value.d} m`;
    if (field === "poeRole") return t(`datasheetReview.role.${value}`);
    return String(value);
  };
  return <div className="grid grid-cols-[minmax(6rem,1fr)_2fr] gap-2 border-t border-[var(--hairline)] py-1 text-sm">
    <dt>{t(`datasheetReview.field.${field}`)}</dt>
    <dd className="min-w-0 break-words">
      {status === "supported" && result.value !== undefined
        ? <span className="font-medium">{format(result.value)}</span>
        : <span className={status === "conflict" ? "font-medium text-destructive" : "text-muted-foreground"}>
          {t(`datasheetReview.status.${status}`)}
        </span>}
      {claims?.map((claim, index) => <p key={index} className="text-xs text-muted-foreground">
        {format(claim.value)} · {t(`datasheetReview.basis.${claim.basis}`)} · {t(`confidence.${claim.confidence}`)} · [{claim.source + 1}]
      </p>)}
    </dd>
  </div>;
}

export function DatasheetFacts({ review, provenance }: { review: DatasheetReview; provenance: Provenance }) {
  const t = useT();
  return <div className="space-y-3">
    <section aria-label={t("datasheetReview.sources")} className="rounded-lg border border-[var(--hairline)] p-3 text-sm">
      <h3 className="font-semibold">{t("datasheetReview.sources")}</h3>
      <p className="text-muted-foreground">{t("Confidence")} · {t(`confidence.${provenance.confidence}`)}</p>
      <ol className="mt-2 space-y-1">
        {provenance.sources.map((source, index) => <li key={index} className="break-words">
          <span className="mr-1 text-muted-foreground">[{index + 1}]</span>
          {source.uri && /^https?:\/\//i.test(source.uri)
            ? <a href={source.uri} target="_blank" rel="noreferrer" className="underline">{source.label}</a> : source.label}
          {source.excerpt && <p className="text-xs text-muted-foreground">{source.excerpt}</p>}
        </li>)}
      </ol>
      {!!provenance.assumptions.length && <>
        <h4 className="mt-2 font-medium">{t("datasheetReview.assumptions")}</h4>
        <ul className="list-disc break-words pl-4">{provenance.assumptions.map((item, index) => <li key={index}>{item}</li>)}</ul>
      </>}
    </section>
    <section aria-label={t("datasheetReview.enclosure")} className="rounded-lg border border-[var(--hairline)] p-3">
      <h3 className="mb-2 text-sm font-semibold">{t("datasheetReview.enclosure")}</h3>
      <dl>
        <Fact field="rackUnits" claims={review.rackUnits} suffix="U" />
        <Fact field="dimensions" claims={review.dimensions} />
        <Fact field="maxDrawWatts" claims={review.maxDrawWatts} suffix="W" />
        <Fact field="poeBudgetWatts" claims={review.poeBudgetWatts} suffix="W" />
      </dl>
    </section>
    <section aria-label={t("datasheetReview.ports")} className="rounded-lg border border-[var(--hairline)] p-3">
      <h3 className="mb-2 text-sm font-semibold">{t("datasheetReview.ports")}</h3>
      {!review.ports.length && <p className="text-sm text-muted-foreground">{t("datasheetReview.noPorts")}</p>}
      {review.ports.map(port => {
        const role = evaluateClaims(port.poeRole).value;
        return <details key={port.key} open={review.ports.length <= 3 ? true : undefined} className="border-t border-[var(--hairline)] py-1">
          <summary className="cursor-pointer break-words py-1 text-sm font-medium">
            {port.label} <span className="font-normal text-muted-foreground">· {t(`datasheetReview.direction.${port.dir}`)}</span>
          </summary>
          <dl>
            <Fact field="connector" claims={port.connector} />
            <Fact field="speedMbps" claims={port.speedMbps} suffix="Mbps" />
            <Fact field="protocols" claims={port.protocols} />
            <Fact field="poeRole" claims={port.poeRole} />
            <Fact field="poeWatts" claims={port.poeWatts} suffix="W" needsRole={!role || role === "none"} />
          </dl>
        </details>;
      })}
    </section>
  </div>;
}

function ReviewForm({ product, library, entries, onApproved, discard, busy, setBusy }: {
  product: ReviewedProduct; library: ReusableLibrary; entries: LibraryEntry[];
  onApproved: (items: LibraryEntry[]) => void; discard: () => void;
  busy: boolean; setBusy: (busy: boolean) => void;
}) {
  const t = useT();
  const [name, setName] = useState(product.name.slice(0, 200));
  const [target, setTarget] = useState("");
  const [error, setError] = useState("");
  const matches = entries.filter(entry => {
    const latest = entry.revisions.at(-1)?.content;
    return latest?.kind === "device" && sameModel(latest.device, product);
  });
  const chosen = matches.find(entry => entry.id === target);
  return <>
    <h3 className="mb-3 break-words text-lg font-semibold">{product.name} <span className="text-sm font-normal text-muted-foreground">· {product.manufacturer} {product.model}</span></h3>
    <DatasheetFacts review={product.review} provenance={product.provenance} />
    <form className="mt-4 grid gap-3 border-t border-[var(--hairline)] pt-3 text-sm" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      setBusy(true);
      setError("");
      try {
        const updated = await library.saveReviewed(product, chosen?.name ?? name,
          chosen ? { id: chosen.id, version: chosen.revisions.length } : undefined);
        onApproved(updated);
      } catch (reason) {
        const key = reason instanceof Error && reason.message.startsWith("datasheetReview.") ? reason.message : "datasheetReview.saveFailed";
        setError(key);
      } finally {
        setBusy(false);
      }
    }}>
      <p className="text-muted-foreground">{t("datasheetReview.approvalHelp")}</p>
      {matches.length > 0 && <label className="grid gap-1">{t("datasheetReview.destination")}
        <select value={target} className={input} disabled={busy} onChange={event => setTarget(event.target.value)}>
          <option value="">{t("datasheetReview.newEntry")}</option>
          {matches.map(entry => <option key={entry.id} value={entry.id}>{entry.name} · v{entry.revisions.length + 1}</option>)}
        </select>
      </label>}
      {!chosen && <label className="grid gap-1">{t("Library entry name")}
        <input className={input} value={name} maxLength={200} required disabled={busy} onChange={event => setName(event.target.value)} />
      </label>}
      {error && <p role="alert" className="text-destructive">{t(error)}</p>}
      <div className="flex flex-wrap gap-2">
        <button className={`${button} bg-primary text-primary-foreground hover:bg-primary/90`} disabled={busy || !name.trim()}>
          {t(chosen ? "datasheetReview.approveRevision" : "datasheetReview.approveNew")}
        </button>
        <button type="button" className={button} disabled={busy} onClick={discard}>{t("datasheetReview.discard")}</button>
      </div>
    </form>
  </>;
}

export function DatasheetReviewDialog({ pending, stage, remove, close }: {
  pending: ReviewedProduct[];
  stage: (product: ReviewedProduct) => void;
  remove: (id: string) => void;
  close: () => void;
}) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [library, setLibrary] = useState<ReusableLibrary>();
  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => {
    dialog.current?.showModal();
    let disposed = false;
    let opened: ReusableLibrary | undefined;
    void ReusableLibrary.open().then(async value => {
      if (disposed) { value.close(); return; }
      opened = value;
      const items = await value.list();
      if (!disposed) { setEntries(items); setLibrary(value); }
    }).catch(() => { if (!disposed) setError("datasheetReview.openFailed"); });
    return () => { disposed = true; opened?.close(); };
  }, []);

  const product = pending.find(item => item.review.importId === selected) ?? pending[0];
  return <dialog ref={dialog} aria-label={t("datasheetReview.title")}
    onCancel={event => { event.preventDefault(); if (!busy) close(); }} onKeyDown={event => event.stopPropagation()}
    className="m-auto max-h-[87vh] w-[min(46rem,calc(100%-2rem))] overflow-auto rounded-xl border border-[var(--hairline)] bg-background p-5 text-foreground shadow-xl backdrop:bg-black/40">
    <header className="mb-3 flex items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">{t("datasheetReview.title")}</h2>
      <button className={button} onClick={close} disabled={busy}>{t("Close")}</button>
    </header>
    <div className="mb-4 flex flex-wrap items-center gap-3 border-b border-[var(--hairline)] pb-3">
      <button className={button} disabled={busy} onClick={() => fileInput.current?.click()}>{t("datasheetReview.openFile")}</button>
      <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={async event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        setError("");
        setStatus("");
        try {
          if (file.size > 2_000_000) throw new Error("datasheetReview.invalidFile");
          const next = readReview(JSON.parse(await file.text()));
          if (library && await library.isReviewed(next)) { setStatus("datasheetReview.saved"); return; }
          stage(next);
          setSelected(next.review.importId);
        } catch (reason) {
          setError(reason instanceof Error && reason.message === "datasheetReview.reusedId" ? reason.message : "datasheetReview.invalidFile");
        }
      }} />
      {!!pending.length && <label className="min-w-0 flex-1 text-sm">
        <span className="mr-2">{t("datasheetReview.pending")}</span>
        <select className={`${input} max-w-full`} value={product?.review.importId} disabled={busy} onChange={event => {
          setSelected(event.target.value);
          setStatus("");
        }}>
          {pending.map(item => <option key={item.review.importId} value={item.review.importId}>{item.name} · {item.model}</option>)}
        </select>
      </label>}
    </div>
    {error && <p role="alert" className="my-2 text-sm text-destructive">{t(error)}</p>}
    {status && <p role="status" className="my-2 text-sm font-medium">{t(status)}</p>}
    {!product && <p className="text-sm text-muted-foreground">{t("datasheetReview.empty")}</p>}
    {!!product && !library && !error && <p role="status">{t("Opening reusable library…")}</p>}
    {product && library && <ReviewForm key={product.review.importId} product={product} library={library} entries={entries} busy={busy} setBusy={setBusy}
      discard={() => remove(product.review.importId)} onApproved={items => {
        setEntries(items);
        remove(product.review.importId);
        setStatus("datasheetReview.saved");
      }} />}
  </dialog>;
}
