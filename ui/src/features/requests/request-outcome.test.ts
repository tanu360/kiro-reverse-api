import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n";
import { effortText, stopReasonText } from "./request-outcome";

const t = (key: string, vars?: Record<string, string | number>) =>
  translate("en", "requests", key, vars);

describe("request outcome", () => {
  it("names known stop reasons and leaves others as they came", () => {
    expect(stopReasonText("refusal", t)).toBe("Refused");
    expect(stopReasonText("something_new", t)).toBe("something_new");
  });

  it("says what effort Kiro got when it differs from the one asked for", () => {
    expect(effortText({}, t)).toBeNull();
    expect(effortText({ effort: "high", effortSent: "high" }, t)).toBe("high");
    expect(effortText({ effort: "max", effortSent: "xhigh" }, t)).toBe("max, sent as xhigh");
    expect(effortText({ effort: "low" }, t)).toBe("low, not sent: the model has no levels");
  });
});
