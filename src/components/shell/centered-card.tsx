import type { ReactNode } from "react";

/** One card in the middle of the screen (sign-in, set password, no room), or of the shell's page area with `inShell`. */
export function CenteredCard({ title, children, inShell = false }: { title: string; children: ReactNode; inShell?: boolean }) {
  const Root = inShell ? "div" : "main";
  return (
    <Root className={inShell ? "flex flex-1 items-center justify-center p-4" : "flex min-h-dvh items-center justify-center bg-panel p-4"}>
      <div className="flex w-full max-w-[360px] flex-col gap-4 rounded-panel border border-line bg-raised p-6 shadow-pop">
        <div className="flex flex-col gap-1">
          {inShell ? null : <div className="text-[15px] font-bold tracking-[-.02em]">TMS</div>}
          <h1 className="m-0 text-[17px] font-[650] tracking-[-.015em]">{title}</h1>
        </div>
        {children}
      </div>
    </Root>
  );
}
