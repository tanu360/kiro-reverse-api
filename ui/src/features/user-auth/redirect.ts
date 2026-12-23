import { redirectTarget } from "@/routes/-search";

interface UserLoginSearch {
  redirect?: string;
}

// Plain segments only, so "." and ".." cannot escape /user.
const USER_PANEL_PATH = /^\/user(?:\/[\w-]+)*\/?$/;

// A key holder's sign-in must never redirect to an admin page.
function isUserPanelTarget(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const path = value.split(/[?#]/, 1)[0] ?? "";
  return USER_PANEL_PATH.test(path) && path.replace(/\/$/, "") !== "/user/login";
}

export function validateUserLoginSearch(input: Record<string, unknown>): UserLoginSearch {
  return { redirect: isUserPanelTarget(input.redirect) ? input.redirect : undefined };
}

export function userRedirectTarget(redirect: string | undefined): {
  to: string;
  search: Record<string, string>;
} {
  return isUserPanelTarget(redirect) ? redirectTarget(redirect) : { to: "/user", search: {} };
}
