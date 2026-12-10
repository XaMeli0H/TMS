import { devToolsEnabled } from "@/lib/auth/public-paths";
import { notFound } from "next/navigation";
import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Icon, type IconName } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Pill } from "@/components/ui/pill";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { StatusDot } from "@/components/ui/status-dot";
import { SubmitButton } from "@/components/ui/submit-button";
import { Tabs } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ComboboxDemo, DialogComboboxDemo, LiveComboboxDemo } from "./combobox-demo";
import { GridDemo } from "./grid-demo";

const ICONS: IconName[] = [
  "box", "cal", "pin", "user", "truck", "trailer", "building", "flag", "dollar", "wallet", "shield", "wrench", "chart", "search", "doc",
  "chevron-left", "chevron-right", "chevron-down", "x", "plus", "check", "sun", "moon", "more", "settings", "users", "logout", "home",
];

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h3 className="m-0 text-label font-normal uppercase tracking-[.07em] text-muted">{title}</h3>
      {children}
    </section>
  );
}

function Gallery({ theme }: { theme: "light" | "dark" }) {
  return (
    <div data-theme={theme} className="flex min-w-0 flex-1 flex-col gap-6 border border-line p-5">
      <h2 className="m-0 text-[17px] font-semibold tracking-tight">{theme === "light" ? "Light" : "Dark"}</h2>

      <Block title="Buttons">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary">Primary</Button>
          <Button>Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="primary">Primary sm</Button>
          <Button size="sm">Secondary sm</Button>
          <Button size="sm" variant="ghost">Ghost sm</Button>
          <Button size="sm" variant="danger">Danger sm</Button>
        </div>
        <Link href="/dev/ui?dialog=1" className={buttonClass("secondary", "md", "w-fit")}>Open dialog</Link>
        <form className="flex items-center gap-2">
          <SubmitButton>Submit</SubmitButton>
          <Spinner />
        </form>
      </Block>

      <Block title="Fields">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Load number" name={`load-${theme}`} hint="Shown on the rate confirmation.">
            <Input name={`load-${theme}`} placeholder="L-10482" />
          </Field>
          <Field label="Origin state" name={`state-${theme}`} error="Pick a state.">
            <Select name={`state-${theme}`} defaultValue="">
              <option value="">Choose</option>
              <option value="TX">TX</option>
              <option value="IL">IL</option>
            </Select>
          </Field>
          <Field label="Notes" name={`notes-${theme}`}>
            <Textarea name={`notes-${theme}`} defaultValue="Dock opens at 06:00." />
          </Field>
          <div className="flex flex-col justify-end gap-2">
            <Checkbox name={`hazmat-${theme}`} label="Hazmat" defaultChecked />
            <Checkbox name={`team-${theme}`} label="Team driven" />
            <Field label="Disabled" name={`dis-${theme}`}>
              <Input name={`dis-${theme}`} disabled defaultValue="Locked" />
            </Field>
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-control border border-line bg-raised px-2.5 py-1.5 text-muted">
          <Icon name="search" />
          <span>Search loads, drivers</span>
          <span className="ml-auto"><Kbd>/</Kbd></span>
        </div>
      </Block>

      <Block title="Combobox">
        <ComboboxDemo theme={theme} />
        {theme === "light" ? <LiveComboboxDemo /> : null}
      </Block>

      <Block title="Tabs and segmented">
        <Tabs
          active="open"
          items={[
            { key: "open", label: "Open", href: "/dev/ui", count: 24 },
            { key: "moving", label: "In transit", href: "/dev/ui", count: 9 },
            { key: "done", label: "Delivered", href: "/dev/ui" },
          ]}
        />
        <div>
          <Segmented name={`theme-${theme}`} value="system" options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
        </div>
      </Block>

      <Block title="Pills and dots">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone="ok">On time</Pill>
          <Pill tone="warn">At risk</Pill>
          <Pill tone="bad">Late</Pill>
          <Pill tone="neutral">Draft</Pill>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          {(["ok", "warn", "bad", "blue", "teal", "idle"] as const).map((t) => (
            <span key={t} className="inline-flex items-center gap-[7px]"><StatusDot tone={t} />{t}</span>
          ))}
        </div>
        <p className="m-0 text-text2">Secondary text. <span className="text-muted">Muted text.</span> <span className="num">1,234.5 mi</span></p>
      </Block>

      <Block title="Icons">
        <div className="flex flex-wrap gap-3 text-text2">
          {ICONS.map((n) => (
            <span key={n} title={n}><Icon name={n} /></span>
          ))}
        </div>
      </Block>

      <Block title="Empty state">
        <div className="rounded-control border border-line">
          <EmptyState title="No loads yet" body="Create the first load to see it here." action={<Button variant="primary">New load</Button>} />
        </div>
      </Block>
    </div>
  );
}

export default async function UiGalleryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!devToolsEnabled(process.env.NODE_ENV)) notFound();
  const params = await searchParams;
  const dialog = params.dialog;
  return (
    <main className="flex flex-col">
      <Dialog open={dialog === "1"} title="Edit load" closeHref="/dev/ui">
        <p className="m-0 mb-3 text-text2">Dialog body. Esc, the close link and a click outside return to the gallery.</p>
        <Field label="Load number" name="dialog-load">
          <Input name="dialog-load" defaultValue="L-10482" />
        </Field>
        <div className="mt-3">
          <DialogComboboxDemo />
        </div>
      </Dialog>
      <div className="flex gap-0">
        <Gallery theme="light" />
        <Gallery theme="dark" />
      </div>
      {(["light", "dark"] as const).map((theme) => (
        <section key={theme} data-theme={theme} className="flex h-160 flex-col border border-line">
          <h2 className="m-0 px-[18px] py-3 text-[17px] font-semibold tracking-tight">Data grid, {theme}</h2>
          <GridDemo searchParams={params} withPanel={theme === "light"} />
        </section>
      ))}
    </main>
  );
}
