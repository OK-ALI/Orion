import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import GlimpseSettingsSection from "../../../src/renderer/features/settings/sections/GlimpseSettingsSection";
import { GLIMPSE_PREFS_KEY } from "../../../src/renderer/features/glimpse/glimpseDesktopIntelligence";

describe("GlimpseSettingsSection", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("renders all 7 titles and working toggle switches using real CleanRow/Toggle props", () => {
    render(<GlimpseSettingsSection />);

    const titles = [
      "Start muted",
      "Auto-advance",
      "Ambient glow",
      "Remember my place",
      "Smart recommendations",
      "Use my Library",
      "Prioritize scenes & clips",
    ];
    for (const title of titles) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }

    const switches = screen.getAllByRole("switch");
    expect(switches).toHaveLength(7);

    const startMuted = screen.getByRole("switch", { name: "Glimpse: Start muted" });
    expect(startMuted).toHaveAttribute("aria-checked", "true");
    fireEvent.click(startMuted);
    expect(startMuted).toHaveAttribute("aria-checked", "false");
    expect(JSON.parse(localStorage.getItem(GLIMPSE_PREFS_KEY)).startMuted).toBe(false);

    const smartRec = screen.getByRole("switch", { name: "Glimpse: Smart recommendations" });
    const useLib = screen.getByRole("switch", { name: "Glimpse: Use my Library" });
    expect(useLib).not.toBeDisabled();
    fireEvent.click(smartRec);
    expect(useLib).toBeDisabled();
  });
});
