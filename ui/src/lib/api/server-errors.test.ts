import { describe, expect, it } from "vitest";
import { LANGS, type TFunction, translate } from "@/lib/i18n";
import en from "@/locales/errors/en.json";
import ja from "@/locales/errors/ja.json";
import ptBR from "@/locales/errors/pt-BR.json";
import vi from "@/locales/errors/vi.json";
import zh from "@/locales/errors/zh.json";
import { alertDeliveryErrorText } from "./alerts";
import { ApiError } from "./errors";
import {
  errorMessage,
  SERVER_ERROR_CODES,
  serverCodeMessage,
  serverDataText,
  serverErrorCode,
} from "./server-errors";
import { tunnelErrorText } from "./tunnel";

// Echoes the key so assertions show which translation was chosen.
const t: TFunction = (key) => `t(${key})`;

describe("errors locale", () => {
  it("ships the same keys in en and zh", () => {
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
  });
});

describe("errors namespace", () => {
  it("is loaded from src/locales/errors", () => {
    expect(translate("en", "common", "errors:network")).toBe("Could not connect to the proxy.");
    expect(translate("zh", "common", "errors:serverError.apiKeyNotFound")).toBe("未找到 API Key。");
    expect(translate("en", "errors", "rateLimited", { seconds: 30 })).toBe(
      "Too many attempts. Try again in 30s.",
    );
  });
});

describe("errorMessage", () => {
  it("returns the network message for status 0", () => {
    const error = new ApiError({ status: 0, serverMessage: "network" });
    expect(errorMessage(error, t)).toBe("t(errors:network)");
  });

  it("returns the message of an error without a code verbatim, even a once-translated one", () => {
    const error = new ApiError({ status: 500, serverMessage: "backup not found: abc" });
    expect(errorMessage(error, t)).toBe("backup not found: abc");
    const uncoded = new ApiError({ status: 400, serverMessage: "invalid region" });
    expect(errorMessage(uncoded, t)).toBe("invalid region");
  });

  it("translates the client's own 401 by its code", () => {
    const error = new ApiError({
      status: 401,
      serverMessage: "Unauthorized",
      body: { error: "Unauthorized", code: "unauthorized" },
    });
    expect(errorMessage(error, t)).toBe("t(errors:serverError.unauthorized)");
  });

  it("translates an SSO token failure by its code with the AWS reason as the detail", () => {
    const enT: TFunction = (key, params) => translate("en", "common", key, params);
    const error = new ApiError({
      status: 500,
      serverMessage: "SSO token rejected: HTTP 401",
      body: {
        error: "SSO token rejected: HTTP 401",
        code: "sso_token_rejected",
        detail: "HTTP 401",
      },
    });
    expect(errorMessage(error, enT)).toBe(
      "AWS did not accept the SSO token. Copy a fresh token and try again. (Details: HTTP 401)",
    );
  });

  it("falls back for an empty message or a non-API error", () => {
    expect(errorMessage(new ApiError({ status: 500, serverMessage: "" }), t)).toBe(
      "t(errors:generic)",
    );
    expect(errorMessage(new Error("boom"), t, "settings:saveFailed")).toBe(
      "t(settings:saveFailed)",
    );
  });
});

describe("server error codes", () => {
  const lockout = () =>
    new ApiError({
      status: 409,
      serverMessage: "would lock out every client",
      body: { error: "would lock out every client", code: "api_key_lockout" },
    });

  it("reads the code from the JSON body", () => {
    expect(serverErrorCode(lockout())).toBe("api_key_lockout");
    expect(
      serverErrorCode(new ApiError({ status: 500, serverMessage: "x", body: "x" })),
    ).toBeNull();
    expect(serverErrorCode(new Error("boom"))).toBeNull();
  });

  it("translates api_key_lockout by its code, whatever the message says", () => {
    expect(errorMessage(lockout(), t)).toBe("t(errors:serverError.apiKeyLockout)");
    const reworded = new ApiError({
      status: 409,
      serverMessage: "no client could authenticate",
      body: { code: "api_key_lockout" },
    });
    expect(errorMessage(reworded, t)).toBe("t(errors:serverError.apiKeyLockout)");
  });

  it("shows real text in every language for each mapped code", () => {
    for (const key of Object.values(SERVER_ERROR_CODES)) {
      for (const lang of LANGS) {
        expect(translate(lang, "common", key), `${lang} ${key}`).not.toBe(key);
      }
    }
  });

  it("keeps an unmapped code's message", () => {
    // The schedule form marks the field for invalid_keep instead of showing a message.
    const error = new ApiError({
      status: 400,
      serverMessage: "keep must be between 1 and 200",
      body: { error: "keep must be between 1 and 200", code: "invalid_keep" },
    });
    expect(errorMessage(error, t)).toBe("keep must be between 1 and 200");
  });

  it("maps every code to an errors:serverError key present in every locale", () => {
    const locales = { en, zh, ja, vi, "pt-BR": ptBR } as Record<string, Record<string, string>>;
    for (const key of Object.values(SERVER_ERROR_CODES)) {
      expect(key).toMatch(/^errors:serverError\.[a-zA-Z]+$/);
      const name = key.slice("errors:".length);
      for (const [lang, dict] of Object.entries(locales))
        expect(dict, `${lang} ${name}`).toHaveProperty([name]);
    }
  });

  it("fills placeholders from the body and appends the upstream detail", () => {
    const enT: TFunction = (key, params) => translate("en", "common", key, params);
    const zhT: TFunction = (key, params) => translate("zh", "common", key, params);
    const refresh = new ApiError({
      status: 500,
      serverMessage: "Token refresh failed: HTTP 400: invalid_grant",
      body: {
        error: "Token refresh failed: HTTP 400: invalid_grant",
        code: "token_refresh_failed",
        detail: "HTTP 400: invalid_grant",
      },
    });
    expect(errorMessage(refresh, enT)).toBe(
      "Could not refresh the account's token. (Details: HTTP 400: invalid_grant)",
    );
    expect(errorMessage(refresh, zhT)).toBe(
      "无法刷新该账号的 Token。（详情：HTTP 400: invalid_grant）",
    );

    const duplicate = new ApiError({
      status: 400,
      serverMessage: 'source "gpt-5" is mapped more than once',
      body: { code: "model_mapping_duplicate", model: "gpt-5", index: 3 },
    });
    expect(errorMessage(duplicate, zhT)).toBe("gpt-5 被映射了多次。");

    const wrongAddress = new ApiError({
      status: 400,
      serverMessage: "callback URL must be http://localhost:3128/oauth/callback",
      body: {
        code: "callback_url_wrong_address",
        expected: "http://localhost:3128/oauth/callback",
      },
    });
    expect(errorMessage(wrongAddress, enT)).toBe(
      "This is not the expected callback URL. It must start with http://localhost:3128/oauth/callback.",
    );
  });

  it("translates a batch row by its code, and leaves a row without one to the caller", () => {
    const row = { id: "a", ok: false, code: "account_not_found", error: "Account not found" };
    expect(serverCodeMessage(row.code, row, t)).toBe("t(errors:serverError.accountNotFound)");
    expect(serverCodeMessage(undefined, { error: "HTTP 500" }, t)).toBeNull();
  });
});

describe("server text outside error responses", () => {
  const enT: TFunction = (key, params) => translate("en", "common", key, params);

  it("words a 500 by its fallback code and keeps the storage error as the detail", () => {
    const error = new ApiError({
      status: 500,
      serverMessage: "database is locked",
      body: { error: "database is locked", code: "save_failed", detail: "database is locked" },
    });
    expect(errorMessage(error, enT)).toBe(
      "The server could not store the change. (Details: database is locked)",
    );
  });

  it("translates the ban reasons and backup note the server writes, and keeps any other", () => {
    expect(serverDataText("Authentication failed - token invalid or expired", t)).toBe(
      "t(errors:serverText.banAuthFailed)",
    );
    expect(serverDataText(" AWS temporarily suspended - unusual user activity detected", t)).toBe(
      "t(errors:serverText.banSuspended)",
    );
    expect(serverDataText("upstream auth failure: 403", t)).toBe("upstream auth failure: 403");
    expect(serverDataText(undefined, t)).toBe("");
  });

  it("words a tunnel failure by its code, and shows an older server's English", () => {
    expect(
      tunnelErrorText(
        {
          error: "the Tailscale helper stopped: exit status 1",
          errorCode: "helper_stopped",
          errorDetail: "exit status 1",
        },
        enT,
      ),
    ).toBe("The Tailscale helper stopped. (Details: exit status 1)");
    expect(tunnelErrorText({ error: "open the tunnel listener: busy" }, enT)).toBe(
      "open the tunnel listener: busy",
    );
    expect(tunnelErrorText({}, enT)).toBeUndefined();
  });

  it("words an alert send failure from its code and status", () => {
    const failed = { status: 403, error: "HTTP 403: forbidden" };
    expect(
      alertDeliveryErrorText(
        { ...failed, errorCode: "http_status", errorDetail: "forbidden" },
        enT,
      ),
    ).toBe("The channel answered with HTTP 403. (Details: forbidden)");
    expect(alertDeliveryErrorText({ status: 0, errorCode: "timeout", error: "x" }, enT)).toBe(
      "The channel did not answer in time.",
    );
    expect(alertDeliveryErrorText(failed, enT)).toBe("HTTP 403: forbidden");
    expect(
      alertDeliveryErrorText(
        { status: 200, errorCode: "signature", errorDetail: "19021: sign match fail" },
        enT,
      ),
    ).toBe(
      "The channel refused the signature. Check the secret, and that this server's clock is right. (Details: 19021: sign match fail)",
    );
    expect(
      alertDeliveryErrorText({ status: 200, errorCode: "rejected", errorDetail: "9499" }, enT),
    ).toBe("The channel refused the message. (Details: 9499)");
  });

  it("ships every key it uses in every locale", () => {
    const locales = { en, zh, ja, vi, "pt-BR": ptBR } as Record<string, Record<string, string>>;
    const names = Object.keys(en).filter((name) =>
      /^(serverText|tunnelError|alertDelivery)\./.test(name),
    );
    expect(names.length).toBeGreaterThan(0);
    for (const name of names)
      for (const [lang, dict] of Object.entries(locales))
        expect(dict, `${lang} ${name}`).toHaveProperty([name]);
  });
});
