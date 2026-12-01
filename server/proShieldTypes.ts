export type ProMode = 'paper' | 'live';

export type ProLogCategory =
  | 'application'
  | 'discovery'
  | 'shield'
  | 'strategy'
  | 'transaction'
  | 'trade'
  | 'error';

export interface ProShieldSettings {
  mode: ProMode;
  tradingEnabled: boolean;
  tradeSizeSol: number;
  maxOpenPositions: number;
  maxDailyLossSol: number;
  // Strategy 1: Smart Money Confirmation
  smartMoneyQuorum: number; // min whale wallets holding/buying
  // Strategy 2: MEV & Jito Bundle Protection
  jitoTipSol: number;
  useJitoBundles: boolean;
  maxSlippageBps: number;
  // Strategy 3: Strict LP Lock & Burn
  minLpLockedPct: number; // e.g. 100%
  blockUnlockedLp: boolean;
  // Strategy 4: Dynamic Partial Selling & Break-Even Trailing
  partialTakeProfitPct: number; // e.g. 50% gain
  partialSellFractionPct: number; // e.g. 50% sold
  trailingStopLossPct: number; // e.g. 8% drop from peak (guaranteed net profit floor)
  // Strategy 5: Sybil Cluster & Creator Tracking
  maxSharedFunderCount: number;
  freshWalletMinutes: number;
  blockRepeatRuggers: boolean;
  maxRugCheckScore: number;
  // Strategy 0: Brand-New Coin & Rapid Momentum Filters
  maxTokenAgeMinutes: number; // reject older tokens (default 60m)
  minTxns5m: number; // require active trades in last 5m (default 3)
}

export interface ProShieldCheckItem {
  name: string;
  passed: boolean;
  detail: string;
  mandatory: boolean;
}

export interface ProTestToken {
  mint: string;
  symbol: string;
  name: string;
  dex: string;
  url: string;
  creator?: string;
  creatorLaunches?: number;
  creatorRugs?: number;
  liquidityUsd: number;
  priceUsd: number;
  priceSol: number;
  lpLockedPct: number;
  rugScore: number;
  smartMoneyBuyersCount: number;
  sybilClusterCount: number;
  creatorPriorRugs: number;
  ageMinutes?: number;
  txns5m?: number;
  buys5m?: number;
  sells5m?: number;
  volume5mUsd?: number;
  securityPassed: boolean;
  checks: ProShieldCheckItem[];
  evaluationStatus: 'PENDING' | 'APPROVED_BUY' | 'REJECTED';
  rejectionReason?: string;
}

export interface ProPosition {
  id: string;
  mint: string;
  symbol: string;
  name?: string;
  dex: string;
  source: string;
  url: string; // DexScreener chart & pair URL
  creator?: string;
  creatorLaunches?: number;
  creatorRugs?: number;
  ageMinutes?: number;
  txns5m?: number;
  buys5m?: number;
  sells5m?: number;
  mode: ProMode;
  // Prices in USD (matches DexScreener chart directly)
  entryPriceUsd: number;
  currentPriceUsd: number;
  // Prices in SOL
  entryPriceSol: number;
  currentPriceSol: number;
  // Position amounts
  costUsd: number;
  costSol: number;
  currentValueUsd: number;
  currentValueSol: number;
  qty: number;
  remainingTokens: number;
  partialSold: boolean;
  realizedPartialSol: number;
  realizedPartialUsd: number;
  // PnL metrics
  unrealizedPnlUsd: number;
  unrealizedPnlSol: number;
  pnlPct: number;
  peakPriceUsd: number;
  lowPriceUsd: number;
  peakGainPct: number;
  lowLossPct: number;
  trailingActive: boolean;
  trailingFloorPct: number | null;
  status: 'OPEN' | 'CLOSED_PROFIT' | 'CLOSED_STOP';
  openedAtMs: number;
  lastUpdatedMs: number;
}

export interface ProTradeRecord {
  id: string;
  timestampMs: number;
  mode: ProMode;
  mint: string;
  symbol: string;
  tradeType: 'BUY' | 'PARTIAL_SELL' | 'TAKE_PROFIT' | 'STOP_LOSS' | 'TRAILING_STOP';
  txSignature: string;
  entryPriceUsd: number;
  exitPriceUsd: number;
  entryPriceSol: number;
  exitPriceSol: number;
  costUsd: number;
  proceedsUsd: number;
  costSol: number;
  proceedsSol: number;
  realizedPnlUsd: number;
  realizedPnlSol: number;
  pnlPct: number;
  tokenAmount: number;
  status: 'SIMULATED' | 'CONFIRMED';
  dexscreenerUrl?: string;
  error?: string;
}

export interface ProLogEntry {
  id: string;
  timestampMs: number;
  category: ProLogCategory;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

export interface ProStatusSnapshot {
  ok: boolean;
  solPriceUsd: number;
  priceAgeSec: number | null;
  metrics: {
    mode: ProMode;
    running: boolean;
    startedAtMs: number | null;
    uptimeSec: number;
    cashUsd: number;
    cashSol: number;
    totalValueUsd: number;
    totalValueSol: number;
    openPnlUsd: number;
    openPnlSol: number;
    todayPnlUsd: number;
    todayPnlSol: number;
    realizedPnlUsd: number;
    realizedPnlSol: number;
    winRateText: string;
    closedTradesCount: number;
    openPositionsCount: number;
    maxSlots: number;
    executedBuys: number;
    blockedTrades: number;
  };
  settings: ProShieldSettings;
  testTokens: ProTestToken[];
  positions: ProPosition[];
  trades: ProTradeRecord[];
  logs: ProLogEntry[];
}
