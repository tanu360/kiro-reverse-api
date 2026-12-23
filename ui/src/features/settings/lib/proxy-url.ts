type ProxyType = "none" | "socks5" | "http";
type ProxyScheme = "socks5" | "socks5h" | "http" | "https";

export interface ProxyModel {
  type: ProxyType;
  scheme: ProxyScheme;
  host: string;
  port: string;
  username: string;
  password: string;
}

const SCHEMES: readonly ProxyScheme[] = ["socks5", "socks5h", "http", "https"];

const DIRECT_PROXY: ProxyModel = {
  type: "none",
  scheme: "socks5",
  host: "",
  port: "",
  username: "",
  password: "",
};

function isScheme(value: string): value is ProxyScheme {
  return (SCHEMES as readonly string[]).includes(value);
}

function typeOfScheme(scheme: ProxyScheme): Exclude<ProxyType, "none"> {
  return scheme.startsWith("socks5") ? "socks5" : "http";
}

export function schemeForType(type: Exclude<ProxyType, "none">, current: ProxyScheme): ProxyScheme {
  return typeOfScheme(current) === type ? current : type;
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// Not new URL: it drops default ports, rewrites hosts and loses raw credentials.
export function parseProxyUrl(url: string): ProxyModel {
  const match = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(url.trim());
  if (!match) return { ...DIRECT_PROXY };
  const scheme = match[1].toLowerCase();
  if (!isScheme(scheme)) return { ...DIRECT_PROXY };

  const authority = match[2].split(/[/?#]/, 1)[0] ?? "";
  const at = authority.lastIndexOf("@");
  const userinfo = at >= 0 ? authority.slice(0, at) : "";
  const hostPort = at >= 0 ? authority.slice(at + 1) : authority;

  const colon = userinfo.indexOf(":");
  const username = colon >= 0 ? userinfo.slice(0, colon) : userinfo;
  const password = colon >= 0 ? userinfo.slice(colon + 1) : "";

  let host = hostPort;
  let port = "";
  if (hostPort.startsWith("[")) {
    const close = hostPort.indexOf("]");
    host = close >= 0 ? hostPort.slice(1, close) : hostPort.slice(1);
    const rest = close >= 0 ? hostPort.slice(close + 1) : "";
    if (rest.startsWith(":")) port = rest.slice(1);
  } else {
    const portColon = hostPort.lastIndexOf(":");
    if (portColon >= 0) {
      host = hostPort.slice(0, portColon);
      port = hostPort.slice(portColon + 1);
    }
  }

  return {
    type: typeOfScheme(scheme),
    scheme,
    host,
    port,
    username: decode(username),
    password: decode(password),
  };
}

export function applyHostInput(current: ProxyModel, value: string): ProxyModel {
  if (value.includes("://")) {
    const parsed = parseProxyUrl(value);
    if (parsed.type !== "none" && parsed.host !== "") {
      const credentials = parsed.username !== "" || parsed.password !== "";
      return {
        ...current,
        type: parsed.type,
        scheme: parsed.scheme,
        host: parsed.host,
        port: parsed.port || current.port,
        username: credentials ? parsed.username : current.username,
        password: credentials ? parsed.password : current.password,
      };
    }
  }
  return { ...current, host: value };
}

export function buildProxyUrl(model: ProxyModel): string {
  if (model.type === "none") return "";
  const scheme = schemeForType(model.type, model.scheme);
  const username = model.username.trim();
  const password = model.password.trim();
  let auth = "";
  if (username) {
    auth = password
      ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@`
      : `${encodeURIComponent(username)}@`;
  }
  const rawHost = model.host.trim();
  const host = rawHost.includes(":") && !rawHost.startsWith("[") ? `[${rawHost}]` : rawHost;
  return `${scheme}://${auth}${host}:${model.port.trim()}`;
}

export type ProxyHostProblem = "missing" | "port" | "invalid";

function isIPv6(host: string): boolean {
  const address = host.split("%", 1)[0];
  if (!/^[0-9a-f:.]+$/i.test(address) || !address.includes(":")) return false;
  try {
    new URL(`http://[${address}]/`);
    return true;
  } catch {
    return false;
  }
}

export function proxyHostProblem(host: string): ProxyHostProblem | null {
  const value = host.trim();
  if (value === "") return "missing";
  if (isIPv6(value)) return null;
  if (/[\s/?#@%[\]]/.test(value)) return "invalid";
  return value.includes(":") ? "port" : null;
}

export function isValidProxyPort(port: string): boolean {
  const value = Number(port);
  return /^\d+$/.test(port) && value >= 1 && value <= 65535;
}

const PROXY_URL_PATTERN = /^(socks5|socks5h|http|https):\/\/([^/?#]*)\/?$/i;

export function isValidProxyUrl(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === "") return true;
  if (/\s/.test(trimmed)) return false;
  const match = PROXY_URL_PATTERN.exec(trimmed);
  if (!match) return false;
  const scheme = match[1].toLowerCase();
  const authority = match[2];
  const hostPort = authority.slice(authority.lastIndexOf("@") + 1);
  let host: string;
  let port: string;
  if (hostPort.startsWith("[")) {
    const close = hostPort.indexOf("]");
    if (close < 0) return false;
    host = hostPort.slice(1, close);
    if (!isIPv6(host)) return false;
    const rest = hostPort.slice(close + 1);
    if (rest !== "" && !rest.startsWith(":")) return false;
    port = rest.slice(1);
  } else {
    const parts = hostPort.split(":");
    if (parts.length > 2) return false;
    host = parts[0];
    port = parts[1] ?? "";
  }
  if (proxyHostProblem(host) !== null) return false;
  if (port === "") return !scheme.startsWith("socks5");
  return isValidProxyPort(port);
}

export const PROXY_HOST_PROBLEM_KEYS: Readonly<Record<ProxyHostProblem, string>> = {
  missing: "settings:proxyHostRequired",
  port: "settings:proxyHostHasPort",
  invalid: "settings:proxyHostInvalid",
};
