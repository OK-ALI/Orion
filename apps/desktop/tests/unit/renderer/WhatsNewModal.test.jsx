import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import WhatsNewModal from "../../../src/renderer/app/components/WhatsNewModal";

describe("Orion v4 adaptive Welcome", () => {
  it("presents both worlds and routes through explicit actions", () => {
    const enterMusic = vi.fn();
    const continueCinema = vi.fn();
    render(<WhatsNewModal version="4.0.0" audience="new" onEnterMusic={enterMusic} onContinueCinema={continueCinema} />);
    expect(screen.getByRole("heading", { name: "Two worlds. One Orion." })).toBeInTheDocument();
    expect(screen.getByText("Music Planet")).toBeInTheDocument();
    expect(screen.getByText("Cinema")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Enter Music Planet/i }));
    fireEvent.click(screen.getByRole("button", { name: "Continue to Orion" }));
    expect(enterMusic).toHaveBeenCalledOnce();
    expect(continueCinema).toHaveBeenCalledOnce();
  });
});
