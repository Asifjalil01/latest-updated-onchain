export type {
  AnalyticsSummary,
  BotRunState,
  BotSettings,
  BotStatusSnapshot,
  CandidateToken,
  ConfirmationLabel,
  ExecutionMode,
  ExitReason,
  ExplanationRecord,
  FeeBreakdown,
  HolderAccountInfo,
  LogEntry,
  LogSeverity,
  PaperVsLiveGapRecord,
  PositionExitSnapshot,
  PositionRecord,
  PositionStatus,
  PriorityFeePreset,
  RejectionRecord,
  RpcEndpointHealth,
  SecurityReport,
  SeenTokenRecord,
  SourceHealthRecord,
  StopLossTier,
  TokenClass,
  TradeRecord,
  TrailingTier,
  WalletDiagnostics,
  WalletFeeProfile,
  SolRegimeAction,
  StreakThrottleAction,
  DexScorecardRow,
  RentAuditAccount,
  RentAuditReport,
  OrphanSweepResult,
  BacktestRequest,
  BacktestResult,
  CandidateQueueEntry,
  RejectionOutcomeRecord,
  StageLatencyBreakdown,
} from '../server/types';

export interface SettingsHistoryEntry {
  id: number;
  field: string;
  oldValue: string;
  newValue: string;
  changedAtMs: number;
}

export interface ExecutionProgressEvent {
  mint: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  step: 'quote' | 'build' | 'sign' | 'send' | 'confirm' | 'reconcile' | 'done' | 'error';
  message: string;
  txSig?: string;
  timestampMs: number;
}

export interface SniperStatusSummary {
  mode: 'paper' | 'live' | 'dry_run';
  running: boolean;
  openCount: number;
  solPriceUsd: number | null;
  cashUsd: number;
  walletSol: number | null;
  liveUnlocked: boolean;
  maskedWallet: string;
  uptimeSec: number;
}

export type {
  ArbMode,
  ArbLogCategory,
  ArbSettings,
  ArbSecurityCheckItem,
  ArbDiscoveredPool,
  ArbDiscoveredToken,
  ArbOpportunity,
  ArbPosition,
  ArbTradeRecord,
  ArbLogEntry,
  ArbWalletSnapshot,
  ArbMetricsSnapshot,
  ArbStatusSnapshot,
} from '../server/arbitrageTypes';

export type AppTab =
  | 'dashboard'
  | 'signals'
  | 'history'
  | 'settings'
  | 'logs'
  | 'wallets'
  | 'arbitrage';
