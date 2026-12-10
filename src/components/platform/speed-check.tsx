"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { formatSpeedReport, summarize, type SpeedProbe, type SpeedRow, type SpeedRun } from "@/lib/platform/speed";

const ROUNDS = 5;
const TH = "border-b border-line px-2 py-1.5 text-left text-label font-normal uppercase tracking-[.07em] text-muted";
const TD = "border-b border-line2 px-2 py-1.5 align-top";

/** One request, timed in the browser; null and an error line when it fails. */
async function timed(url: string, errors: string[], label: string, init?: RequestInit) {
  const start = performance.now();
  try {
    const res = await fetch(url, { cache: "no-store", ...init });
    const head = performance.now() - start;
    const body = await res.text();
    const full = performance.now() - start;
    if (!res.ok) {
      errors.push(
        res.type === "opaqueredirect"
          ? `${label}: sends elsewhere, choose a room first`
          : `${label}: status ${res.status}`,
      );
      return null;
    }
    return { head, full, body };
  } catch (e) {
    errors.push(`${label}: ${e instanceof Error ? e.message : "request failed"}`);
    return null;
  }
}

async function runCheck(): Promise<SpeedRun> {
  const errors: string[] = [];
  const ping: (number | null)[] = [];
  const auth: (number | null)[] = [];
  const db: (number | null)[] = [];
  const loadsHead: (number | null)[] = [];
  const loadsFull: (number | null)[] = [];
  let region = "unknown";
  let alg = "unknown";
  let coldRounds = 0;

  for (let i = 0; i < ROUNDS; i++) {
    const p = await timed("/api/platform/speed?step=ping", errors, "Server round trip");
    ping.push(p ? p.full : null);
    if (p) {
      const probe = JSON.parse(p.body) as SpeedProbe;
      region = probe.region;
      if (probe.cold) coldRounds++;
    }
    const q = await timed("/api/platform/speed?step=parts", errors, "Server parts");
    const parts = q ? (JSON.parse(q.body) as SpeedProbe) : null;
    if (parts?.cold) coldRounds++;
    auth.push(parts?.parts?.getUser ?? null);
    db.push(parts?.parts?.db ?? null);
    if (parts?.alg) alg = parts.alg;
    const l = await timed("/loads", errors, "Loads page", { redirect: "manual" });
    loadsHead.push(l ? l.head : null);
    loadsFull.push(l ? l.full : null);
  }

  const rows: SpeedRow[] = [
    { label: "Server round trip (with the sign-in check)", total: ping, server: [] },
    { label: "Sign-in check on the server (Auth)", total: auth, server: [] },
    { label: "One database read on the server", total: db, server: [] },
    { label: "Loads page, first byte", total: loadsHead, server: [] },
    { label: "Loads page, complete", total: loadsFull, server: [] },
  ];
  return { at: new Date().toISOString(), rounds: ROUNDS, region, alg, coldRounds, rows, errors: [...new Set(errors)] };
}

/** Platform settings: measures from this browser where the time of a page goes. Reads nothing of a room, writes nothing. */
export function SpeedCheck() {
  const [run, setRun] = useState<SpeedRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");

  async function start() {
    setBusy(true);
    setCopied("no");
    try {
      setRun(await runCheck());
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!run) return;
    const text = formatSpeedReport(run);
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      // The clipboard API is refused without focus or permission: the old way still copies a selection.
      const area = document.createElement("textarea");
      area.value = text;
      document.body.append(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      setCopied(ok ? "yes" : "failed");
    }
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby="speed-check-title">
      <h2 id="speed-check-title" className="m-0 text-base font-semibold text-text">
        Speed check
      </h2>
      <p className="m-0 text-secondary text-text2">
        Measures from this browser, {ROUNDS} rounds, where the time of a page goes. Reads and changes no data.
      </p>
      <div className="flex gap-2">
        <Button variant="primary" onClick={start} disabled={busy}>
          {busy ? "Measuring" : "Run"}
        </Button>
        {run && (
          <Button onClick={copy} disabled={busy}>
            {copied === "yes" ? "Copied" : copied === "failed" ? "Copy failed, select the table" : "Copy results"}
          </Button>
        )}
      </div>
      {run && (
        <>
          <p className="m-0 text-secondary text-text2">
            Server {run.region} · sign-in {run.alg} · cold starts {run.coldRounds}
          </p>
          <table className="w-full border-collapse text-text">
            <thead>
              <tr>
                <th className={TH}>Measure</th>
                <th className={`${TH} text-right`}>Median, ms</th>
                <th className={`${TH} text-right`}>Fastest</th>
                <th className={`${TH} text-right`}>Slowest</th>
              </tr>
            </thead>
            <tbody>
              {run.rows.map((row) => {
                const s = summarize(row.total);
                return (
                  <tr key={row.label}>
                    <td className={TD}>{row.label}</td>
                    <td className={`${TD} num text-right`}>{s ? s.median : "—"}</td>
                    <td className={`${TD} num text-right`}>{s ? s.min : "—"}</td>
                    <td className={`${TD} num text-right`}>{s ? s.max : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {run.errors.length > 0 && (
            <ul className="m-0 pl-4 text-secondary text-bad">
              {run.errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
