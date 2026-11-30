import { describe, expect, it } from "vitest";
import type { AlertChannel } from "@/lib/api/alerts";
import {
  channelDraft,
  invalidRulesFields,
  newChannelDraft,
  parseThresholds,
  type RulesForm,
  serverChannelProblem,
  toChannelInputs,
  validateChannelDraft,
  withDraft,
  withSavedUnusedFields,
} from "./alerts-model";

function channel(overrides: Partial<AlertChannel> = {}): AlertChannel {
  return {
    id: "ch_1",
    type: "webhook",
    name: "Ops",
    enabled: true,
    targetHint: "https://hooks.example.com/…",
    urlSet: true,
    botTokenSet: false,
    secretSet: true,
    lastResult: null,
    ...overrides,
  };
}

describe("parseThresholds", () => {
  it("reads commas, spaces and a trailing percent sign", () => {
    expect(parseThresholds("80, 90 100%")).toEqual({ ok: true, values: [80, 90, 100] });
    expect(parseThresholds(" 50 ")).toEqual({ ok: true, values: [50] });
  });

  it("rejects what the server rejects", () => {
    for (const text of [
      "",
      "0",
      "101",
      "90, 80",
      "80, 80",
      "8.5",
      "abc",
      "1 2 3 4 5 6 7 8 9 10 11",
    ]) {
      expect(parseThresholds(text), text).toEqual({ ok: false });
    }
    expect(parseThresholds("1 2 3 4 5 6 7 8 9 10").ok).toBe(true);
  });
});

describe("invalidRulesFields", () => {
  const form: RulesForm = {
    accountUsage: true,
    poolUsage: true,
    accountBanned: true,
    allUnavailable: true,
    accountThresholds: "80, 90, 100",
    poolThresholds: "80, 90, 100",
    poolCooldownMinutes: 60,
    dailySummary: false,
    dailySummaryMinute: 540,
  };

  it("passes a valid form and names each bad field", () => {
    expect(invalidRulesFields(form)).toEqual([]);
    expect(
      invalidRulesFields({
        ...form,
        accountThresholds: "90, 80",
        poolCooldownMinutes: 1441,
      }),
    ).toEqual(["accountThresholds", "poolCooldownMinutes"]);
    expect(invalidRulesFields({ ...form, poolCooldownMinutes: null })).toEqual([
      "poolCooldownMinutes",
    ]);
  });

  it("skips a field whose rules are all off, as nothing reads it then", () => {
    expect(
      invalidRulesFields({ ...form, accountUsage: false, accountThresholds: "90, 80" }),
    ).toEqual([]);
    expect(invalidRulesFields({ ...form, poolUsage: false, poolThresholds: "" })).toEqual([]);
    // The cooldown spaces both pool alerts: pool usage and no account available.
    expect(invalidRulesFields({ ...form, poolUsage: false, poolCooldownMinutes: null })).toEqual([
      "poolCooldownMinutes",
    ]);
    expect(
      invalidRulesFields({
        ...form,
        poolUsage: false,
        allUnavailable: false,
        poolCooldownMinutes: null,
      }),
    ).toEqual([]);
  });
});

describe("withSavedUnusedFields", () => {
  const saved: RulesForm = {
    accountUsage: true,
    poolUsage: true,
    accountBanned: true,
    allUnavailable: true,
    accountThresholds: "80, 90, 100",
    poolThresholds: "70, 100",
    poolCooldownMinutes: 30,
    dailySummary: false,
    dailySummaryMinute: 540,
  };

  it("keeps the saved value of a field its rules ignore when the typed one is invalid", () => {
    const form: RulesForm = {
      ...saved,
      accountUsage: false,
      accountThresholds: "90, 80",
      poolUsage: false,
      allUnavailable: false,
      poolThresholds: "",
      poolCooldownMinutes: null,
    };
    expect(withSavedUnusedFields(form, saved)).toEqual({
      ...form,
      accountThresholds: "80, 90, 100",
      poolThresholds: "70, 100",
      poolCooldownMinutes: 30,
    });
  });

  it("keeps a valid typed value, and every field of a rule that is on", () => {
    const form: RulesForm = { ...saved, accountUsage: false, accountThresholds: "50" };
    expect(withSavedUnusedFields(form, saved)).toEqual(form);
    const on: RulesForm = { ...saved, poolThresholds: "" };
    expect(withSavedUnusedFields(on, saved)).toEqual(on);
  });
});

describe("validateChannelDraft", () => {
  it("asks a new channel for its type's secrets", () => {
    expect(validateChannelDraft(newChannelDraft("webhook"))).toEqual({ url: "required" });
    expect(validateChannelDraft(newChannelDraft("telegram"))).toEqual({
      botToken: "required",
      chatId: "required",
    });
    expect(
      validateChannelDraft({ ...newChannelDraft("slack"), url: "ftp://hooks.example.com" }),
    ).toEqual({ url: "urlInvalid" });
    expect(
      validateChannelDraft({ ...newChannelDraft("telegram"), botToken: "nope", chatId: "@ops" }),
    ).toEqual({ botToken: "botTokenInvalid" });
  });

  it("lets a saved channel keep its secret with a blank field, until its type changes", () => {
    const saved = channel();
    expect(validateChannelDraft(channelDraft(saved), saved)).toEqual({});
    expect(validateChannelDraft({ ...channelDraft(saved), type: "discord" }, saved)).toEqual({
      url: "required",
    });
  });

  it("caps the name", () => {
    const draft = { ...newChannelDraft(), url: "https://example.com", name: "x".repeat(65) };
    expect(validateChannelDraft(draft)).toEqual({ name: "nameTooLong" });
  });

  it("checks what the server checks: chat ID spaces and the URL and secret caps", () => {
    const telegram = { ...newChannelDraft("telegram"), botToken: "123:abc" };
    expect(validateChannelDraft({ ...telegram, chatId: "my group" })).toEqual({
      chatId: "chatIdInvalid",
    });
    expect(validateChannelDraft({ ...telegram, chatId: "x".repeat(65) })).toEqual({
      chatId: "chatIdInvalid",
    });
    expect(validateChannelDraft({ ...telegram, chatId: " @ops " })).toEqual({});
    const long = `https://example.com/${"a".repeat(2048)}`;
    expect(validateChannelDraft({ ...newChannelDraft("discord"), url: long })).toEqual({
      url: "urlTooLong",
    });
    expect(
      validateChannelDraft({
        ...newChannelDraft("webhook"),
        url: "https://example.com",
        secret: "é".repeat(129),
      }),
    ).toEqual({ secret: "secretTooLong" });
  });
});

describe("Lark channels", () => {
  const HOOK = "https://open.feishu.cn/open-apis/bot/v2/hook/abc123";

  it("asks a new Lark channel for its URL and signature secret", () => {
    expect(validateChannelDraft(newChannelDraft("lark"))).toEqual({
      url: "required",
      secret: "required",
    });
    expect(validateChannelDraft({ ...newChannelDraft("lark"), url: HOOK, secret: "s" })).toEqual(
      {},
    );
  });

  it("takes any host on the bot webhook path, over https only", () => {
    const check = (url: string) =>
      validateChannelDraft({ ...newChannelDraft("lark"), url, secret: "s" }).url;
    expect(check("https://open.larksuite.com/open-apis/bot/v2/hook/abc")).toBeUndefined();
    expect(check("https://feishu.corp.example/open-apis/bot/v2/hook/abc")).toBeUndefined();
    expect(check("http://open.feishu.cn/open-apis/bot/v2/hook/abc")).toBe("larkUrlInvalid");
    expect(check("https://open.feishu.cn/open-apis/bot/v2/hook/")).toBe("larkUrlInvalid");
    expect(check("https://open.feishu.cn/open-apis/bot/v2/hook/abc/x")).toBe("larkUrlInvalid");
    expect(check("https://hooks.slack.com/services/T/B/X")).toBe("larkUrlInvalid");
    expect(check("ftp://open.feishu.cn/open-apis/bot/v2/hook/abc")).toBe("urlInvalid");
  });

  it("keeps a saved secret with a blank field, but not one of another type", () => {
    const saved = channel({ type: "lark" });
    expect(validateChannelDraft(channelDraft(saved), saved)).toEqual({});
    const webhook = channel({ type: "webhook" });
    expect(
      validateChannelDraft({ ...channelDraft(webhook), type: "lark", url: HOOK }, webhook),
    ).toEqual({ secret: "required" });
  });

  it("caps the secret as the webhook's", () => {
    const draft = { ...newChannelDraft("lark"), url: HOOK, secret: "s".repeat(257) };
    expect(validateChannelDraft(draft)).toEqual({ secret: "secretTooLong" });
  });

  it("sends the secret, and never clearSecret", () => {
    const draft = { ...newChannelDraft("lark"), url: ` ${HOOK} `, secret: " s3cret " };
    expect(withDraft([], draft).inputs).toEqual([
      { type: "lark", name: "", enabled: true, url: HOOK, secret: "s3cret" },
    ]);
    const saved = channel({ type: "lark" });
    expect(withDraft([saved], { ...channelDraft(saved), clearSecret: true }).inputs).toEqual([
      { id: "ch_1", type: "lark", name: "Ops", enabled: true },
    ]);
  });
});

describe("serverChannelProblem", () => {
  it("says required only for a blank field, else that field's rule", () => {
    const draft = { ...newChannelDraft("telegram"), botToken: "123:abc", chatId: "@ops" };
    expect(serverChannelProblem("chatId", draft)).toBe("chatIdInvalid");
    expect(serverChannelProblem("chatId", { ...draft, chatId: "" })).toBe("required");
    expect(serverChannelProblem("botToken", { ...draft, botToken: "" })).toBe("required");
    const saved = channelDraft(channel());
    expect(serverChannelProblem("url", saved)).toBe("required");
    expect(serverChannelProblem("url", { ...saved, url: "https://ok.example.com" })).toBe(
      "urlInvalid",
    );
    expect(serverChannelProblem("name", saved)).toBe("nameTooLong");
    expect(serverChannelProblem("secret", saved)).toBe("secretTooLong");
  });
});

describe("channel inputs", () => {
  it("sends saved channels back with blank secrets", () => {
    const inputs = toChannelInputs([
      channel(),
      channel({ id: "ch_2", type: "telegram", chatId: "@ops", urlSet: false, botTokenSet: true }),
    ]);
    expect(inputs).toEqual([
      { id: "ch_1", type: "webhook", name: "Ops", enabled: true },
      { id: "ch_2", type: "telegram", name: "Ops", enabled: true, chatId: "@ops" },
    ]);
  });

  it("puts an edited draft in place and adds a new one at the end", () => {
    const saved = [channel(), channel({ id: "ch_2", name: "Second" })];
    const edited = withDraft(saved, {
      ...channelDraft(saved[1] as AlertChannel),
      name: " Renamed ",
    });
    expect(edited.index).toBe(1);
    expect(edited.inputs[1]).toEqual({
      id: "ch_2",
      type: "webhook",
      name: "Renamed",
      enabled: true,
    });

    const added = withDraft(saved, {
      ...newChannelDraft("webhook"),
      url: " https://hooks.example.com/a ",
      secret: "s3cret",
    });
    expect(added.index).toBe(2);
    expect(added.inputs[2]).toEqual({
      type: "webhook",
      name: "",
      enabled: true,
      url: "https://hooks.example.com/a",
      secret: "s3cret",
    });
  });

  it("asks to remove a saved signing secret only while no new one is typed", () => {
    const saved = [channel()];
    const cleared = withDraft(saved, { ...channelDraft(channel()), clearSecret: true });
    expect(cleared.inputs[0]).toEqual({
      id: "ch_1",
      type: "webhook",
      name: "Ops",
      enabled: true,
      clearSecret: true,
    });
    const replaced = withDraft(saved, {
      ...channelDraft(channel()),
      clearSecret: true,
      secret: "new",
    });
    expect(replaced.inputs[0]).toMatchObject({ secret: "new" });
    expect(replaced.inputs[0]).not.toHaveProperty("clearSecret");
    const retyped = withDraft(saved, {
      ...channelDraft(channel()),
      type: "slack",
      clearSecret: true,
    });
    expect(retyped.inputs[0]).not.toHaveProperty("clearSecret");
  });

  it("leaves out the fields of other types", () => {
    const { inputs } = withDraft([], {
      ...newChannelDraft("telegram"),
      url: "https://ignored.example.com",
      secret: "ignored",
      botToken: "123:abc",
      chatId: "42",
    });
    expect(inputs).toEqual([
      { type: "telegram", name: "", enabled: true, botToken: "123:abc", chatId: "42" },
    ]);
  });
});
