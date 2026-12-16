import type { DispatchRecord } from "../../../shared/contracts.js";
import type { CoordinatorApi } from "../../api.js";

export type ChatsApi = Pick<CoordinatorApi, "readTranscript" | "readMarkdown" | "listModels" | "listThreads" | "startTurn" | "startThread" | "archiveThread" | "steerTurn" | "interruptTurn" | "decideApproval" | "setLimitResumeEnabled"> & Partial<Pick<CoordinatorApi, "moveThreadToAccount" | "renameThread" | "readRecentTranscript" | "startAccountLogin" | "cancelAccountLogin" | "logoutAccount">>;
export interface SubagentReference {
  threadId: string;
  label: string;
  active: boolean;
}

export type ChatTarget = Pick<DispatchRecord, "accountId" | "threadId">;
