import type { ResponseHeaderRule } from "@/lib/api/response-headers";
import type { TFunction, TParams } from "@/lib/i18n";

// Mirrors config/response_headers.go: same limits, check order and error codes.

export const MAX_RESPONSE_HEADERS = 20;
export const MAX_HEADER_NAME_LENGTH = 128;
export const MAX_HEADER_VALUE_BYTES = 512;

export const RESPONSE_HEADER_VARIABLES = [
  "request_id",
  "model",
  "account_id",
  "key_id",
  "client_ip",
] as const;
export type ResponseHeaderVariable = (typeof RESPONSE_HEADER_VARIABLES)[number];

const TOKEN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

const FORBIDDEN = new Set([
  "connection",
  "keep-alive",
  "proxy-connection",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "http2-settings",
  "content-length",
  "content-type",
  "content-encoding",
  "content-range",
  "date",
  "set-cookie",
]);
const FORBIDDEN_PREFIX = "access-control-";

// The server checks bytes, so tabs and the C1 controls pass there too.
const CONTROL = /(?![\t\u0080-\u009f])\p{Cc}/u;

type ResponseHeaderErrorCode =
  | "response_headers_too_many"
  | "response_header_name_empty"
  | "response_header_name_invalid"
  | "response_header_name_too_long"
  | "response_header_name_forbidden"
  | "response_header_name_duplicate"
  | "response_header_value_empty"
  | "response_header_value_invalid"
  | "response_header_value_too_long"
  | "response_header_unknown_variable";

interface ResponseHeaderProblem {
  code: ResponseHeaderErrorCode;
  params?: TParams;
}

// Trim only spaces and tabs, as the server does: line breaks must be refused.
export function trimHeaderText(text: string): string {
  return text.replace(/^[ \t]+|[ \t]+$/g, "");
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function headerNameProblem(raw: string): ResponseHeaderProblem | null {
  const name = trimHeaderText(raw);
  if (name === "") return { code: "response_header_name_empty" };
  if (utf8Length(name) > MAX_HEADER_NAME_LENGTH) {
    return { code: "response_header_name_too_long", params: { max: MAX_HEADER_NAME_LENGTH } };
  }
  if (!TOKEN.test(name)) return { code: "response_header_name_invalid", params: { name } };
  const lower = name.toLowerCase();
  if (FORBIDDEN.has(lower) || lower.startsWith(FORBIDDEN_PREFIX)) {
    return { code: "response_header_name_forbidden", params: { name } };
  }
  return null;
}

export function unknownVariable(value: string): string | null {
  let rest = value;
  for (;;) {
    const open = rest.indexOf("{");
    if (open < 0) return null;
    rest = rest.slice(open + 1);
    const end = rest.indexOf("}");
    if (end < 0) return null;
    const name = rest.slice(0, end);
    if (
      /^[A-Za-z][A-Za-z0-9_]*$/.test(name) &&
      !(RESPONSE_HEADER_VARIABLES as readonly string[]).includes(name)
    ) {
      return name;
    }
  }
}

export function headerValueProblem(raw: string, name = ""): ResponseHeaderProblem | null {
  const value = trimHeaderText(raw);
  if (value === "") return { code: "response_header_value_empty", params: { name } };
  if (utf8Length(value) > MAX_HEADER_VALUE_BYTES) {
    return {
      code: "response_header_value_too_long",
      params: { name, max: MAX_HEADER_VALUE_BYTES },
    };
  }
  if (CONTROL.test(value)) return { code: "response_header_value_invalid", params: { name } };
  const unknown = unknownVariable(value);
  if (unknown !== null) {
    return { code: "response_header_unknown_variable", params: { variable: unknown } };
  }
  return null;
}

export function headerProblem(
  rule: Pick<ResponseHeaderRule, "name" | "value">,
  others: readonly Pick<ResponseHeaderRule, "name">[],
): ResponseHeaderProblem | null {
  const nameProblem = headerNameProblem(rule.name);
  if (nameProblem) return nameProblem;
  const name = trimHeaderText(rule.name);
  if (others.some((other) => trimHeaderText(other.name).toLowerCase() === name.toLowerCase())) {
    return { code: "response_header_name_duplicate", params: { name } };
  }
  return headerValueProblem(rule.value, name);
}

export function listProblem(
  rules: readonly ResponseHeaderRule[],
): (ResponseHeaderProblem & { index: number }) | null {
  if (rules.length > MAX_RESPONSE_HEADERS) {
    return { index: -1, code: "response_headers_too_many", params: { max: MAX_RESPONSE_HEADERS } };
  }
  for (let index = 0; index < rules.length; index += 1) {
    const problem = headerProblem(rules[index], rules.slice(0, index));
    if (problem) return { index, ...problem };
  }
  return null;
}

export function normalizeHeaders(rules: readonly ResponseHeaderRule[]): ResponseHeaderRule[] {
  return rules.map((rule) => ({
    name: trimHeaderText(rule.name),
    value: trimHeaderText(rule.value),
    enabled: rule.enabled,
  }));
}

export function sameResponseHeaders(
  a: readonly ResponseHeaderRule[],
  b: readonly ResponseHeaderRule[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (rule, i) =>
        rule.name === b[i].name && rule.value === b[i].value && rule.enabled === b[i].enabled,
    )
  );
}

export interface HeaderRow extends ResponseHeaderRule {
  id: string;
}

let nextRowId = 0;

// A header name cannot hold a colon, so a new row never shares an id with a saved one.
export function newHeaderRow(rule: ResponseHeaderRule): HeaderRow {
  nextRowId += 1;
  return { ...rule, id: `new:${String(nextRowId)}` };
}

export function rowsFromHeaders(rules: readonly ResponseHeaderRule[]): HeaderRow[] {
  return rules.map((rule) => ({ ...rule, id: rule.name.toLowerCase() }));
}

const PROBLEM_KEYS: Record<ResponseHeaderErrorCode, string> = {
  response_headers_too_many: "settings:responseHeaders.limit",
  response_header_name_empty: "settings:responseHeaders.error.nameEmpty",
  response_header_name_invalid: "settings:responseHeaders.error.nameInvalid",
  response_header_name_too_long: "settings:responseHeaders.error.nameTooLong",
  response_header_name_forbidden: "settings:responseHeaders.error.nameForbidden",
  response_header_name_duplicate: "settings:responseHeaders.error.nameDuplicate",
  response_header_value_empty: "settings:responseHeaders.error.valueEmpty",
  response_header_value_invalid: "settings:responseHeaders.error.valueInvalid",
  response_header_value_too_long: "settings:responseHeaders.error.valueTooLong",
  response_header_unknown_variable: "settings:responseHeaders.error.unknownVariable",
};

export function isResponseHeaderErrorCode(code: unknown): code is ResponseHeaderErrorCode {
  return typeof code === "string" && Object.hasOwn(PROBLEM_KEYS, code);
}

export function problemMessage(problem: ResponseHeaderProblem, t: TFunction): string {
  const params: TParams = { ...problem.params };
  if (typeof params.variable === "string") params.variable = `{${params.variable}}`;
  return t(PROBLEM_KEYS[problem.code], params);
}

export function insertVariable(
  value: string,
  start: number | null,
  end: number | null,
  name: ResponseHeaderVariable,
): { value: string; caret: number } {
  const from = Math.min(start ?? value.length, value.length);
  const to = Math.max(from, Math.min(end ?? from, value.length));
  const token = `{${name}}`;
  return { value: value.slice(0, from) + token + value.slice(to), caret: from + token.length };
}
