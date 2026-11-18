"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { FormAlert } from "@/components/loads/form-state";
import { putFile } from "@/components/loads/upload-put";
import { RoomIdField } from "@/components/shell/room-scope";
import { Button } from "@/components/ui/button";
import { cx } from "@/components/ui/cx";
import { Field } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { focusElement, focusIsLost } from "@/components/ui/focus-return";
import { Input } from "@/components/ui/input";
import { Pill, type PillTone } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { SubmitButton } from "@/components/ui/submit-button";
import { useFormAction } from "@/components/ui/use-form-action";
import { applyImport, previewImport, startImportUpload, type ApplyState } from "@/lib/actions/imports";
import { ROOM_FIELD } from "@/lib/auth/room";
import { errorMessage } from "@/lib/errors/messages";
import type { RefusalOptions } from "@/lib/forms/refusal";
import { editKey, isPreselected, isSelectable, LABEL_TEXT, type RowLabel } from "@/lib/imports/match";
import { isImportSection, SECTION_LABELS, SECTION_PATHS, type ImportSection } from "@/lib/imports/sections";
import { IMPORT_ACCEPT } from "@/lib/imports/upload";
import { OUTCOME_TEXT, countsText, outcomeTone, type PreviewView } from "@/lib/imports/view";

type Step =
  | { kind: "upload" }
  | { kind: "choose"; runId: string; fileName: string; headers: string[]; options: ImportSection[] }
  | { kind: "preview"; preview: PreviewView; choice: ImportSection | null; edits: Record<string, string> }
  | { kind: "done"; result: NonNullable<ApplyState["result"]>; fileName: string; error?: string };

type WizardState = { step: Step; error?: string; fieldErrors?: Record<string, string>; round: number };

const START: WizardState = { step: { kind: "upload" }, round: 0 };

/** A guard refusal (rights taken away, signed out) is the wizard's own error; the step stays. */
const REFUSAL: RefusalOptions<WizardState> = { refused: (code, _form, prev) => ({ ...prev, error: code, round: prev.round + 1 }) };

const TONE: Record<RowLabel, PillTone> = { new: "ok", fill: "ok", update: "warn", same: "neutral", conflict: "bad", error: "bad" };
const LABEL_ORDER: RowLabel[] = ["new", "fill", "update", "same", "conflict", "error"];

/** The heading of each step, which takes focus when the step replaces another. */
const STEP_HEADING: Record<Step["kind"], string> = { upload: "import-upload", choose: "import-choose", preview: "import-preview", done: "import-done" };

/**
 * Phone (docs/mobile.md): the wizard's own tables become card rows below 768px, by classes only (the
 * same visual as the grid's cards: a primary line, then the details). Desktop keeps the table.
 */
const CARD_TABLE = "max-md:block";
const CARD_HEAD = "max-md:hidden";
const CARD_ROW = "max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-2 max-md:gap-y-1 max-md:border-b max-md:border-line2 max-md:py-2.5";
const CARD_CELL = "max-md:block max-md:min-w-0 max-md:border-0 max-md:p-0";

/** Rows a write can come from. */
const WRITES = (l: RowLabel) => l === "new" || l === "fill" || l === "update";

const str = (form: FormData, k: string) => {
  const v = form.get(k);
  return typeof v === "string" ? v : "";
};

/**
 * Import's wizard (Phase 12): Download (per section), Upload, Preview and
 * Apply, all in one form action (useFormAction) whose `intent` says the step,
 * so a refused guard becomes the wizard's message. The file goes from the
 * browser straight to storage through a URL the server signs; the actions see
 * only its name and size, then read it on the server.
 */
export function ImportWizard({ sections }: { sections: { key: ImportSection; label: string }[] }) {
  const gate = sections[0].key;
  const fileInput = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);

  async function preview(room: string, runId: string, choice: ImportSection | null, edits: Record<string, string>, round: number): Promise<WizardState> {
    const fd = new FormData();
    fd.set(ROOM_FIELD, room);
    fd.set("run_id", runId);
    if (choice) fd.set("section", choice);
    fd.set("edits", JSON.stringify(edits));
    const r = await previewImport(gate, fd);
    if (r.preview) return { step: { kind: "preview", preview: r.preview, choice, edits }, round };
    if (r.needsSection) return { step: { kind: "choose", ...r.needsSection }, round };
    return { step: { kind: "upload" }, error: r.error ?? "save_failed", round };
  }

  async function act(prev: WizardState, form: FormData): Promise<WizardState> {
    // The pressed button's intent comes after a form's hidden default in tree order.
    const intents = form.getAll("intent").filter((v): v is string => typeof v === "string");
    const intent = intents.at(-1) ?? "";
    const room = str(form, ROOM_FIELD);
    const round = prev.round + 1;
    if (intent === "reset") return { step: { kind: "upload" }, round };

    if (intent === "upload") {
      const file = fileInput.current?.files?.[0] ?? null;
      if (!file || file.name === "") return { ...prev, error: undefined, fieldErrors: { file: "required" }, round };
      if (file.size === 0) return { ...prev, error: undefined, fieldErrors: { file: "import_file_empty" }, round };
      const meta = new FormData();
      meta.set(ROOM_FIELD, room);
      meta.set("name", file.name);
      meta.set("size", String(file.size));
      const started = await startImportUpload(gate, meta);
      if (!started.ticket) return { ...prev, error: started.error, fieldErrors: started.fieldErrors, round };
      setProgress(0);
      try {
        const put = await putFile(started.ticket.signedUrl, file, started.ticket.contentType, setProgress);
        if (!put) return { ...prev, error: "upload_failed", fieldErrors: undefined, round };
        return await preview(room, started.ticket.runId, null, {}, round);
      } finally {
        setProgress(null);
      }
    }

    if (intent === "choose" && prev.step.kind === "choose") {
      const section = str(form, "section");
      if (!isImportSection(section)) return { ...prev, fieldErrors: { section: "required" }, round };
      return preview(room, prev.step.runId, section, {}, round);
    }

    if ((intent === "recheck" || intent === "apply") && prev.step.kind === "preview") {
      const step = prev.step;
      const edits = { ...step.edits };
      for (const [k, v] of form) if (k.startsWith("edit:") && typeof v === "string") edits[k.slice(5)] = v;
      if (intent === "recheck") {
        const next = await preview(room, step.preview.runId, step.choice, edits, round);
        return next.step.kind === "upload" ? { ...prev, error: next.error, round } : next;
      }
      const fd = new FormData();
      fd.set(ROOM_FIELD, room);
      fd.set("run_id", step.preview.runId);
      fd.set("edits", JSON.stringify(edits));
      fd.set("rows", JSON.stringify(form.getAll("row").map((v) => Number(v))));
      const r = await applyImport(step.preview.section, fd);
      if (!r.result) return { ...prev, error: r.error ?? "save_failed", round };
      return { step: { kind: "done", result: r.result, fileName: step.preview.fileName, error: r.error }, round };
    }
    return { ...prev, round };
  }

  const [state, formAction, pending] = useFormAction(act, START, REFUSAL);
  const step = state.step;

  // A step that replaces the one whose button had focus (Cancel, Apply, Continue, Check again)
  // would leave focus on the page's top: it goes to the new step's heading instead (FL-15).
  useEffect(() => {
    if (state.round === 0 || !focusIsLost()) return;
    const h = document.getElementById(STEP_HEADING[step.kind]);
    if (h) focusElement(h);
  }, [state.round, step.kind]);

  return (
    <div className="flex max-w-[1100px] flex-col gap-6">
      {step.kind === "upload" ? (
        <>
          <section aria-labelledby="import-download" className="flex flex-col gap-2">
            <h2 id="import-download" className="m-0 text-[15px] font-semibold">
              1. Download your data
            </h2>
            <p className="m-0 max-w-[720px] text-text2">
              Each file holds the records you have now, with room for more. Fill in empty cells or add rows, keep the hidden columns, and upload it back. Nothing is written until you check the preview and apply.
            </p>
            {sections.some((s) => s.key === "loads") ? (
              <p className="m-0 max-w-[720px] text-text2" data-import-history-hint>
                Loads (history) is a blank file for your past loads: one row per delivered or cancelled load. Import customers, drivers, trucks and trailers first. History counts in reports, but is not billed, paid or dispatched.
              </p>
            ) : null}
            {/* Phone: one full-width row per section, with the download mark at its end. */}
            <ul className="m-0 flex list-none flex-wrap gap-2 p-0 max-md:flex-col max-md:gap-0 max-md:overflow-hidden max-md:rounded-control max-md:border max-md:border-line">
              {sections.map((s) => (
                <li key={s.key} className="max-md:border-b max-md:border-line2 max-md:last:border-b-0">
                  <a
                    href={`/import/${s.key}/download`}
                    download
                    aria-label={s.key === "loads" ? `Download a blank file: ${s.label}` : `Download your data: ${s.label}`}
                    className="inline-flex items-center gap-1.5 rounded-control border border-line bg-raised px-2.5 py-1.5 text-text hover:bg-hover max-md:flex max-md:min-h-11 max-md:w-full max-md:justify-between max-md:rounded-none max-md:border-0 max-md:px-3 max-md:active:bg-hover"
                  >
                    {s.label}
                    <Icon name="download" className="text-muted md:hidden" />
                  </a>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="import-upload" className="flex flex-col gap-2">
            <h2 id="import-upload" className="m-0 text-[15px] font-semibold">
              2. Upload a file
            </h2>
            <form action={formAction} className="flex max-w-[480px] flex-col gap-2" aria-label="Upload a file">
              <RoomIdField />
              <input type="hidden" name="intent" value="upload" />
              <Field label="File" name="import-file" error={state.fieldErrors?.file ? errorMessage(state.fieldErrors.file) : undefined} hint="Excel (.xlsx) or CSV, up to 5 MB and 5,000 rows">
                <input
                  ref={fileInput}
                  id="import-file"
                  type="file"
                  accept={IMPORT_ACCEPT}
                  // Phone: a large, obvious target (people pick from Files or Drive), its button full height.
                  className="min-w-0 text-secondary text-text2 file:mr-2 file:rounded-small file:border file:border-line file:bg-raised file:px-2 file:py-1 file:text-text max-md:w-full max-md:rounded-control max-md:border max-md:border-dashed max-md:border-line max-md:bg-raised max-md:p-3 max-md:text-[15px] max-md:file:mr-3 max-md:file:min-h-11 max-md:file:rounded-control max-md:file:border-btn-bg max-md:file:bg-btn-bg max-md:file:px-4 max-md:file:font-semibold max-md:file:text-btn-fg"
                />
              </Field>
              {progress !== null ? (
                <div className="flex items-center gap-2">
                  <div role="progressbar" aria-label="Upload progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-pill bg-line">
                    <div className="h-full bg-btn-bg" style={{ width: `${progress}%` }} />
                  </div>
                  <span className="num whitespace-nowrap text-secondary text-muted">{progress < 100 ? `Uploading ${progress}%` : "Reading the file"}</span>
                </div>
              ) : null}
              <FormAlert state={{ error: state.error }} fields={[]} />
              <div className="max-md:[&>*]:w-full">
                <SubmitButton>Upload and check</SubmitButton>
              </div>
            </form>
          </section>
        </>
      ) : null}

      {step.kind === "choose" ? (
        <form action={formAction} className="flex max-w-[560px] flex-col gap-3" aria-label="Choose a section">
          <RoomIdField />
          <input type="hidden" name="intent" value="choose" />
          <h2 id="import-choose" className="m-0 text-[15px] font-semibold">
            Choose a section
          </h2>
          <p className="m-0 text-text2">
            We could not tell what <b className="text-text">{step.fileName}</b> holds. Choose the section it belongs to.
          </p>
          {step.headers.length > 0 ? <p className="m-0 text-secondary text-muted">Columns in the file: {step.headers.slice(0, 30).join(", ")}</p> : null}
          <Field label="Section" name="import-section" error={state.fieldErrors?.section ? errorMessage(state.fieldErrors.section) : undefined}>
            <Select id="import-section" name="section" defaultValue="">
              <option value="">Choose a section</option>
              {step.options.map((o) => (
                <option key={o} value={o}>
                  {SECTION_LABELS[o]}
                </option>
              ))}
            </Select>
          </Field>
          <FormAlert state={{ error: state.error }} fields={[]} />
          <div className="flex gap-2">
            <SubmitButton>Continue</SubmitButton>
            <ResetButton />
          </div>
        </form>
      ) : null}

      {step.kind === "preview" ? <Preview key={state.round} view={step.preview} formAction={formAction} pending={pending} error={state.error} /> : null}

      {step.kind === "done" ? <Done result={step.result} fileName={step.fileName} error={step.error} formAction={formAction} /> : null}
    </div>
  );
}

function ResetButton({ label = "Start over" }: { label?: string }) {
  return (
    <Button type="submit" variant="ghost" name="intent" value="reset" formNoValidate>
      {label}
    </Button>
  );
}

/** Step 3: what the file would do, row by row. Nothing is written yet. */
function Preview({ view, formAction, pending, error }: { view: PreviewView; formAction: (f: FormData) => void; pending: boolean; error?: string }) {
  const writable = view.counts.new + view.counts.fill + view.counts.update;
  // The load history only adds: New, Conflict and Error are its labels.
  const labels = view.section === "loads" ? LABEL_ORDER.filter((l) => l === "new" || l === "conflict" || l === "error") : LABEL_ORDER;
  const [chosen, setChosen] = useState<ReadonlySet<number>>(() => new Set(view.rows.filter(isPreselected).map((r) => r.row)));
  const [filter, setFilter] = useState<RowLabel | "all">("all");
  const shown = view.rows.filter((r) => filter === "all" || r.label === filter);
  const chosenWrites = view.rows.filter((r) => chosen.has(r.row) && WRITES(r.label)).length;
  const toggle = (row: number, on: boolean) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (on) next.add(row);
      else next.delete(row);
      return next;
    });
  /** Select all / none act on the rows shown (every row, or the ones the filter keeps). */
  const setShown = (on: boolean) =>
    setChosen((prev) => {
      const next = new Set(prev);
      for (const r of shown) {
        if (!isSelectable(r)) continue;
        if (on) next.add(r.row);
        else next.delete(r.row);
      }
      return next;
    });
  return (
    <form action={formAction} className="flex min-w-0 flex-col gap-4" aria-label="Preview">
      <RoomIdField />
      <div className="flex flex-col gap-1">
        <h2 id="import-preview" className="m-0 text-[15px] font-semibold [overflow-wrap:anywhere]">
          3. Check: {SECTION_LABELS[view.section]} from {view.fileName}
        </h2>
        <p className="m-0 text-text2">Nothing is written yet. Rows in conflict or with errors are left out; fix the file or the cells below and check again.</p>
        {view.section === "loads" ? <p className="m-0 text-text2">Each new row becomes a closed load, delivered or cancelled, with an Imported mark.</p> : null}
        {view.ignored.length > 0 ? <p className="m-0 text-secondary text-muted [overflow-wrap:anywhere]">Not loaded: {view.ignored.join(", ")}</p> : null}
      </div>

      {/* Phone: the counts are chips that filter the rows (the desktop's "Show" select); the chosen one again shows all rows. */}
      <div role="group" aria-label="Show rows by result" className="flex flex-wrap gap-2 md:hidden" data-import-chips>
        {LABEL_ORDER.filter((l) => view.counts[l] > 0).map((l) => (
          <button
            key={l}
            type="button"
            aria-pressed={filter === l}
            onClick={() => setFilter(filter === l ? "all" : l)}
            className={cx("inline-flex min-h-11 items-center gap-2 rounded-pill border px-3", filter === l ? "border-btn-bg bg-hover font-semibold text-text" : "border-line bg-raised text-text2")}
          >
            <Pill tone={TONE[l]}>{LABEL_TEXT[l]}</Pill>
            <span className="num font-semibold text-text">{view.counts[l]}</span>
          </button>
        ))}
        {view.untouched !== null ? (
          <p className="m-0 basis-full text-secondary text-text2">
            <span className="num font-semibold text-text">{view.untouched}</span> in TMS and not in the file stay as they are
          </p>
        ) : null}
      </div>
      <ul aria-label="Counts" className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1.5 p-0 max-md:hidden" data-import-counts>
        {labels.map((l) => (
          <li key={l} data-count={l} className="flex items-center gap-1.5">
            <Pill tone={TONE[l]}>{LABEL_TEXT[l]}</Pill>
            <span className="num font-semibold">{view.counts[l]}</span>
          </li>
        ))}
        {view.untouched !== null ? (
          <li data-count="untouched" className="text-text2">
            <span className="num font-semibold text-text">{view.untouched}</span> in TMS and not in the file stay as they are
          </li>
        ) : null}
      </ul>

      {view.errors.length > 0 ? (
        <section aria-labelledby="import-errors" className="flex flex-col gap-2 rounded-control border border-line p-3">
          <h3 id="import-errors" className="m-0 text-sm font-semibold">
            Cells to fix{view.errorCount > view.errors.length ? ` (first ${view.errors.length} of ${view.errorCount})` : ` (${view.errorCount})`}
          </h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {view.errors.map((e) => (
              <Field key={`${e.row}:${e.field}`} label={`Row ${e.row} · ${e.label}`} name={`import-edit-${e.row}-${e.field}`} error={e.message}>
                <Input name={`edit:${editKey(e.row, e.field)}`} defaultValue={e.value} />
              </Field>
            ))}
          </div>
          <div>
            <Button type="submit" name="intent" value="recheck" disabled={pending}>
              Check again
            </Button>
          </div>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-md:gap-x-1" data-import-row-tools>
        <Button type="button" size="sm" variant="ghost" onClick={() => setShown(true)}>
          Select all
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setShown(false)}>
          Select none
        </Button>
        <label className="ml-auto flex items-center gap-2 text-text2 max-md:hidden">
          Show
          <Select aria-label="Show rows" value={filter} onChange={(e) => setFilter(e.target.value as RowLabel | "all")} className="w-auto">
            <option value="all">All rows ({view.rows.length})</option>
            {labels.map((l) => (
              <option key={l} value={l}>
                {LABEL_TEXT[l]} ({view.counts[l]})
              </option>
            ))}
          </Select>
        </label>
      </div>

      <div className="min-w-0 overflow-x-auto">
        <table aria-label="Rows" className={cx("w-full table-fixed border-collapse text-left", CARD_TABLE)}>
          <colgroup className={CARD_HEAD}>
            <col className="w-8" />
            <col className="w-16" />
            <col className="w-[30%]" />
            <col className="w-44" />
            <col />
          </colgroup>
          <thead className={CARD_HEAD}>
            <tr>
              <th scope="col" className="border-b border-line py-2 pr-2 font-normal text-muted">
                <span className="sr-only">Write</span>
              </th>
              <th scope="col" className="border-b border-line px-2 py-2 font-normal text-muted">
                Row
              </th>
              <th scope="col" className="border-b border-line px-2 py-2 font-normal text-muted">
                Record
              </th>
              <th scope="col" className="border-b border-line px-2 py-2 font-normal text-muted">
                Result
              </th>
              <th scope="col" className="border-b border-line px-2 py-2 font-normal text-muted">
                Details
              </th>
            </tr>
          </thead>
          <tbody className={CARD_TABLE}>
            {view.rows.map((r) => {
              const details = [
                r.changed.length > 0 && (r.label === "fill" || r.label === "update") ? `${r.label === "fill" ? "Fills" : "Updates"}: ${r.changed.join(", ")}` : null,
                r.kept.length > 0 ? `Kept: ${r.kept.join(", ")}` : null,
                r.conflict,
                ...r.errors,
                r.note,
                r.unknownId,
              ].filter((x): x is string => !!x);
              // A row the filter leaves out stays in the form (hidden), so its tick still counts.
              return (
                // Phone card: the tick, "Row 12", the record and its result, then the details under them.
                <tr key={r.row} data-row={r.row} data-label={r.label} hidden={filter !== "all" && r.label !== filter} className={CARD_ROW}>
                  <td className={cx("border-b border-line py-2 pr-2 align-top", CARD_CELL, "max-md:-my-2 max-md:-ml-3")}>
                    {/* The label is the phone's 44px target around the box; it has no box of its own on a desktop. */}
                    <label className="contents max-md:flex max-md:size-11 max-md:items-center max-md:justify-center">
                    <input
                      type="checkbox"
                      name="row"
                      value={r.row}
                      checked={isSelectable(r) && chosen.has(r.row)}
                      onChange={(e) => toggle(r.row, e.target.checked)}
                      disabled={!isSelectable(r)}
                      aria-label={`Write row ${r.row}`}
                      className="size-3.5 cursor-pointer accent-[var(--btn-bg)] disabled:cursor-not-allowed max-md:size-5"
                    />
                    </label>
                  </td>
                  <td className={cx("num border-b border-line px-2 py-2 align-top text-text2", CARD_CELL, "max-md:text-secondary")}>
                    <span className="md:hidden">Row </span>
                    {r.row}
                  </td>
                  <td className={cx("truncate border-b border-line px-2 py-2 align-top font-semibold", CARD_CELL, "max-md:flex-1")} title={r.record}>
                    {r.record}
                  </td>
                  <td className={cx("border-b border-line px-2 py-2 align-top whitespace-nowrap", CARD_CELL)}>
                    <Pill tone={TONE[r.label]}>{r.text}</Pill>
                  </td>
                  <td className={cx("border-b border-line px-2 py-2 align-top [overflow-wrap:anywhere]", r.label === "conflict" || r.label === "error" ? "text-bad" : "text-text2", CARD_CELL, "max-md:basis-full max-md:pl-10 max-md:text-secondary")}>
                    {details.length > 0 ? details.map((d) => <div key={d}>{d}</div>) : <span className="text-muted">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {shown.length === 0 ? <p className="m-0 py-2 text-text2">No rows with this label.</p> : null}
      </div>

      <FormAlert state={{ error }} fields={[]} />
      {/* Phone: the bar sticks to the bottom of the page's scroll, so Apply and Cancel are in reach from any row. */}
      <div className="flex flex-wrap items-center gap-2 max-md:sticky max-md:bottom-0 max-md:z-10 max-md:-mx-[18px] max-md:-mb-4 max-md:border-t max-md:border-line max-md:bg-bg max-md:px-[18px] max-md:py-2 max-md:[&>button]:flex-1">
        <Button type="submit" variant="primary" name="intent" value="apply" disabled={pending || chosenWrites === 0} aria-busy={pending || undefined} aria-describedby="import-apply-hint">
          Apply chosen rows
        </Button>
        <ResetButton label="Cancel" />
        <span id="import-apply-hint" className="text-text2 max-md:order-first max-md:basis-full max-md:text-secondary">
          {writable === 0 ? "Nothing to write." : chosenWrites === 0 ? "Choose at least one row." : `${chosenWrites} row${chosenWrites === 1 ? "" : "s"} to write.`}
        </span>
      </div>
    </form>
  );
}

/** Step 4: what was written, row by row. */
function Done({ result, fileName, error, formAction }: { result: NonNullable<ApplyState["result"]>; fileName: string; error?: string; formAction: (f: FormData) => void }) {
  return (
    <form action={formAction} className="flex flex-col gap-4" aria-label="Import result">
      <RoomIdField />
      <div className="flex flex-col gap-1">
        <h2 id="import-done" className="m-0 text-[15px] font-semibold [overflow-wrap:anywhere]">
          Done: {fileName}
        </h2>
        <p role="status" className="m-0 text-text2" data-import-result>
          {countsText(result.counts)}
        </p>
        <FormAlert state={{ error }} fields={[]} />
      </div>
      <div className="flex flex-wrap gap-2 max-md:gap-x-4 max-md:[&>a]:inline-flex max-md:[&>a]:min-h-11 max-md:[&>a]:items-center">
        <Link href={SECTION_PATHS[result.section]} className="underline">
          Open {SECTION_LABELS[result.section].toLowerCase()}
        </Link>
        <Link href="/import/runs" className="underline">
          Import history
        </Link>
      </div>
      <div className="min-w-0 overflow-x-auto">
        <table aria-label="Result" className={cx("w-full table-fixed border-collapse text-left", CARD_TABLE)}>
          <colgroup className={CARD_HEAD}>
            <col className="w-16" />
            <col className="w-[30%]" />
            <col className="w-36" />
            <col />
          </colgroup>
          <thead className={CARD_HEAD}>
            <tr>
              {["Row", "Record", "Result", "Details"].map((h) => (
                <th key={h} scope="col" className="border-b border-line px-2 py-2 font-normal text-muted first:pl-0">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={CARD_TABLE}>
            {result.rows.map((r) => (
              <tr key={r.row} data-row={r.row} data-outcome={r.outcome} className={CARD_ROW}>
                <td className={cx("num border-b border-line py-2 pr-2 align-top text-text2", CARD_CELL, "max-md:text-secondary")}>
                  <span className="md:hidden">Row </span>
                  {r.row}
                </td>
                <td className={cx("truncate border-b border-line px-2 py-2 align-top font-semibold", CARD_CELL, "max-md:flex-1")} title={r.record}>
                  {r.record}
                </td>
                <td className={cx("border-b border-line px-2 py-2 align-top whitespace-nowrap", CARD_CELL)}>
                  <Pill tone={outcomeTone(r.outcome)}>{OUTCOME_TEXT[r.outcome] ?? r.outcome}</Pill>
                </td>
                <td className={cx("border-b border-line px-2 py-2 align-top [overflow-wrap:anywhere]", outcomeTone(r.outcome) === "bad" ? "text-bad" : "text-text2", CARD_CELL, "max-md:basis-full max-md:text-secondary max-md:empty:hidden")}>
                  {r.reason ?? ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <Button type="submit" name="intent" value="reset">
          Import another file
        </Button>
      </div>
    </form>
  );
}
