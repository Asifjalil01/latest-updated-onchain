export type ArbMode = 'paper' | 'live';

export type ArbLogCategory =
  | 'application'
  | 'scanner'
  | 'security'
  | 'opportunity'
  | 'transaction'
  | 'trade'
  | 'error'
  | 'reconciliation';

export interface ArbSettings {
  mode: ArbMode;
  tradingEnabled: boolean;
  tradeSizeSol: number;
  maxSimultaneousPositions: number;
  maxConcurrentBuys: number;
  maxTotalInvestmentSol: number;
  maxPositionExposureSol: number;
  maxDailyExpenditureSol: number;
  maxDailyLossSol: number;
  minNetProfitSol: number;
  minLiquidityUsd: number;
  maxTokenAgeMinutes: number;
  maxSlippageBps: number;
  maxPriceImpactPct: number;
  maxTxFeeSol: number;
  priorityFeeSol: number;
  maxPriorityFeeSol: number;
  maxFailedTransactions: number;
  requireAtomicExecution: boolean;
  requireStrictSecurity: boolean;
  maxRugCheckScore: number;
  minLpLockedPct: number;
  maxTop10HoldersPct: number;
  maxSingleHolderPct: number;
  maxDevHoldPct: number;
  maxCreatorRuggedCoins: number;
  blockActiveAuthorities: boolean;
  blockToken2022Disallowed: boolean;
  maxTransferFeeBps: number;
  quoteMaxAgeMs: number;
  scanIntervalSec: number;
  monitorWalletAddress: string;
  customRpcUrl: string;
  backupRpcUrl: string;
  jupiterApiKey: string;
}

export interface ArbSecurityCheckItem {
  name: string;
  passed: boolean;
  available: boolean;
  detail: string;
  mandatory: boolean;
}

export interface ArbDiscoveredPool {
  mint: string;
  symbol: string;
  name: string;
  poolAddress: string;
  dex: string;
  poolType: string;
  pairLabel: string;
  liquidityUsd: number;
  volume24hUsd: number;
  priceUsd: number;
  priceSol: number;
  priceChange5mPct: number;
  txCount5m: number;
  poolCreatedAtMs: number;
  discoveredAtMs: number;
  ageMinutes: number;
  source: string;
}

export interface ArbDiscoveredToken {
  mint: string;
  symbol: string;
  name: string;
  primaryPoolAddress: string;
  primaryDex: string;
  poolsCount: number;
  pools: ArbDiscoveredPool[];
  poolCreatedAtMs: number;
  discoveredAtMs: number;
  ageMinutes: number;
  liquidityUsd: number;
  liquidityDeltaPct: number;
  volume24hUsd: number;
  priceUsd: number;
  priceSol: number;
  priceChange5mPct: number;
  securityStatus: 'PENDING' | 'PASS' | 'REJECT';
  riskScore: number | null;
  missingChecks: string[];
  failedChecks: string[];
  securityChecks: ArbSecurityCheckItem[];
  arbStatus: string;
}

export interface ArbOpportunity {
  id: string;
  mint: string;
  symbol: string;
  name: string;
  poolA: string;
  poolB: string;
  dexA: string;
  dexB: string;
  buyQuoteTokensOut: number;
  sellQuoteSolOut: number;
  tradeSizeSol: number;
  expectedGrossProfitSol: number;
  dexSwapFeeEstSol: number;
  baseTxFeeSol: number;
  priorityFeeSol: number;
  transferFeeSol: number;
  ataRentEstSol: number;
  estimatedTxCostsSol: number;
  estimatedNetProfitSol: number;
  estimatedNetProfitPct: number;
  slippageBps: number;
  priceImpactBuyPct: number;
  priceImpactSellPct: number;
  atomicSupported: boolean;
  simulatedOk: boolean;
  simulationUnits?: number;
  simulationError?: string;
  quoteTimestampMs: number;
  status: 'EXECUTABLE' | 'REJECTED' | 'STALE' | 'EXECUTED' | 'FAILED';
  rejectionReason?: string;
}

export interface ArbPosition {
  id: string;
  mint: string;
  symbol: string;
  mode: ArbMode;
  entryPriceSol: number;
  entryAmountTokens: number;
  positionSizeSol: number;
  actualTxFeesSol: number;
  currentEstimatedValueSol: number;
  unrealizedPnlSol: number;
  txSignatures: string[];
  openedAtMs: number;
  status: 'OPEN' | 'RECONCILED_CLOSED' | 'MANUAL_REVIEW';
}

export interface ArbTradeRecord {
  id: string;
  timestampMs: number;
  mode: ArbMode;
  mint: string;
  symbol: string;
  tradeType: 'PAPER_ATOMIC_ARB' | 'LIVE_ATOMIC_ARB' | 'FAILED_ATOMIC_TX';
  dexA: string;
  dexB: string;
  poolA: string;
  poolB: string;
  txSignature: string;
  actualExecutionPriceSol: number;
  actualTokenAmount: number;
  actualSolSpent: number;
  actualSolReceived: number;
  actualFeesSol: number;
  realizedPnlSol: number;
  estimatedProfitSol: number;
  status: 'SIMULATED' | 'CONFIRMED' | 'FAILED';
  error?: string;
}

export interface ArbLogEntry {
  id: string;
  timestampMs: number;
  category: ArbLogCategory;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

export interface ArbWalletSnapshot {
  monitorWalletAddress: string | null;
  monitorWalletBalanceSol: number | null;
  tradingWalletAddress: string | null;
  tradingWalletMasked: string;
  tradingWalletUnlocked: boolean;
  tradingWalletBalanceSol: number | null;
  sameAddressConflict: boolean;
  lastReconciledAtMs: number | null;
}

export interface ArbMetricsSnapshot {
  mode: ArbMode;
  running: boolean;
  startedAtMs: number | null;
  uptimeSec: number;
  solPriceUsd: number | null;
  availableSol: number;
  startingCapitalSol: number;
  investedCapitalSol: number;
  openPositionsCount: number;
  realizedPnlSol: number;
  unrealizedPnlSol: number;
  totalTxFeesSol: number;
  dailyPnlSol: number;
  dailyExpenditureSol: number;
  opportunitiesDetected: number;
  opportunitiesRejected: number;
  executedTrades: number;
  failedTransactions: number;
  lastScanAtMs: number | null;
}

export interface ArbStatusSnapshot {
  ok: boolean;
  metrics: ArbMetricsSnapshot;
  wallet: ArbWalletSnapshot;
  settings: ArbSettings;
  discoveredTokens: ArbDiscoveredToken[];
  opportunities: ArbOpportunity[];
  positions: ArbPosition[];
  trades: ArbTradeRecord[];
  logs: ArbLogEntry[];
  pythonAvailable: boolean;
  pythonInfo: string;
}
