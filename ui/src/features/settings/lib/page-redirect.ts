import { redirect } from "@tanstack/react-router";
import {
  findSection,
  SETTINGS_PAGE_PATH,
  type SettingsPageId,
  sectionPage,
} from "../sections/sections";

export function redirectToSectionPage(page: SettingsPageId, hash: string): void {
  const section = findSection(hash);
  if (!section) return;
  const target = sectionPage(section);
  if (target !== page) redirect({ throw: true, to: SETTINGS_PAGE_PATH[target], hash: section.id });
}
