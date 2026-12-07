"use client";

import Image from "next/image";
import type { ReactNode } from "react";
import { Dialog } from "@/components/ui/dialog";

/**
 * The road camera still at full size, over the unit card (colleague point 16). Esc and
 * Close shut it; "Open in a new tab" keeps the old way of looking at the picture.
 */
export function StillDialog({ open, href, caption, onClose }: { open: boolean; href: string; caption: string; onClose: () => void }): ReactNode {
  return (
    <Dialog open={open} title="Road camera" onClose={onClose} width="lg">
      <div className="flex flex-col gap-2">
        {/* unoptimized: the image optimizer must never fetch the guarded route. */}
        <Image
          src={href}
          alt="Road camera still, full size"
          width={1280}
          height={720}
          unoptimized
          className="block h-auto w-full rounded-md border border-line object-contain"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="num text-secondary text-muted">{caption}</span>
          <a href={href} target="_blank" rel="noopener noreferrer" className="text-secondary font-semibold underline-offset-2 hover:underline">
            Open in a new tab
          </a>
        </div>
      </div>
    </Dialog>
  );
}
