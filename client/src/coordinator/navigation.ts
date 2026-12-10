import type { AppPage } from "./components/AppShell.js";
import { ACCOUNT_IDS, isBotProfileAccountId, isMacosBotId, type AccountId } from "../shared/contracts.js";

export interface AppRoute {
  page: AppPage;
  openFilePath: string | null;
  fileAccountId: AccountId | null;
  canonicalPath: string;
}

const paths: Record<AppPage, string> = {
  accounts: "/accounts",
  "todos": "/todos",
  chats: "/chats",
  settings: "/settings/appearance",
};

export function isAppPath(pathname: string): boolean {
  const path = pathname.replace(/\/$/, "") || "/";
  return path === "/" || path === "/settings" || Object.values(paths).includes(path);
}

export function pagePath(page: AppPage): string {
  return paths[page];
}

export function filePath(path: string, accountId?: AccountId | null): string {
  return `/?${new URLSearchParams({ file: path, ...(accountId ? { account: accountId } : {}) }).toString()}`;
}

export function parseAppRoute({ pathname, search }: Pick<Location, "pathname" | "search">): AppRoute {
  pathname = pathname.replace(/\/$/, "") || "/";
  const params = new URLSearchParams(search);
  const openFilePath = params.get("file") ?? (pathname === "/chats" ? params.get("open") : null);
  const requestedAccount = params.get("account");
  const fileAccountId = requestedAccount && (ACCOUNT_IDS as readonly string[]).includes(requestedAccount)
    ? requestedAccount as AccountId
    : isBotProfileAccountId(requestedAccount) || isMacosBotId(requestedAccount)
      ? requestedAccount
      : null;
  const page = openFilePath ? "chats" : /^\/settings(?:\/appearance)?\/?$/.test(pathname) ? "settings" : (Object.entries(paths).find(([, path]) => path === pathname)?.[0] as AppPage | undefined) ?? "chats";
  const canonicalPath = openFilePath ? filePath(openFilePath, fileAccountId) : page === "todos" && params.get("list") ? `/todos?${new URLSearchParams({ list: params.get("list")! })}` : pagePath(page);
  return { page, openFilePath, fileAccountId, canonicalPath };
}
