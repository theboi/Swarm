import { useCallback, useEffect, useState } from "react";

import type { CoordinatorApi } from "./api.js";
import { AppShell, type AppPage } from "./components/AppShell.js";
import type { ChatTarget } from "./pages/ChatsPage/types.js";
import { AccountSummaryPanel } from "./components/AccountSummaryPanel.js";
import { AccountsPage } from "./pages/AccountsPage.js";
import { QueuedTasksPage } from "./pages/QueuedTasksPage.js";
import { ChatsPage } from "./pages/ChatsPage.js";
import { notFound, usePathname } from "next/navigation";
import { LoginPage } from "./pages/LoginPage.js";
import { CoordinatorStoreProvider, useCoordinatorStore } from "./store/coordinatorStore.js";
import { LOCAL_ACCOUNT_ID, type AccountId } from "../shared/contracts.js";
import { Toast } from "./components/Toast.js";
import { AppearanceProvider } from "./components/AppearanceProvider";
import { AppearanceSettings } from "./pages/AppearanceSettings";
import { useMessageQueueDelivery } from "./pages/ChatsPage/messageQueue.js";
import { filePath, isAppPath, pagePath, parseAppRoute, type AppRoute } from "./navigation.js";

type ChatSelection = { accountId: AccountId; threadId?: string };
import "./styles.css";

function Page({ route, api, onOpenAccountChat, onOpenThread, onOpenLaunchedChat, selectedChat, onNavigate, onOpenFilePathChange }: { route: AppRoute; api: CoordinatorApi; onOpenAccountChat: (accountId: AccountId) => void; onOpenThread: (threadId: string) => void; onOpenLaunchedChat: (target: ChatTarget) => void; selectedChat: ChatSelection | null; onNavigate: (page: AppPage) => void; onOpenFilePathChange: (path: string | null, accountId?: AccountId) => void }) {
  const { snapshot, error, refresh, refreshUsage, transcriptRevisions, activeTurnKeys, activeTurnIds, limitExhaustedTurnKeys, unreadTurnKeys, attentionTurnKeys, markTurnActive, markThreadRead } = useCoordinatorStore();
  const { page } = route;
  if (page === "settings") return <AppearanceSettings onNavigate={() => onNavigate("settings")} />;
  const title = page === "todos" ? "Todos" : page === "chats" ? "Chats" : "Accounts";
  if (page === "accounts" && snapshot) return <AccountsPage snapshot={snapshot} api={{ addAccount: api.addAccount, cancelAccountLogin: api.cancelAccountLogin, connectAccount: api.connectAccount, makePrimary: api.makePrimary, openTerminal: api.openTerminal, refreshAllRateLimits: api.refreshAllRateLimits, startAccountLogin: api.startAccountLogin }} onRefresh={refresh} onRefreshUsage={refreshUsage} onBack={() => onNavigate("todos")} />;
  if (page === "todos") return <div className="todos-workspace"><QueuedTasksPage api={api} onOpenChat={onOpenLaunchedChat} />{snapshot ? <AccountSummaryPanel accounts={snapshot.accounts} assignments={[]} tasks={[]} threads={snapshot.threads} limitResumes={snapshot.limitResumes} activeTurnKeys={activeTurnKeys} unreadTurnKeys={unreadTurnKeys} onOpenAccountChat={onOpenAccountChat} onViewMore={() => onNavigate("accounts")} onRefreshUsage={refreshUsage} /> : null}</div>;
  if (page === "chats" && snapshot) return <ChatsPage snapshot={snapshot} api={api} initialTarget={!route.openFilePath && selectedChat?.threadId ? { accountId: selectedChat.accountId, threadId: selectedChat.threadId } : undefined} initialAccountId={route.fileAccountId ?? selectedChat?.accountId ?? (route.openFilePath ? LOCAL_ACCOUNT_ID : undefined)} openMarkdownPath={route.openFilePath} onOpenMarkdownPathChange={onOpenFilePathChange} transcriptRevisions={transcriptRevisions} activeTurnKeys={activeTurnKeys} activeTurnIds={activeTurnIds} limitExhaustedTurnKeys={limitExhaustedTurnKeys} unreadTurnKeys={unreadTurnKeys} attentionTurnKeys={attentionTurnKeys} markTurnActive={markTurnActive} markThreadRead={markThreadRead} onRefresh={refresh} />;
  return (
    <section className="page" aria-label={title}>
      <h1 id="page-title">{title}</h1>
      {snapshot ? <p className="page-status">Coordinator snapshot updated.</p> : error ? <Toast tone="error">{error}</Toast> : <p role="status" className="page-status">Loading coordinator snapshot.</p>}
    </section>
  );
}

function AuthenticatedApp({ api }: { api: CoordinatorApi }) {
  const [route, setRoute] = useState(() => parseAppRoute(window.location));
  const [selectedChat, setSelectedChat] = useState<ChatSelection | null>(null);
  const { snapshot, refresh, markTurnActive, activeTurnKeys, limitExhaustedTurnKeys, isTurnSettled } = useCoordinatorStore();
  useMessageQueueDelivery({ snapshot, refresh, markTurnActive, activeTurnKeys, limitExhaustedTurnKeys, isTurnSettled, api });
  const synchronizeRoute = useCallback(() => {
    if (!isAppPath(window.location.pathname)) return;
    const nextRoute = parseAppRoute(window.location);
    if (`${window.location.pathname}${window.location.search}` !== nextRoute.canonicalPath) window.history.replaceState(null, "", nextRoute.canonicalPath);
    setRoute(nextRoute);
  }, []);

  useEffect(() => {
    synchronizeRoute();
    window.addEventListener("popstate", synchronizeRoute);
    return () => window.removeEventListener("popstate", synchronizeRoute);
  }, [synchronizeRoute]);

  const navigate = useCallback((page: AppPage) => {
    window.history.pushState(null, "", pagePath(page));
    setRoute(parseAppRoute(window.location));
  }, []);

  const updateOpenFilePath = useCallback((path: string | null, accountId?: AccountId) => {
    const nextPath = path ? filePath(path, accountId) : pagePath("chats");
    if (`${window.location.pathname}${window.location.search}` !== nextPath) window.history.pushState(null, "", nextPath);
    setRoute(parseAppRoute(window.location));
  }, []);

  const openThread = (threadId: string) => {
    const accountId = snapshot?.threads.find((thread) => thread.id === threadId)?.accountId;
    if (accountId) setSelectedChat({ accountId, threadId });
    navigate("chats");
  };
  const openLaunchedChat = (target: ChatTarget) => {
    markTurnActive(target.accountId, target.threadId);
    setSelectedChat(target);
    navigate("chats");
    void refresh();
  };
  const openAccountChat = (accountId: AccountId) => { setSelectedChat({ accountId }); navigate("chats"); };
  const hasBreakingChangeNotification = snapshot?.accounts.some((account) => account.hasBreakingChange) ?? false;
  return <AppShell activePage={route.page} hasBreakingChangeNotification={hasBreakingChangeNotification} onNavigate={navigate}><Page route={route} api={api} onOpenAccountChat={openAccountChat} onOpenThread={openThread} onOpenLaunchedChat={openLaunchedChat} selectedChat={selectedChat} onNavigate={navigate} onOpenFilePathChange={updateOpenFilePath} /></AppShell>;
}

function _App({ api }: { api: CoordinatorApi }) {
  const pathname = usePathname();
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);

  useEffect(() => {
    void api.getSession().then((session) => setAuthenticated(session.authenticated)).catch(() => setAuthenticated(false));
  }, [api]);

  if (!isAppPath(pathname)) notFound();
  if (authenticated === null) return <p role="status">Checking session.</p>;
  if (!authenticated && pathname !== "/") notFound();
  if (!authenticated) return <LoginPage api={api} onAuthenticated={() => setAuthenticated(true)} />;
  return <CoordinatorStoreProvider api={api}><AuthenticatedApp api={api} /></CoordinatorStoreProvider>;
}
import { EdenOverlayProvider } from "@/components/overlay/EdenOverlayProvider";

export function App({ api }: { api: CoordinatorApi }) {
  return <AppearanceProvider><EdenOverlayProvider><_App api={api} /></EdenOverlayProvider></AppearanceProvider>;
}
