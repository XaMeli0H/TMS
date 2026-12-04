// Which folders of the Files section a session sees or edits. Pure: the page,
// the menu and the record cards read the same rule; the database checks it again.
import { hasModuleAccess } from "@/lib/auth/module-access";
import type { SessionContext } from "@/lib/auth/session";
import type { AccessLevel } from "@/lib/rights/modules";
import type { CompanyFileLinkType, CompanyFolderKey } from "@/types/database";
import { visibleFolders } from "./folders";

export function folderKeysFor(s: SessionContext, level: AccessLevel): CompanyFolderKey[] {
  return visibleFolders((module) => hasModuleAccess(s, module, level));
}

export function canSeeFiles(s: SessionContext): boolean {
  return s.organization !== null && folderKeysFor(s, "view").length > 0;
}

/** The record types this person may search to link a file: those they may view. */
export function linkTypesFor(s: SessionContext): CompanyFileLinkType[] {
  const types = [["driver", "drivers"], ["truck", "trucks"], ["trailer", "trailers"], ["load", "loads"]] as const;
  return types.filter(([, module]) => hasModuleAccess(s, module, "view")).map(([type]) => type);
}
