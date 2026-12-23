import {
  createContext,
  Fragment,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { readStorage, writeStorage } from "@/lib/storage";
import { keyByText, noop } from "@/lib/utils";

export type SupportedLang = "en" | "zh" | "ja" | "vi" | "pt-BR";

export const PSEUDO_LANG = "pseudo";
export type Lang = SupportedLang | typeof PSEUDO_LANG;
export const PSEUDO_ENABLED: boolean = import.meta.env.DEV || import.meta.env.MODE === "test";
const PSEUDO_OPEN = "⟦";
const PSEUDO_CLOSE = "⟧";

interface LanguageOption {
  code: SupportedLang;
  nativeLabel: string;
  shortLabel: string;
  intl: string;
}

export const LANGUAGES: readonly LanguageOption[] = [
  { code: "en", nativeLabel: "English", shortLabel: "EN", intl: "en-US" },
  { code: "zh", nativeLabel: "中文", shortLabel: "中文", intl: "zh-CN" },
  { code: "ja", nativeLabel: "日本語", shortLabel: "日本語", intl: "ja-JP" },
  { code: "vi", nativeLabel: "Tiếng Việt", shortLabel: "VI", intl: "vi-VN" },
  { code: "pt-BR", nativeLabel: "Português (Brasil)", shortLabel: "PT", intl: "pt-BR" },
];
export const LANGS: readonly SupportedLang[] = LANGUAGES.map((option) => option.code);
export const LANG_STORAGE_KEY = "kiro_lang";

export type TParams = Record<string, string | number>;
export type TFunction = (key: string, params?: TParams) => string;

type Dict = Record<string, string>;

const DEFAULT_NAMESPACE = "common";
const catalog: Record<SupportedLang, Partial<Record<string, Dict>>> = {
  en: {},
  zh: {},
  ja: {},
  vi: {},
  "pt-BR": {},
};

function isLang(value: unknown): value is SupportedLang {
  return typeof value === "string" && (LANGS as readonly string[]).includes(value);
}

function isUiLang(value: unknown): value is Lang {
  return isLang(value) || (PSEUDO_ENABLED && value === PSEUDO_LANG);
}

export function intlLocale(lang?: Lang): string {
  return LANGUAGES.find((option) => option.code === lang)?.intl ?? "en-US";
}

export function registerMessages(
  lang: SupportedLang,
  namespace: string,
  dict: Record<string, string>,
): void {
  catalog[lang][namespace] = { ...catalog[lang][namespace], ...dict };
}

function registerGlob(
  modules: Record<string, Dict>,
  namespaceOf: (segments: string[]) => string | undefined,
): void {
  for (const [path, dict] of Object.entries(modules)) {
    const segments = path.split("/");
    const lang = segments[segments.length - 1]?.replace(/\.json$/, "");
    const namespace = namespaceOf(segments);
    if (isLang(lang) && namespace) registerMessages(lang, namespace, dict);
  }
}

registerGlob(
  import.meta.glob<Dict>("/src/locales/*.json", { eager: true, import: "default" }),
  () => DEFAULT_NAMESPACE,
);
registerGlob(
  import.meta.glob<Dict>("/src/locales/*/*.json", { eager: true, import: "default" }),
  (segments) => segments[segments.length - 2],
);
registerGlob(
  import.meta.glob<Dict>("/src/features/*/locales/*.json", { eager: true, import: "default" }),
  (segments) => segments[segments.length - 3],
);

const NAMESPACED_KEY = /^([A-Za-z][\w-]*):(.+)$/;
const warned = new Set<string>();
const pluralRules = new Map<string, Intl.PluralRules>();

function interpolate(text: string, params?: TParams): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}

// Deliberate: pt-BR uses `other` for zero, although CLDR puts 0 in `one`.
export function pluralCategory(lang: Lang, count: number): Intl.LDMLPluralRule {
  if (lang === "pt-BR" && count === 0) return "other";
  const locale = intlLocale(lang);
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRules.set(locale, rules);
  }
  return rules.select(count);
}

function candidates(lang: SupportedLang, key: string, params?: TParams): string[] {
  const count = params?.count;
  if (typeof count !== "number") return [key];
  return [`${key}_${pluralCategory(lang, count)}`, `${key}_other`, key];
}

function lookup(
  lang: SupportedLang,
  ns: string,
  name: string,
  params?: TParams,
): string | undefined {
  for (const current of lang === "en" ? (["en"] as const) : ([lang, "en"] as const)) {
    const dict = catalog[current][ns];
    if (!dict) continue;
    for (const candidate of candidates(current, name, params)) {
      if (candidate in dict) return interpolate(dict[candidate], params);
    }
  }
  return undefined;
}

export function translate(lang: Lang, namespace: string, key: string, params?: TParams): string {
  const match = NAMESPACED_KEY.exec(key);
  const ns = match ? match[1] : namespace;
  const name = match ? match[2] : key;
  const pseudo = PSEUDO_ENABLED && lang === PSEUDO_LANG;
  const text = lookup(pseudo ? "en" : (lang as SupportedLang), ns, name, params);
  if (text !== undefined) return pseudo ? `${PSEUDO_OPEN}${text}${PSEUDO_CLOSE}` : text;
  if (import.meta.env.DEV && import.meta.env.MODE !== "test" && !warned.has(`${ns}:${name}`)) {
    warned.add(`${ns}:${name}`);
    console.warn(`[i18n] missing key ${ns}:${name}`);
  }
  return key;
}

export function matchLang(tag: string): SupportedLang | undefined {
  const lower = tag.toLowerCase();
  if (lower.startsWith("zh")) return "zh";
  if (lower.startsWith("ja")) return "ja";
  if (lower.startsWith("vi")) return "vi";
  if (lower.startsWith("pt")) return "pt-BR";
  if (lower.startsWith("en")) return "en";
  return undefined;
}

export function getInitialLang(): Lang {
  const stored = readStorage(LANG_STORAGE_KEY);
  if (isUiLang(stored)) return stored;
  if (typeof navigator === "undefined") return "en";
  const preferred = navigator.languages.length > 0 ? navigator.languages : [navigator.language];
  for (const tag of preferred) {
    const lang = matchLang(tag);
    if (lang) return lang;
  }
  return "en";
}

interface LanguageContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
}

const LanguageContext = createContext<LanguageContextValue>({ lang: "en", setLang: noop });

let activeLang: Lang | null = null;
const langListeners = new Set<() => void>();

export function getActiveLang(): Lang {
  activeLang ??= getInitialLang();
  return activeLang;
}

export function setActiveLang(lang: Lang | null): void {
  activeLang = lang;
  for (const notify of langListeners) notify();
}

function subscribeLang(listener: () => void): () => void {
  langListeners.add(listener);
  return () => {
    langListeners.delete(listener);
  };
}

function applyDocumentLang(lang: Lang): void {
  if (typeof document !== "undefined") document.documentElement.lang = intlLang(lang);
}

function intlLang(lang: Lang): string {
  return isLang(lang) ? lang : "en";
}

export function I18nProvider({ children }: { children: ReactNode }): JSX.Element {
  const lang = useSyncExternalStore(subscribeLang, getActiveLang);

  useEffect(() => {
    applyDocumentLang(lang);
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    if (!isUiLang(next)) return;
    writeStorage(LANG_STORAGE_KEY, next);
    applyDocumentLang(next);
    setActiveLang(next);
  }, []);

  const value = useMemo(() => ({ lang, setLang }), [lang, setLang]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useT(namespace: string = DEFAULT_NAMESPACE): { t: TFunction; lang: Lang } {
  const { lang } = useContext(LanguageContext);
  const t = useCallback<TFunction>(
    (key, params) => translate(lang, namespace, key, params),
    [lang, namespace],
  );
  return { t, lang };
}

export function useLanguage(): { lang: Lang; setLang: (lang: Lang) => void } {
  return useContext(LanguageContext);
}

export function fillNodes(template: string, nodes: Record<string, ReactNode>): ReactNode[] {
  return keyByText(template.split(/(\{\w+\})/), (part) => part).map(({ key, item: part }) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    const node = name !== undefined && Object.hasOwn(nodes, name) ? nodes[name] : part;
    return <Fragment key={key}>{node}</Fragment>;
  });
}

export function joinList(t: TFunction, parts: readonly string[]): string {
  if (parts.length === 0) return "";
  return parts.reduce((first, second) => t("common:text.joinList", { first, second }));
}
