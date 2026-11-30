"use client";

import { Component, type ReactNode } from "react";
import { errorMessage } from "@/lib/errors/messages";

/**
 * Error boundary of the Trailers section, as TrucksBoundary is of the Trucks
 * one: a throw while rendering the section shows the section's own sentence
 * (telematics_trailers_internal, said of the trailer list) and never replaces
 * the page or the Trucks section. It takes no props but its children, and
 * never shows the error's message.
 */
export class TrailersBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    if (this.state.failed) return <p className="m-0 text-text2">{errorMessage("telematics_trailers_internal")}</p>;
    return this.props.children;
  }
}
