"use client";

import Image from "next/image";
import { useState, type ReactNode } from "react";
import { DetailSection } from "@/components/masterdata/detail-blocks";

/**
 * The unit card's "Camera" section: the truck's last road camera still as a
 * 160×90 thumbnail that opens the picture in a new tab, with its caption. A
 * picture the image route refuses (its 404) or the browser cannot show hides
 * the whole section, heading and caption included, never a broken image. The
 * refusal is remembered for this address only: a newer still (its address
 * carries the still's time) is tried again.
 */
export function CameraStill({ href, caption }: { href: string; caption: string }): ReactNode {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === href) return null;
  return (
    <DetailSection title="Camera">
      <div data-unit-still className="flex flex-col gap-1">
        <a href={href} target="_blank" rel="noopener noreferrer" className="block w-fit">
          {/* unoptimized: the image optimizer must never fetch the guarded route. */}
          <Image
            src={href}
            alt="Road camera still"
            width={160}
            height={90}
            loading="eager"
            unoptimized
            onError={() => setFailed(href)}
            className="block h-[90px] w-[160px] rounded-md border border-line object-cover"
          />
        </a>
        <span className="num text-secondary text-muted">{caption}</span>
      </div>
    </DetailSection>
  );
}
