import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AccountBonus } from "@/lib/api/types";
import { makeAccount } from "@/lib/mocks/fixtures";
import { renderWithProviders } from "@/test/render";
import { AccountFlags } from "../account-cells";
import { BonusCredits } from "./bonus-credits";

const DAY = 86_400;
const nowSec = () => Math.floor(Date.now() / 1000);

function bonus(overrides: Partial<AccountBonus> = {}): AccountBonus {
  return {
    code: "upgrade#0",
    type: "FIRST_UPGRADE_TRIAL",
    name: "Upgrade trial",
    usageCurrent: 120.5,
    usageLimit: 500,
    status: "ACTIVE",
    expiresAt: nowSec() + 300 * DAY,
    ...overrides,
  };
}

describe("BonusCredits", () => {
  it("shows each bonus with its credits and when it expires", () => {
    renderWithProviders(
      <BonusCredits
        bonuses={[
          bonus(),
          bonus({
            code: "promo#0",
            type: "PROMOTION",
            name: "Launch week credits",
            expiresAt: nowSec() - 5 * DAY,
          }),
          bonus({
            code: "referral#0",
            type: "REFERRAL",
            name: "",
            status: "PENDING",
            expiresAt: 0,
          }),
        ]}
      />,
    );
    expect(screen.getByRole("heading", { name: "Bonus credits" })).toBeInTheDocument();
    const [trial, promo, pending] = screen.getAllByRole("listitem");
    expect(within(trial).getByRole("meter", { name: "Trial credits" })).toBeInTheDocument();
    expect(trial).toHaveTextContent("120.5 / 500");
    expect(trial).toHaveTextContent(/Expires .* · in 10 months/);
    expect(within(promo).getByRole("meter", { name: "Launch week credits" })).toBeInTheDocument();
    expect(promo).toHaveTextContent("Expired 5 days ago");
    expect(within(pending).getByRole("meter", { name: "referral#0" })).toBeInTheDocument();
    expect(pending).toHaveTextContent("Inactive");
  });

  it("renders nothing without a bonus", () => {
    const { container } = renderWithProviders(<BonusCredits bonuses={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("AccountFlags bonus", () => {
  it("names the bonus credits left, and nothing once none are", () => {
    const { unmount } = renderWithProviders(
      <AccountFlags
        account={makeAccount({
          bonuses: [bonus(), bonus({ code: "b#1", usageCurrent: 0, usageLimit: 1 })],
        })}
      />,
    );
    expect(screen.getByText("380.5 bonus credits left")).toHaveClass("sr-only");
    unmount();
    renderWithProviders(
      <AccountFlags account={makeAccount({ bonuses: [bonus({ expiresAt: nowSec() - DAY })] })} />,
    );
    expect(screen.queryByText(/bonus credit/)).not.toBeInTheDocument();
  });
});
