"use client";

import { Component, type ReactNode } from "react";
import { errorMessage } from "@/lib/errors/messages";

/**
 * Error boundary of the Trucks section (fix round 2, ruling 3): a throw while
 * rendering the section, on the server (streamed in) or in its client parts,
 * shows the section's own error text (telematics_trucks_internal: a render
 * failure is not Samsara's, so not the fetch's sentence), and never replaces the page. It takes no
 * props but its children, and never shows the error's message.
 */
export class TrucksBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    if (this.state.failed) return <p className="m-0 text-text2">{errorMessage("telematics_trucks_internal")}</p>;
    return this.props.children;
  }
}
