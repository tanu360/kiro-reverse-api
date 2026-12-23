import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { prefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import "./theme-transitions.css";

export type Theme = "system" | "light" | "dark";
type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "kiro_theme";
export const THEMES: readonly Theme[] = ["system", "light", "dark"];

const DARK_QUERY = "(prefers-color-scheme: dark)";
const NO_TRANSITIONS_CLASS = "no-transitions";
const REVEAL_CLASS = "theme-reveal";
const REVEAL_MS = 400;

// Must match --background in index.css.
export const THEME_COLORS: Record<ResolvedTheme, string> = { dark: "#0f0f10", light: "#fafafa" };

function writeThemeColor(theme: ResolvedTheme): void {
  const metas = [...document.head.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')];
  const meta = metas.shift() ?? document.head.appendChild(document.createElement("meta"));
  for (const extra of metas) extra.remove();
  meta.name = "theme-color";
  meta.removeAttribute("media");
  meta.content = THEME_COLORS[theme];
}

interface ThemeContextValue {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme, origin?: Element | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStoredTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark" || stored === "system") return stored;
  } catch {}
  return "system";
}

function writeStoredTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {}
}

function systemPrefersDark(): boolean {
  try {
    return window.matchMedia(DARK_QUERY).matches;
  } catch {
    return false;
  }
}

function canReveal(): boolean {
  if (typeof document.startViewTransition !== "function") return false;
  return !prefersReducedMotion();
}

function revealFrom(x: number, y: number, update: () => void): void {
  const root = document.documentElement;
  root.classList.add(REVEAL_CLASS);
  const transition = document.startViewTransition(update);
  transition.ready
    .then(() => {
      const radius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        {
          duration: REVEAL_MS,
          easing: "ease-in-out",
          pseudoElement: "::view-transition-new(root)",
        },
      );
    })
    // Rejects when another theme change skips this transition; the update still ran.
    .catch(() => {});
  void transition.finished.finally(() => root.classList.remove(REVEAL_CLASS));
}

export function ThemeProvider({ children }: { children: ReactNode }): JSX.Element {
  const [theme, setThemeState] = useState<Theme>(readStoredTheme);
  const [systemDark, setSystemDark] = useState<boolean>(systemPrefersDark);

  useEffect(() => {
    let mql: MediaQueryList;
    try {
      mql = window.matchMedia(DARK_QUERY);
    } catch {
      return;
    }
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(mql.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  const resolvedTheme: ResolvedTheme = theme === "system" ? (systemDark ? "dark" : "light") : theme;

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.add(NO_TRANSITIONS_CLASS);
    root.classList.toggle("dark", resolvedTheme === "dark");
    root.style.colorScheme = resolvedTheme;
    writeThemeColor(resolvedTheme);
    const frame = requestAnimationFrame(() => root.classList.remove(NO_TRANSITIONS_CLASS));
    return () => {
      cancelAnimationFrame(frame);
      root.classList.remove(NO_TRANSITIONS_CLASS);
    };
  }, [resolvedTheme]);

  const setTheme = useCallback((next: Theme, origin?: Element | null) => {
    writeStoredTheme(next);
    const nextDark = next === "dark" || (next === "system" && systemPrefersDark());
    const changes = nextDark !== document.documentElement.classList.contains("dark");
    if (!changes || !canReveal()) {
      setThemeState(next);
      return;
    }
    // Measure before the transition: the control (a menu item) may unmount.
    const rect = origin?.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect ? rect.top + rect.height / 2 : window.innerHeight / 2;
    // flushSync: the .dark class must flip inside the view transition update.
    revealFrom(x, y, () => flushSync(() => setThemeState(next)));
  }, []);

  const value = useMemo(
    () => ({ theme, resolvedTheme, setTheme }),
    [theme, resolvedTheme, setTheme],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used within a ThemeProvider");
  return context;
}
