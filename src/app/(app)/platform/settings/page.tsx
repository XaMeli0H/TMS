import type { Metadata } from "next";
import { AnthropicKeyForm } from "@/components/platform/anthropic-key-form";
import { SpeedCheck } from "@/components/platform/speed-check";
import { TopBar } from "@/components/shell/top-bar";
import { requirePlatform } from "@/lib/auth/guards";
import { rateConUsage } from "@/lib/platform/rate-con-usage";
import { anthropicKeyConfigured } from "@/lib/platform/secrets";

export const metadata: Metadata = { title: "Settings · Platform · TMS" };

const TH = "border-b border-line px-2 py-1.5 text-left text-label font-normal uppercase tracking-[.07em] text-muted";
const TD = "border-b border-line2 px-2 py-1.5 align-top";
const n = (v: number) => v.toLocaleString("en-US");

/** Platform settings: the Anthropic key every room's rate confirmation reads use, how much they read, and the speed check. */
export default async function PlatformSettingsPage() {
  await requirePlatform({ page: true });
  const [isSet, usage] = await Promise.all([anthropicKeyConfigured(), rateConUsage(30)]);
  return (
    <>
      <TopBar title="Settings" />
      <div className="min-h-0 flex-1 overflow-auto px-[18px] py-4">
        <div className="flex max-w-[640px] flex-col gap-6">
          <AnthropicKeyForm isSet={isSet} />
          <section className="flex flex-col gap-2">
            <h2 className="m-0 text-base font-semibold text-text">Rate confirmation reads, last 30 days</h2>
            {usage.length === 0 ? (
              <p className="m-0 text-secondary text-muted">No reads yet</p>
            ) : (
              <table className="w-full border-collapse text-text">
                <thead>
                  <tr>
                    <th className={TH}>Room</th>
                    <th className={`${TH} text-right`}>Reads</th>
                    <th className={`${TH} text-right`}>Input tokens</th>
                    <th className={`${TH} text-right`}>Output tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.map((u) => (
                    <tr key={u.organizationId}>
                      <td className={TD}>{u.roomName}</td>
                      <td className={`${TD} num text-right`}>{n(u.reads)}</td>
                      <td className={`${TD} num text-right`}>{n(u.inputTokens)}</td>
                      <td className={`${TD} num text-right`}>{n(u.outputTokens)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
          <SpeedCheck />
        </div>
      </div>
    </>
  );
}
