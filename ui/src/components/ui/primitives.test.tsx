import { screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "@/test/render";
import { Button } from "./button";
import { Input } from "./input";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "./number-field";
import { Select, SelectTrigger, SelectValue } from "./select";
import { Tabs, TabsList, TabsPanel, TabsTab } from "./tabs";

describe("Tabs", () => {
  function renderTabs() {
    return renderWithProviders(
      <Tabs defaultValue="errors">
        <TabsList aria-label="Recent activity">
          <TabsTab value="errors">Recent errors</TabsTab>
          <TabsTab value="requests">Recent requests</TabsTab>
        </TabsList>
        <TabsPanel value="errors">
          <p>Errors</p>
        </TabsPanel>
      </Tabs>,
    );
  }

  it("shows a focus outline on the tab panel, which is a tab stop", async () => {
    const { user } = renderTabs();
    screen.getByRole("tab", { name: "Recent errors" }).focus();
    await user.tab();
    const panel = screen.getByRole("tabpanel");
    expect(document.activeElement).toBe(panel);
  });
});

describe("Input", () => {
  it("grows to the touch heights of the buttons, border included: 40 px, 36 px sm", () => {
    renderWithProviders(
      <>
        <Input aria-label="Search" />
        <Input aria-label="Rule" size="sm" />
      </>,
    );
    expect(screen.getByRole("textbox", { name: "Search" }).className).toContain(
      "pointer-coarse:h-9.5",
    );
    expect(screen.getByRole("textbox", { name: "Rule" }).className).toContain(
      "pointer-coarse:h-8.5",
    );
  });
});

function SaveButton({ onSave }: { onSave: () => void }) {
  const [saving, setSaving] = useState(false);
  return (
    <Button
      loading={saving}
      onClick={() => {
        onSave();
        setSaving(true);
      }}
    >
      Save
    </Button>
  );
}

describe("Button", () => {
  it("keeps focus while loading, is busy, and ignores further clicks", async () => {
    const onSave = vi.fn();
    const { user } = renderWithProviders(<SaveButton onSave={onSave} />);
    const button = screen.getByRole("button", { name: "Save" });
    await user.click(button);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(button).not.toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(document.activeElement).toBe(button);
    expect(button).toHaveTextContent("Save");
    await user.keyboard("{Enter}");
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button);
  });

  it("shows loadingText in place of the label while loading", () => {
    renderWithProviders(
      <Button loading loadingText="Saving…">
        Save
      </Button>,
    );
    expect(screen.getByRole("button", { name: "Saving…" })).toBeInTheDocument();
  });
});

describe("SelectTrigger", () => {
  it("is a full-width field by default and as wide as its value with fit=content", () => {
    renderWithProviders(
      <>
        <Select defaultValue="25" items={{ "25": "25 / page" }}>
          <SelectTrigger aria-label="Rows" fit="content">
            <SelectValue />
          </SelectTrigger>
        </Select>
        <Select defaultValue="all" items={{ all: "All" }}>
          <SelectTrigger aria-label="Status">
            <SelectValue />
          </SelectTrigger>
        </Select>
      </>,
    );
    const rows = screen.getByRole("combobox", { name: "Rows" });
    expect(rows.className).toContain("w-fit");
    expect(rows.className.split(" ")).not.toContain("w-full");
    expect(rows.className).not.toContain("min-w-36");
    const status = screen.getByRole("combobox", { name: "Status" });
    expect(status.className.split(" ")).toContain("w-full");
  });
});

describe("NumberField", () => {
  it("labels the steppers in the UI language", () => {
    renderWithProviders(
      <NumberField aria-label="Weight" defaultValue={1}>
        <NumberFieldGroup>
          <NumberFieldDecrement />
          <NumberFieldInput aria-label="Weight" />
          <NumberFieldIncrement />
        </NumberFieldGroup>
      </NumberField>,
      { lang: "zh" },
    );
    expect(screen.getByRole("button", { name: "减少" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "增加" })).toBeInTheDocument();
  });
});
