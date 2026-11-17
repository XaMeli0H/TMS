import type { ReactNode } from "react";

/**
 * One card in the middle of the screen (sign-in, set password, no room), or of the shell's page area with `inShell`.
 * Phone (docs/mobile.md): the card is the page — full width on the page colour, from the top, clear of the notch.
 */
export function CenteredCard({ title, children, inShell = false }: { title: string; children: ReactNode; inShell?: boolean }) {
  const Root = inShell ? "div" : "main";
  return (
    <Root
      className={
        inShell
          ? "flex flex-1 items-center justify-center p-4 max-md:items-start max-md:p-0"
          : "flex min-h-dvh items-center justify-center bg-panel p-4 max-md:items-start max-md:bg-bg max-md:p-0 max-md:pt-safe max-md:pb-safe max-md:pl-safe max-md:pr-safe"
      }
    >
      <div className="flex w-full max-w-[360px] flex-col gap-4 rounded-panel border border-line bg-raised p-6 shadow-pop max-md:max-w-[480px] max-md:rounded-none max-md:border-0 max-md:bg-bg max-md:px-5 max-md:pt-10 max-md:shadow-none">
        <div className="flex flex-col gap-1">
          {inShell ? null : <div className="text-[15px] font-bold tracking-[-.02em]">TMS</div>}
          <h1 className="m-0 text-[17px] font-[650] tracking-[-.015em]">{title}</h1>
        </div>
        {children}
      </div>
    </Root>
  );
}
