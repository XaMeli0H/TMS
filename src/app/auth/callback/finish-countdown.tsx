"use client";

import { useEffect, useRef, useState } from "react";
import { SubmitButton } from "@/components/ui/submit-button";

/**
 * Step 2 of a one-time link: counts down the server's wait, then submits the
 * surrounding form by itself. Without JavaScript the text asks for a press
 * after that many seconds (the server refuses an early press and comes back here).
 */
export function FinishCountdown({ seconds }: { seconds: number }) {
  const [left, setLeft] = useState(seconds);
  const ref = useRef<HTMLDivElement>(null);
  const sent = useRef(false);

  useEffect(() => {
    if (left <= 0) {
      if (!sent.current) {
        sent.current = true;
        ref.current?.closest("form")?.requestSubmit();
      }
      return;
    }
    const t = setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [left]);

  return (
    <div ref={ref} className="flex flex-col gap-3">
      <p role="status" className="m-0 text-text2">
        {left > 0 ? `This takes a few seconds. Continuing in ${left} s.` : "Continuing…"}
      </p>
      <noscript>
        <p className="m-0 text-text2">Press Continue in {seconds} seconds.</p>
      </noscript>
      <SubmitButton>Continue</SubmitButton>
    </div>
  );
}
