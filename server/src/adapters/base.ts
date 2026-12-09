import type {
  AdapterHealth,
  AgentKind,
  ApprovalDecision,
  ApprovalRequest,
  ArtifactItem,
  CreateSessionInput,
  HubEventType,
  SessionStatus,
  SessionSummary,
} from "../protocol/types";

export interface AdapterCallbacks {
  upsertSession(
    session: Omit<SessionSummary, "pendingApprovalCount" | "lastEventSeq" | "lastReadSeq">
  ): SessionSummary;
  updateSession(
    sessionId: string,
    patch: Partial<{
      externalId: string;
      title: string;
      branch: string;
      model: string;
      status: SessionStatus;
      lastMessagePreview: string;
      changedFilesCount: number;
    }>
  ): SessionSummary | null;
  emitEvent(
    sessionId: string,
    type: HubEventType,
    payload: Record<string, unknown>,
    timestamp?: string
  ): void;
  registerApproval(approval: ApprovalRequest): void;
  resolveApproval(approvalId: string, status: "allowed" | "denied"): void;
  hasEvents?(sessionId: string): boolean;
}

export interface AgentAdapter {
  readonly kind: AgentKind;
  start?(): Promise<void>;
  stop?(): Promise<void>;
  health(): Promise<AdapterHealth>;
  createSession(input: CreateSessionInput): Promise<SessionSummary>;
  sendMessage(session: SessionSummary, text: string): Promise<void>;
  respondApproval(
    session: SessionSummary,
    approval: ApprovalRequest,
    decision: ApprovalDecision,
    reason?: string
  ): Promise<void>;
  cancel(session: SessionSummary): Promise<void>;
  getArtifacts?(session: SessionSummary): Promise<ArtifactItem[]>;
}
