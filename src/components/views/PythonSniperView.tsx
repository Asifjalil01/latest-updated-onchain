import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Check,
  Clock,
  Coins,
  Copy,
  Download,
  ExternalLink,
  Globe,
  PauseCircle,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Terminal,
  Trash2,
  TrendingDown,
  Users,
  Wallet,
  Zap,
} from 'lucide-react';
import { useBotStore } from '../../store/useBotStore';
import {
  fmtSolAmount,
  fmtSolPrice,
  fmtSignedUsdAndSol,
  fmtUnsignedUsdAndSol,
  fmtUsdPrice,
  formatBotUptime,
  formatTrailingModeHint,
  isPyOptionEnabled,
  orderLogsNewestFirst,
  usdToSol,
  validatePythonSniperSettings,
  type EnrichedSniperTrade,
} from '../../utils/sniperFormat';
import type {
  BacktestResult,
  CandidateQueueEntry,
  DexScorecardRow,
  OrphanSweepResult,
  RejectionOutcomeRecord,
  RentAuditReport,
} from '../../types';

export type UnifiedBotSection =
  | 'dashboard'
  | 'signals'
  | 'history'
  | 'settings'
  | 'logs'
  | 'tools';

interface SniperPosition {
  symbol: string;
  qty: number;
  entry_price: number;
  current_price?: number;
  cost: number;
  cost_sol?: number;
  original_cost?: number;
  principal_recovered?: boolean;
  recovered_usd?: number;
  next_scale_out_pct?: number;
  scale_out_count?: number;
  tx_buy?: string;
  opened: number;
  url: string;
  pnl_pct?: number;
  pnl_usd?: number;
  peak_price?: number;
  low_price?: number;
  peak_pct?: number;
  low_pct?: number;
  trailing_active?: boolean;
  trailing_floor_pct?: number | null;
  dex?: string;
  source?: string;
  creator?: string;
  creator_launches?: number;
  creator_prior_launches?: number;
  creator_rugged?: number;
  creator_fast_rug_min?: number | null;
  age_at_entry?: number;
  last_updated?: number;
  last_sell_error?: string;
  last_sell_error_at?: number;
  smart_money_entry?: boolean;
  smart_wallets_hit?: string[];
  smart_wallet_details?: Array<{
    address: string;
    label?: string;
    winRate?: number;
    source?: string;
  }>;
  alpha_signal_entry?: boolean;
  alpha_source?: string;
  alpha_risk_score?: number;
  pulse_entry?: boolean;
  pulse_stage?: string;
  pulse_source?: string;
  pulse_curve_pct?: number;
  pulse_risk_score?: number;
}

interface SniperLiveWallet {
  unlocked: boolean;
  publicKey: string | null;
  maskedPublicKey: string;
  balanceSol: number | null;
  balanceUsd: number | null;
  healthyRpcs: number;
}

interface SniperLog {
  id: string;
  timestamp: string;
  message: string;
  tag: string;
}

interface SmartWalletProfile {
  address: string;
  label?: string;
  category?: string;
  winRate?: string;
  wins?: number;
  totalTrades?: number;
  recentToken?: string;
  recentMint?: string;
  recentAction?: 'HOLDING' | 'CLOSED_PROFIT';
  heldMints?: Array<{
    mint: string;
    symbol: string;
    uiAmount: number;
    ageHours: number;
  }>;
  totalProfitSol?: number;
  source?: string;
  updatedAt?: number;
}

const USD_SETTING_KEYS = new Set([
  'start_balance_usd',
  'trade_size_usd',
  'daily_loss_limit_usd',
  'min_liquidity_usd',
  'min_volume_m5_usd',
  'pulse_stage3_min_liquidity_usd',
]);

type SettingKind = 'float' | 'int' | 'bool' | 'string' | 'tier' | 'pulse_stage';

interface UnifiedSettingMeta {
  key: string;
  label: string;
  kind: SettingKind;
  note: string;
  defaultOptOn?: boolean;
}

const CORE_SIZING_AND_EXIT_FIELDS: UnifiedSettingMeta[] = [
  {
    key: 'trade_size_usd',
    label: 'Trade size $',
    kind: 'float',
    note: 'USD invested per coin buy (auto-converted to SOL in Live and synced across Pulse & Alpha).',
  },
  {
    key: 'max_open_positions',
    label: 'Max open positions',
    kind: 'int',
    note: 'Max concurrent held positions; new entries pause until an open slot frees.',
  },
  {
    key: 'daily_loss_limit_usd',
    label: 'Daily loss limit $',
    kind: 'float',
    note: 'Halts new entries for the day once realized daily loss hits this cap.',
  },
  {
    key: 'take_profit_pct',
    label: 'Take profit % (arms trailing stop)',
    kind: 'float',
    note: 'Target % gain before locking profits with Trailing Stop (or selling directly if trail = 0).',
  },
  {
    key: 'trailing_stop_pct',
    label: 'Trailing stop % from peak',
    kind: 'float',
    note: 'Drawdown % from post-TP peak that triggers exit.',
  },
  {
    key: 'stop_loss_pct',
    label: 'Stop loss % (0 = off)',
    kind: 'float',
    note: 'Max allowed loss % from entry before force-selling.',
  },
  {
    key: 'max_hold_minutes',
    label: 'Max hold duration (minutes)',
    kind: 'int',
    note: 'Force-closes stagnant trades after this many minutes to free capital slots.',
  },
  {
    key: 'stall_exit_minutes',
    label: 'Stall early exit (minutes)',
    kind: 'int',
    note: 'Exits flat/weak trades after this many minutes if profit never reached TP momentum.',
  },
  {
    key: 'slippage_pct',
    label: 'Slippage tolerance %',
    kind: 'float',
    note: 'Swap slippage cap for paper simulation & live Jupiter/PumpPortal execution.',
  },
  {
    key: 'use_real_swap_quotes',
    label: 'Real Jupiter reverse swap quotes',
    kind: 'bool',
    note: 'Prices open exit triggers using live Jupiter token->SOL sell quotes.',
  },
];

const PULSE_AND_MOMENTUM_FIELDS: UnifiedSettingMeta[] = [
  {
    key: 'pulse_stage',
    label: 'Pulse target stage',
    kind: 'pulse_stage',
    note: 'Stage 2 buys bonding curves before migration (lower price, faster profit); Stage 3 buys graduated AMM pools.',
  },
  {
    key: 'pulse_stage2_min_curve_pct',
    label: 'Stage 2 min bonding curve %',
    kind: 'float',
    note: 'Minimum Pump.fun curve fill % to qualify as Stage 2 (prevents dead newborn noise).',
  },
  {
    key: 'pulse_stage2_max_curve_pct',
    label: 'Stage 2 max bonding curve %',
    kind: 'float',
    note: 'Maximum Pump.fun curve fill % (avoid buying right into 86–100% dev-dump/graduation tops).',
  },
  {
    key: 'pulse_stage2_min_real_sol',
    label: 'Stage 2 min real SOL in curve',
    kind: 'float',
    note: 'Requires real SOL demand deposited into the bonding curve before entering.',
  },
  {
    key: 'pulse_stage3_min_liquidity_usd',
    label: 'Stage 3 min AMM liquidity $',
    kind: 'float',
    note: 'Minimum migrated AMM pool liquidity required for Stage 3 entries.',
  },
  {
    key: 'pulse_min_non_pool_holders',
    label: 'Min non-pool private holders',
    kind: 'int',
    note: 'Requires at least this many real distinct private holders outside pool/vault accounts.',
  },
  {
    key: 'min_age_minutes',
    label: 'Min coin age (minutes)',
    kind: 'float',
    note: 'Skips tokens younger than this window to let initial bundle spam clear.',
  },
  {
    key: 'max_age_minutes',
    label: 'Max coin age (minutes)',
    kind: 'float',
    note: 'Skips older coins outside your active sniper momentum window.',
  },
  {
    key: 'min_liquidity_usd',
    label: 'Min pool liquidity $',
    kind: 'float',
    note: 'Baseline minimum liquidity for Alpha Signals and New Launch Sniper entries.',
  },
  {
    key: 'min_volume_m5_usd',
    label: 'Min 5-min volume $ (0 = off)',
    kind: 'float',
    note: 'Minimum 5-minute trading volume to confirm active market participation.',
  },
  {
    key: 'min_buys_m5',
    label: 'Min buys last 5 min',
    kind: 'int',
    note: 'Requires at least this many buy transactions in the last 5 minutes.',
  },
  {
    key: 'min_buy_sell_ratio_m5',
    label: 'Min buy/sell ratio (5 min)',
    kind: 'float',
    note: 'Buys must exceed sells by this multiplier over the last 5 minutes.',
  },
  {
    key: 'min_unique_traders_5m',
    label: 'Min unique traders (5 min)',
    kind: 'int',
    note: 'Distinct wallets trading in the last 5 minutes to avoid wash bots.',
  },
  {
    key: 'max_price_change_m5_pct',
    label: 'Max 5-min pump cap % (anti-top)',
    kind: 'float',
    note: 'Skips coins already spiked past this +X% 5-min candle to avoid exit liquidity tops.',
  },
  {
    key: 'pulse_refresh_interval_sec',
    label: 'Signal feed refresh interval (s)',
    kind: 'int',
    note: 'Background cadence for Pulse & Alpha signal discovery scans.',
  },
];

const ANTI_RUG_CORE_FIELDS: UnifiedSettingMeta[] = [
  {
    key: 'use_rugcheck',
    label: 'Hard RugCheck & RPC Audit',
    kind: 'bool',
    note: 'Verifies mint/freeze authority, Token-2022 hazards, and RugCheck risk reports.',
  },
  {
    key: 'strict_rugcheck',
    label: 'Strict fail-closed RugCheck',
    kind: 'bool',
    note: 'Rejects coins with missing RugCheck reports or any elevated warning flag.',
  },
  {
    key: 'rugcheck_max_score',
    label: 'Max RugCheck risk score (0–100)',
    kind: 'float',
    note: 'Blocks tokens whose RugCheck risk score exceeds this limit.',
  },
  {
    key: 'block_insider_bundles',
    label: 'Block bundled insider wallets',
    kind: 'bool',
    note: 'Rejects block-0 coordinated dev/sniper bundle allocations.',
  },
  {
    key: 'check_creator_history',
    label: 'Creator history & fast-rug guard',
    kind: 'bool',
    note: 'Audits deployer wallet history for prior launches and fast rugpulls.',
  },
  {
    key: 'max_creator_launches',
    label: 'Max creator prior launches',
    kind: 'int',
    note: 'Rejects serial launchers exceeding this prior token count.',
  },
  {
    key: 'max_creator_rugged_coins',
    label: 'Max creator prior rugged coins',
    kind: 'int',
    note: 'Rejects deployers with more than this many prior confirmed rugs.',
  },
  {
    key: 'creator_fast_rug_window_min',
    label: 'Fast-rug block window (min)',
    kind: 'int',
    note: 'Blocks creators who previously rugged a token within this many minutes of launch.',
  },
  {
    key: 'max_dev_hold_pct',
    label: 'Max dev wallet holdings %',
    kind: 'float',
    note: 'Rejects launches where the creator wallet retains above this % of supply.',
  },
  {
    key: 'max_top10_holder_pct',
    label: 'Max top-10 private holders %',
    kind: 'float',
    note: 'Caps combined supply concentration among top-10 non-pool wallets.',
  },
];

const EXECUTION_FIELDS: UnifiedSettingMeta[] = [
  {
    key: 'priority_fee_tier',
    label: 'Priority fee speed tier',
    kind: 'tier',
    note: 'Solana compute priority speed tier for live swap landing.',
  },
  {
    key: 'jito_tip_sol',
    label: 'Jito validator tip (SOL)',
    kind: 'float',
    note: 'Tip attached to live swaps & anti-sandwich Jito bundles (0 = off).',
  },
  {
    key: 'custom_rpc_url',
    label: 'Private RPC URL (Helius / QuickNode)',
    kind: 'string',
    note: 'Optional dedicated RPC prioritized ahead of public endpoints.',
  },
];

const UNIFIED_FIELD_KEYS = [
  ...CORE_SIZING_AND_EXIT_FIELDS,
  ...PULSE_AND_MOMENTUM_FIELDS,
  ...ANTI_RUG_CORE_FIELDS,
  ...EXECUTION_FIELDS,
];

const ADVANCED_PRO_DESK_KEYS: Array<[string, 'bool' | 'int' | 'float' | 'string' | 'list']> = [
  ['anti_sybil_enabled', 'bool'],
  ['fresh_wallet_minutes', 'int'],
  ['max_shared_funder_count', 'int'],
  ['smart_money_enabled', 'bool'],
  ['smart_money_scan_mode', 'string'],
  ['smart_wallets', 'list'],
  ['smart_money_min_confluence', 'int'],
  ['smart_money_size_boost_pct', 'float'],
  ['smart_money_auto_exit_on_sell', 'bool'],
  ['smart_money_auto_discover', 'bool'],
  ['smart_money_max_wallets', 'int'],
  ['smart_money_refresh_interval_sec', 'int'],
  ['smart_money_prioritize_entries', 'bool'],
  ['smart_money_follow_older_coins', 'bool'],
  ['smart_money_max_coin_age_hours', 'int'],
  ['feed_pulse_enabled', 'bool'],
  ['feed_alpha_enabled', 'bool'],
  ['feed_sniper_enabled', 'bool'],
  ['alpha_signal_auto_find', 'bool'],
  ['alpha_signal_auto_snipe', 'bool'],
  ['alpha_signal_refresh_interval_sec', 'int'],
  ['alpha_signal_max_risk_score', 'int'],
  ['alpha_signal_min_real_sol', 'float'],
  ['pulse_auto_find', 'bool'],
  ['pulse_auto_buy', 'bool'],
  ['pulse_stage3_require_pullback', 'bool'],
  ['pulse_stage3_pullback_pct', 'float'],
  ['pulse_stage3_wait_sec', 'float'],
  ['pulse_conviction_sizing', 'bool'],
  ['reused_socials_enabled', 'bool'],
  ['max_social_reuse_count', 'int'],
  ['ws_exit_stream_enabled', 'bool'],
  ['jito_dontfront_enabled', 'bool'],
  ['orphan_sweep_enabled', 'bool'],
  ['post_migration_pullback_enabled', 'bool'],
  ['migration_min_dip_pct', 'float'],
  ['migration_wait_sec', 'int'],
  ['pre_migration_curve_enabled', 'bool'],
  ['pre_migration_curve_min_pct', 'float'],
  ['pre_migration_curve_max_pct', 'float'],
  ['wash_trade_filter_enabled', 'bool'],
  ['min_unique_makers_ratio', 'float'],
  ['sol_regime_filter_enabled', 'bool'],
  ['sol_regime_max_drop_pct', 'float'],
  ['sol_regime_action', 'string'],
  ['anti_top_wick_enabled', 'bool'],
  ['max_short_spike_pct', 'float'],
  ['conviction_sizing_enabled', 'bool'],
  ['conviction_min_mult', 'float'],
  ['conviction_max_mult', 'float'],
  ['streak_throttle_enabled', 'bool'],
  ['streak_loss_limit', 'int'],
  ['streak_cooldown_minutes', 'int'],
  ['streak_action', 'string'],
  ['narrative_cap_enabled', 'bool'],
  ['max_same_narrative_positions', 'int'],
  ['auto_reclaim_rent_enabled', 'bool'],
];

const SNIPER_WEBSITE_OPTIONS: Array<{ id: string; name: string; domain: string; note: string }> = [
  { id: 'pumpfun', name: 'Pump.fun', domain: 'pump.fun', note: 'Bonding-curve & *pump launches' },
  { id: 'pumpswap', name: 'PumpSwap', domain: 'swap.pump.fun', note: 'Graduated Pump.fun AMM pools' },
  { id: 'axiom', name: 'Axiom Trade', domain: 'axiom.trade', note: 'Axiom Pulse / Trenches launchpads' },
  { id: 'letsbonk', name: 'LetsBonk.fun', domain: 'letsbonk.fun', note: 'Bonk launchpad & *bonk mints' },
  { id: 'raydium', name: 'Raydium / LaunchLab', domain: 'raydium.io', note: 'Raydium CPMM, CLMM & LaunchLab' },
  { id: 'meteora', name: 'Meteora', domain: 'meteora.ag', note: 'Meteora DLMM & DAMM v2 pools' },
  { id: 'moonshot', name: 'Moonshot', domain: 'moonshot.cc', note: 'Moonshot launchpad & *moon mints' },
  { id: 'bags', name: 'Bags', domain: 'bags.fm', note: 'Bags.fm creator fee launches' },
  { id: 'believe', name: 'Believe', domain: 'believe.app', note: 'Believe / LaunchCoin launches' },
  { id: 'boop', name: 'Boop', domain: 'boop.fun', note: 'Boop.fun meme launches' },
  { id: 'orca', name: 'Orca', domain: 'orca.so', note: 'Orca Whirlpool DEX pools' },
  { id: 'jupiter', name: 'Jupiter', domain: 'jup.ag', note: 'Jupiter Studio / recent feed' },
  { id: 'gmgn', name: 'GMGN', domain: 'gmgn.ai', note: 'GMGN sniper & trench pools' },
  { id: 'photon', name: 'Photon', domain: 'photon-sol.tinyastro.io', note: 'Photon Solana meme pools' },
  { id: 'bullx', name: 'BullX', domain: 'bullx.io', note: 'BullX Pump Vision pools' },
  { id: 'dexscreener', name: 'DexScreener', domain: 'dexscreener.com', note: 'DexScreener indexed / profile feeds' },
  { id: 'geckoterminal', name: 'GeckoTerminal', domain: 'geckoterminal.com', note: 'GeckoTerminal new pools feed' },
];

interface SniperProtectionModuleOption {
  key: string;
  group: 'speed' | 'safety';
  label: string;
  defaultValue: boolean;
  description: string;
  linkedTo: string;
}

const SNIPER_PROTECTION_MODULES: SniperProtectionModuleOption[] = [
  {
    key: 'fast_live_buy_enabled',
    group: 'speed',
    label: 'Fast Live Buy Pipeline',
    defaultValue: true,
    description:
      'Releases internal lock during HTTP swaps, reuses verified token decimals, and caps post-buy balance RPC wait at 750ms.',
    linkedTo: 'Priority fee · Jito tip · Private RPC',
  },
  {
    key: 'parallel_rug_screen_enabled',
    group: 'speed',
    label: 'Parallel Top-3 Rug Pre-Screening',
    defaultValue: true,
    description:
      'Screens the top 3 ranked candidates concurrently across worker threads so passing coins reach execution faster.',
    linkedTo: 'Hard RugCheck · Top-10 holders',
  },
  {
    key: 'jupiter_quota_guard_enabled',
    group: 'speed',
    label: 'Jupiter 429 Quota Guard',
    defaultValue: true,
    description:
      'Pauses background exit reverse-quote polling during active live swaps to prevent HTTP 429 throttling.',
    linkedTo: 'Reverse swap quotes',
  },
  {
    key: 'direct_dex_fallback_enabled',
    group: 'speed',
    label: 'Direct PumpPortal & Raydium Instant Fallback',
    defaultValue: true,
    description:
      'Immediately routes via PumpPortal trade-local or Raydium Trade API if Jupiter returns 429 or lacks a fresh route.',
    linkedTo: 'Slippage % · Priority fee',
  },
  {
    key: 'early_rug_shield_enabled',
    group: 'safety',
    label: 'Early-Launch Rugpull Shield (Pre-Buy + Live Dev-Dump Exit)',
    defaultValue: true,
    description:
      'Blocks dev sniper bundles, thin curve spoofs, >18% single whales, >34% top-3 splits, and >30% sell taxes; triggers instant dev-dump exits.',
    linkedTo: 'Anti-Sybil · Dev dump protection',
  },
  {
    key: 'anti_rug_tight_score_enabled',
    group: 'safety',
    label: 'Tight Anti-Rug Score & Whale Cap (<= 45 / <= 30%)',
    defaultValue: true,
    description:
      'Enforces stricter limits: rejects RugCheck >= 45, Top-10 non-pool > 30%, and single private holder > 12%.',
    linkedTo: 'Max RugCheck score · Top-10 holders',
  },
  {
    key: 'anti_rug_pool_depth_check_enabled',
    group: 'safety',
    label: 'Real Pool Depth & MCap/LP Ratio Guard ($2.5k / 80x)',
    defaultValue: true,
    description:
      'Requires >= $2,500 effective liquidity and blocks inflated MCap > 80x Liquidity wash-trade traps.',
    linkedTo: 'Min liquidity $',
  },
  {
    key: 'anti_rug_sell_sim_enabled',
    group: 'safety',
    label: 'Always Simulate Exit Swap (10% Impact Cap)',
    defaultValue: true,
    description:
      'Runs live Jupiter token->SOL sell simulation before every buy and rejects if impact exceeds 10% (transient 429s enter WATCH hold).',
    linkedTo: 'Jupiter Quota Guard · Slippage %',
  },
  {
    key: 'anti_rug_copycat_cooldown_enabled',
    group: 'safety',
    label: 'Copycat Ticker Cooldown (10 Min After Reject)',
    defaultValue: true,
    description:
      'Places rejected ticker clones on a 10-minute cooldown unless liquidity reaches >= $15k.',
    linkedTo: 'Hard RugCheck · Launchpads',
  },
  {
    key: 'require_lp_locked',
    group: 'safety',
    label: 'Require Burned/Locked LP >= 80% (AMM & Meteora)',
    defaultValue: true,
    description:
      'Rejects standard AMM and Meteora pools unless >= 80% LP is burned or locked.',
    linkedTo: 'Hard RugCheck · Stage 3 AMM',
  },
  {
    key: 'auto_rug_exit',
    group: 'safety',
    label: 'Auto Emergency Sell on LP Drain (AMM Pools)',
    defaultValue: true,
    description:
      'Forces urgent market sell after 2 consecutive confirmed >= 50% liquidity drops on AMM pools.',
    linkedTo: 'Stop loss % · Slippage %',
  },
  {
    key: 'use_dex_profiles',
    group: 'safety',
    label: 'Include DexScreener Token Profiles Feed (Higher Rug Risk)',
    defaultValue: false,
    description:
      'Scans unvetted DexScreener paid token profiles. Disabled by default to block paid-promo rugpulls.',
    linkedTo: 'New Launches feed',
  },
];

function fmtHeld(minutes: number): string {
  if (minutes < 1) {
    return `${Math.max(1, Math.floor(minutes * 60))}s`;
  }
  if (minutes < 60) {
    return `${Math.floor(minutes)}m`;
  }
  const h = Math.floor(minutes / 60);
  const m = Math.floor(minutes % 60);
  return `${h}h ${m}m`;
}

function fmtDate(isoStr: string): string {
  try {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return isoStr;
  }
}

export function PythonSniperView({ section = 'dashboard' }: { section?: UnifiedBotSection }) {
  const { apiFetch, apiToken, pushToast, setActiveTab: setAppViewTab, refreshSniperStatus } =
    useBotStore();

  const [mode, setMode] = useState<'paper' | 'dry_run' | 'live'>('paper');
  const [running, setRunning] = useState(false);
  const [liveWallet, setLiveWallet] = useState<SniperLiveWallet>({
    unlocked: false,
    publicKey: null,
    maskedPublicKey: 'Not connected',
    balanceSol: null,
    balanceUsd: null,
    healthyRpcs: 0,
  });
  const [state, setState] = useState<{
    cash: number;
    wallet_sol?: number | null;
    positions: Record<string, SniperPosition>;
    closed: number;
    wins: number;
    total_pnl: number;
    day_pnl: number;
    last_price_time?: number;
    scan_paused?: boolean;
    last_sell_time?: number;
    cooldown_remaining_sec?: number;
  }>({
    cash: 50.0,
    wallet_sol: null,
    positions: {},
    closed: 0,
    wins: 0,
    total_pnl: 0.0,
    day_pnl: 0.0,
    last_price_time: 0,
    scan_paused: false,
    last_sell_time: 0,
    cooldown_remaining_sec: 0,
  });

  const [serverSettings, setServerSettings] = useState<Record<string, any>>({});
  const [draftSettings, setDraftSettings] = useState<Record<string, any>>({});
  const [isSettingsDirty, setIsSettingsDirty] = useState(false);
  const isSettingsDirtyRef = useRef(false);
  const settingsLoadedRef = useRef(false);
  const markSettingsDirty = (dirty: boolean) => {
    isSettingsDirtyRef.current = dirty;
    setIsSettingsDirty(dirty);
  };

  const [trades, setTrades] = useState<EnrichedSniperTrade[]>([]);
  const [logs, setLogs] = useState<SniperLog[]>([]);
  const [solPriceUsd, setSolPriceUsd] = useState<number | null>(null);
  const [priceAgeSec, setPriceAgeSec] = useState<number | null>(null);
  const [scanPaused, setScanPaused] = useState(false);
  const [cooldownSec, setCooldownSec] = useState<number>(0);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [exportingCsv, setExportingCsv] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  // Signals Hub sub-tab selector
  const [signalFeedTab, setSignalFeedTab] = useState<'pulse' | 'alpha' | 'smart_money'>('pulse');

  const [alphaSignals, setAlphaSignals] = useState<
    Array<{
      id: string;
      mint: string;
      symbol: string;
      name: string;
      source: string;
      channelType?: string;
      realSol: number;
      liquidityUsd?: number;
      devBuySol: number;
      buys5m?: number;
      sells5m?: number;
      riskScore: number;
      timestamp: string;
      status: 'AUTO_SNIPED' | 'READY' | 'PENDING' | 'SKIPPED';
      skipReason?: string;
    }>
  >([]);
  const [alphaLoading, setAlphaLoading] = useState(false);
  const [alphaLastScanAt, setAlphaLastScanAt] = useState<number | null>(null);

  const [pulseSignals, setPulseSignals] = useState<
    Array<{
      id: string;
      mint: string;
      symbol: string;
      name: string;
      stage: 'stage2' | 'stage3';
      source: string;
      dexId: string;
      curvePct: number;
      realSol: number;
      liquidityUsd: number;
      buys5m: number;
      sells5m: number;
      priceChange5m: number;
      volume5m: number;
      riskScore: number;
      timestamp: string;
      status: 'AUTO_BUY' | 'READY' | 'PENDING' | 'SKIPPED';
      skipReason?: string;
    }>
  >([]);
  const [pulseLoading, setPulseLoading] = useState(false);
  const [pulseLastScanAt, setPulseLastScanAt] = useState<number | null>(null);
  const [pulseManualMint, setPulseManualMint] = useState('');
  const [pulseManualBuying, setPulseManualBuying] = useState(false);

  const [historySearch, setHistorySearch] = useState('');
  const [newSmartWalletInput, setNewSmartWalletInput] = useState('');
  const [smartWalletSearch, setSmartWalletSearch] = useState('');
  const [smartWalletProfiles, setSmartWalletProfiles] = useState<Record<string, SmartWalletProfile>>({});
  const [savingQuickConfig, setSavingQuickConfig] = useState(false);
  const [discoveringWhales, setDiscoveringWhales] = useState(false);
  const [discoveredWhales, setDiscoveredWhales] = useState<
    Array<{
      address: string;
      label: string;
      category?: string;
      winRate: string;
      recentToken: string;
      recentMint?: string;
      recentAction?: 'HOLDING' | 'CLOSED_PROFIT';
      totalProfitSol: number;
      source?: string;
    }>
  >([]);

  // Wallet & Execution Tools States
  const [pyRentReport, setPyRentReport] = useState<RentAuditReport | null>(null);
  const [pyRentLoading, setPyRentLoading] = useState(false);
  const [pyBurnDust, setPyBurnDust] = useState(false);
  const [pySweepResult, setPySweepResult] = useState<OrphanSweepResult | null>(null);
  const [pySweepLoading, setPySweepLoading] = useState(false);
  const [pyScorecardRows, setPyScorecardRows] = useState<DexScorecardRow[]>([]);
  const [pyScorecardLoading, setPyScorecardLoading] = useState(false);
  const [pyBacktestReq, setPyBacktestReq] = useState({
    lookbackHours: 24,
    takeProfitPct: 30,
    stopLossPct: 18,
    trailingEnabled: true,
    trailingDropPct: 8,
  });
  const [pyBacktestResult, setPyBacktestResult] = useState<BacktestResult | null>(null);
  const [pyBacktestLoading, setPyBacktestLoading] = useState(false);
  const [openPositionsSmartOnly, setOpenPositionsSmartOnly] = useState(false);

  // Candidate Queue & Post-Rejection Outcomes
  const [candidateQueue, setCandidateQueue] = useState<CandidateQueueEntry[]>([]);
  const [queueCounts, setQueueCounts] = useState({ total: 0, pass: 0, watch: 0, reject: 0 });
  const [queueFilter, setQueueFilter] = useState<'ALL' | 'PASS' | 'WATCH' | 'REJECT'>('ALL');
  const [rejectionOutcomes, setRejectionOutcomes] = useState<RejectionOutcomeRecord[]>([]);
  const [outcomeStats, setOutcomeStats] = useState({
    total: 0,
    evaluated: 0,
    ruggedCount: 0,
    dumpedCount: 0,
    flatCount: 0,
    pumpedCount: 0,
    catchRatePct: 0,
  });

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmSellMint, setConfirmSellMint] = useState<string | null>(null);
  const [confirmDeleteMint, setConfirmDeleteMint] = useState<string | null>(null);
  const [deletingMint, setDeletingMint] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [resettingDefaults, setResettingDefaults] = useState(false);

  const fetchAlphaSignals = async (discoverNow = false) => {
    try {
      setAlphaLoading(true);
      const url = discoverNow ? '/api/sniper/alpha-signals/discover' : '/api/sniper/alpha-signals';
      const data = await apiFetch<any>(
        url,
        discoverNow
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }
          : undefined
      );
      if (data?.ok && Array.isArray(data.signals)) {
        setAlphaSignals(data.signals);
        if (typeof data.lastScanAtMs === 'number') setAlphaLastScanAt(data.lastScanAtMs);
        if (discoverNow && typeof data.added === 'number' && data.added > 0) {
          pushToast({ kind: 'success', title: `Found ${data.added} new Alpha Signal(s)` });
        }
      }
    } catch {
      // ignore transient error
    } finally {
      setAlphaLoading(false);
    }
  };

  const fetchPulseSignals = async (discoverNow = false) => {
    try {
      setPulseLoading(true);
      const url = discoverNow ? '/api/sniper/pulse-signals/discover' : '/api/sniper/pulse-signals';
      const data = await apiFetch<any>(
        url,
        discoverNow
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) }
          : undefined
      );
      if (data?.ok && Array.isArray(data.signals)) {
        setPulseSignals(data.signals);
        if (typeof data.lastScanAtMs === 'number') setPulseLastScanAt(data.lastScanAtMs);
        if (discoverNow && typeof data.added === 'number' && data.added > 0) {
          pushToast({ kind: 'success', title: `Pulse scanner found ${data.added} Stage 2–3 coin(s)` });
        }
      }
    } catch {
      // ignore transient error
    } finally {
      setPulseLoading(false);
    }
  };

  const handleManualPulseBuy = async (mintOverride?: string) => {
    const mint = (mintOverride ?? pulseManualMint).trim();
    if (!mint || mint.length < 32) {
      pushToast({ kind: 'error', title: 'Valid Solana token mint required' });
      return;
    }
    setPulseManualBuying(true);
    try {
      const tipVal = Number(draftSettings.jito_tip_sol ?? draftSettings.pulse_jito_tip_sol ?? 0.0005);
      const res = await apiFetch<any>('/api/sniper/pulse-signals/buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mint, jitoTipSol: tipVal }),
      });
      pushToast({
        kind: res?.ok ? 'success' : 'error',
        title: res?.message || `Queued buy for ${mint.slice(0, 6)}...`,
      });
      if (!mintOverride) setPulseManualMint('');
      void fetchPulseSignals(false);
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Manual buy failed',
        body: err instanceof Error ? err.message : 'Error',
      });
    } finally {
      setPulseManualBuying(false);
    }
  };

  useEffect(() => {
    void fetchAlphaSignals(false);
    const intervalMs = section === 'signals' && signalFeedTab === 'alpha' ? 4000 : 10000;
    const t = setInterval(() => {
      void fetchAlphaSignals(false);
    }, intervalMs);
    return () => clearInterval(t);
  }, [section, signalFeedTab]);

  useEffect(() => {
    void fetchPulseSignals(false);
    const intervalMs = section === 'signals' && signalFeedTab === 'pulse' ? 3000 : 10000;
    const t = setInterval(() => {
      void fetchPulseSignals(false);
    }, intervalMs);
    return () => clearInterval(t);
  }, [section, signalFeedTab]);

  const fetchCandidateIntelligence = async () => {
    try {
      const [qRes, oRes] = await Promise.all([
        apiFetch<{ ok?: boolean; entries?: CandidateQueueEntry[]; counts?: { total: number; pass: number; watch: number; reject: number } }>('/api/sniper/candidate-queue'),
        apiFetch<{
          ok?: boolean;
          outcomes?: RejectionOutcomeRecord[];
          stats?: {
            total: number;
            evaluated: number;
            ruggedCount: number;
            dumpedCount: number;
            flatCount: number;
            pumpedCount: number;
            catchRatePct: number;
          };
        }>('/api/sniper/outcomes'),
      ]);
      if (qRes?.ok && Array.isArray(qRes.entries)) {
        setCandidateQueue(qRes.entries);
        if (qRes.counts) setQueueCounts(qRes.counts);
      }
      if (oRes?.ok && Array.isArray(oRes.outcomes)) {
        setRejectionOutcomes(oRes.outcomes);
        if (oRes.stats) setOutcomeStats(oRes.stats);
      }
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    if (section === 'tools') {
      void loadPyRentAudit();
      void loadPyScorecard();
    } else if (section === 'signals') {
      void fetchCandidateIntelligence();
      const t = setInterval(() => {
        void fetchCandidateIntelligence();
      }, 4000);
      return () => clearInterval(t);
    }
  }, [section]);

  const fetchStatus = async () => {
    try {
      const data = await apiFetch<any>('/api/sniper/status');
      if (data) {
        setMode(data.mode === 'live' ? 'live' : data.mode === 'dry_run' ? 'dry_run' : 'paper');
        setRunning(Boolean(data.running));
        setStartedAtMs(
          Boolean(data.running) && typeof data.started_at_ms === 'number'
            ? data.started_at_ms
            : Boolean(data.running) && typeof data.uptime_sec === 'number'
              ? Date.now() - data.uptime_sec * 1000
              : null
        );
        setState(data.state || {});
        if (data.live_wallet) {
          setLiveWallet(data.live_wallet);
        }
        const fetchedSettings = data.settings || {};
        setServerSettings(fetchedSettings);

        if (!settingsLoadedRef.current) {
          setDraftSettings(fetchedSettings);
          settingsLoadedRef.current = true;
        } else if (!isSettingsDirtyRef.current) {
          setDraftSettings(fetchedSettings);
        }

        setTrades(data.trades || []);
        setLogs(data.logs || []);
        if (data.smart_wallet_profiles && typeof data.smart_wallet_profiles === 'object') {
          setSmartWalletProfiles(data.smart_wallet_profiles);
        }
        if (typeof data.sol_price_usd === 'number' && data.sol_price_usd > 0) {
          setSolPriceUsd(data.sol_price_usd);
        }
        setPriceAgeSec(typeof data.price_age_sec === 'number' ? data.price_age_sec : null);
        setScanPaused(Boolean(data.scan_paused ?? data.state?.scan_paused));
        if (typeof data.cooldown_remaining_sec === 'number') {
          setCooldownSec(data.cooldown_remaining_sec);
        } else if (typeof data.state?.cooldown_remaining_sec === 'number') {
          setCooldownSec(data.state.cooldown_remaining_sec);
        } else {
          setCooldownSec(0);
        }
      }
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    void fetchStatus();
    const interval = setInterval(() => {
      void fetchStatus();
    }, 1000);
    return () => clearInterval(interval);
  }, [isSettingsDirty]);

  useEffect(() => {
    if (!running || !startedAtMs) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [running, startedAtMs]);

  const loadPyRentAudit = async () => {
    setPyRentLoading(true);
    try {
      const res = await apiFetch('/api/sniper/rent/audit');
      setPyRentReport(res as RentAuditReport);
    } catch (err) {
      pushToast({ kind: 'error', title: 'Rent audit failed', body: err instanceof Error ? err.message : 'Error' });
    } finally {
      setPyRentLoading(false);
    }
  };

  const handlePyReclaimRent = async (burnDust: boolean) => {
    setPyRentLoading(true);
    try {
      const res = (await apiFetch('/api/sniper/rent/reclaim', {
        method: 'POST',
        body: JSON.stringify({ burnDust }),
      })) as { closedCount: number; burnedCount: number; reclaimedSol: number };
      pushToast({
        kind: 'success',
        title: 'ATA Rent Reclaimed',
        body: `Closed ${res.closedCount} empty ATAs, burned ${res.burnedCount} dust accounts. Reclaimed +${res.reclaimedSol.toFixed(4)} SOL.`,
      });
      await loadPyRentAudit();
    } catch (err) {
      pushToast({ kind: 'error', title: 'Reclaim failed', body: err instanceof Error ? err.message : 'Error' });
    } finally {
      setPyRentLoading(false);
    }
  };

  const handlePyRunOrphanSweep = async () => {
    setPySweepLoading(true);
    try {
      const res = (await apiFetch('/api/sniper/sweep-orphans', {
        method: 'POST',
      })) as OrphanSweepResult;
      setPySweepResult(res);
      pushToast({
        kind: 'success',
        title: 'Orphan Sweep Complete',
        body: `Scanned ${res.scanned} accounts, adopted ${res.adopted} positions (${res.adoptedSymbols.join(', ') || 'none'}).`,
      });
      void fetchStatus();
    } catch (err) {
      pushToast({ kind: 'error', title: 'Orphan sweep failed', body: err instanceof Error ? err.message : 'Error' });
    } finally {
      setPySweepLoading(false);
    }
  };

  const loadPyScorecard = async () => {
    setPyScorecardLoading(true);
    try {
      const res = (await apiFetch('/api/sniper/telemetry')) as { scorecard: DexScorecardRow[] };
      setPyScorecardRows(res.scorecard || []);
    } catch {
      // ignore
    } finally {
      setPyScorecardLoading(false);
    }
  };

  const handlePyRunBacktest = async (e: React.FormEvent) => {
    e.preventDefault();
    setPyBacktestLoading(true);
    try {
      const res = (await apiFetch('/api/sniper/backtest', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          lookbackHours: Number(pyBacktestReq.lookbackHours),
          takeProfitPct: Number(pyBacktestReq.takeProfitPct),
          stopLossPct: Number(pyBacktestReq.stopLossPct),
          trailingEnabled: Boolean(pyBacktestReq.trailingEnabled),
          trailingDropPct: Number(pyBacktestReq.trailingDropPct),
          minAgeMinutes: Number(draftSettings.min_age_minutes ?? 0),
          maxAgeMinutes: Number(draftSettings.max_age_minutes ?? 1440),
        }),
      })) as BacktestResult;
      setPyBacktestResult(res);
      pushToast({ kind: 'success', title: 'Backtest Completed', body: `Evaluated ${res.evaluatedTrades} historical trades.` });
    } catch (err) {
      pushToast({ kind: 'error', title: 'Backtest failed', body: err instanceof Error ? err.message : 'Error' });
    } finally {
      setPyBacktestLoading(false);
    }
  };

  const saveQuickSniperSettings = async (patch: Record<string, any>, toastTitle?: string) => {
    setSavingQuickConfig(true);
    try {
      const nextDraft: Record<string, any> = {
        ...draftSettings,
        ...patch,
        smart_money_scan_mode: 'unified',
      };
      const optPatch: Record<string, boolean> = { ...(nextDraft.option_enabled || {}) };
      for (const boolKey of [
        'smart_money_enabled',
        'smart_money_follow_older_coins',
        'alpha_signal_auto_find',
        'alpha_signal_auto_snipe',
        'feed_pulse_enabled',
        'feed_alpha_enabled',
        'feed_sniper_enabled',
      ]) {
        if (typeof patch[boolKey] === 'boolean') {
          optPatch[boolKey] = patch[boolKey];
        }
      }
      nextDraft.option_enabled = optPatch;

      const data = await apiFetch<any>('/api/sniper/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: nextDraft }),
      });
      if (data?.ok) {
        const saved = data.settings ? { ...nextDraft, ...data.settings } : nextDraft;
        setServerSettings(saved);
        setDraftSettings(saved);
        markSettingsDirty(false);
        if (toastTitle) {
          pushToast({ kind: 'success', title: toastTitle });
        }
        void fetchStatus();
      } else {
        pushToast({
          kind: 'error',
          title: 'Could not save feed settings',
          body: data?.message || 'Validation error',
        });
      }
    } catch (err) {
      pushToast({ kind: 'error', title: 'Save failed', body: err instanceof Error ? err.message : 'Error' });
    } finally {
      setSavingQuickConfig(false);
    }
  };

  const handleDiscoverWhales = async () => {
    setDiscoveringWhales(true);
    try {
      const res = await apiFetch<any>('/api/sniper/smart-money/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoAdd: true, scanHoldings: true }),
      });
      if (res?.ok && Array.isArray(res.discovered)) {
        setDiscoveredWhales(res.discovered);
        const added = Number(res.addedCount || 0);
        const total = Number(res.totalTracked || 0);
        const holdingsFound = Number(res.holdingsScan?.foundCoins || 0);
        if (!isSettingsDirtyRef.current && res.settings && Array.isArray(res.settings.smart_wallets)) {
          setDraftSettings((prev) => ({ ...prev, smart_wallets: res.settings.smart_wallets }));
        } else if (added > 0) {
          setDraftSettings((prev) => {
            const cur = Array.isArray(prev.smart_wallets) ? prev.smart_wallets : [];
            const next = Array.from(new Set([...cur, ...res.discovered.map((w: any) => w.address)]));
            return { ...prev, smart_wallets: next };
          });
        }
        pushToast({
          kind: res.discovered.length > 0 || holdingsFound > 0 ? 'success' : 'info',
          title: 'Whale Discovery & Holdings Scan Complete',
          body:
            (res.message || `Found ${res.discovered.length} profitable traders (${added} added · ${total} tracked).`) +
            (holdingsFound > 0 ? ` Scanned ${res.holdingsScan.scannedWallets} portfolios -> ${holdingsFound} live coin(s).` : ''),
        });
        void fetchStatus();
      }
    } catch (err) {
      pushToast({ kind: 'error', title: 'Discovery failed', body: err instanceof Error ? err.message : 'Error' });
    } finally {
      setDiscoveringWhales(false);
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(text);
    setTimeout(() => setCopiedKey(null), 2000);
    pushToast({ kind: 'info', title: 'Copied to clipboard' });
  };

  const handleRefreshWallet = async () => {
    try {
      const res = await apiFetch<any>('/api/sniper/live-wallet?force=true');
      if (res) {
        setLiveWallet({
          unlocked: Boolean(res.unlocked),
          publicKey: res.publicKey || null,
          maskedPublicKey: res.maskedPublicKey || 'Not connected',
          balanceSol: res.balanceSol ?? null,
          balanceUsd: res.balanceUsd ?? null,
          healthyRpcs: res.healthyRpcs ?? 0,
        });
        void fetchStatus();
        void refreshSniperStatus();
      }
    } catch {
      // ignore
    }
  };

  const handleReset = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 4000);
      return;
    }
    setConfirmReset(false);
    try {
      const data = await apiFetch<any>('/api/sniper/reset', { method: 'POST' });
      if (data.ok) {
        markSettingsDirty(false);
        pushToast({ kind: 'info', title: data.message || 'Paper account reset successfully' });
        void fetchStatus();
        void refreshSniperStatus();
      }
    } catch (err) {
      pushToast({ kind: 'error', title: 'Reset failed', body: err instanceof Error ? err.message : 'Error' });
    }
  };

  const handleResetDefaults = async (scope: 'unified' | 'settings' | 'pro_desk' | 'pulse' = 'unified') => {
    setResettingDefaults(true);
    try {
      const data = await apiFetch<any>('/api/sniper/settings/reset', {
        method: 'POST',
        body: JSON.stringify({ scope }),
      });
      if (data.ok && data.settings) {
        setServerSettings(data.settings);
        setDraftSettings(data.settings);
        markSettingsDirty(false);
        pushToast({
          kind: 'success',
          title: 'Perfect Defaults Restored',
          body: 'Unified Sniper + Pulse Stage 2 + Alpha Signals + Smart Money + Shield settings restored and saved.',
        });
        void fetchStatus();
      } else {
        pushToast({ kind: 'error', title: 'Reset failed', body: data.message || 'Unable to restore defaults' });
      }
    } catch (err) {
      pushToast({ kind: 'error', title: 'Reset failed', body: err instanceof Error ? err.message : 'Error' });
    } finally {
      setResettingDefaults(false);
    }
  };

  const isPyOptEnabled = (key: string) => draftSettings.option_enabled?.[key] !== false;
  const togglePyOpt = (key: string, enabled: boolean) => {
    setDraftSettings((prev) => ({
      ...prev,
      option_enabled: {
        ...(prev.option_enabled || {}),
        [key]: enabled,
      },
    }));
    markSettingsDirty(true);
  };

  const handleSaveSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    try {
      const payload: Record<string, any> = {
        smart_money_scan_mode: 'unified',
        syncUnified: true,
      };
      const nextOptionEnabled: Record<string, boolean> = {
        ...(draftSettings.option_enabled && typeof draftSettings.option_enabled === 'object'
          ? draftSettings.option_enabled
          : {}),
      };

      for (const field of UNIFIED_FIELD_KEYS) {
        const raw = draftSettings[field.key];
        if (field.kind === 'bool') {
          payload[field.key] = raw === true || raw === 'true';
        } else if (field.kind === 'int') {
          const parsed = parseInt(String(raw ?? 0), 10);
          payload[field.key] = isNaN(parsed) ? 0 : parsed;
        } else if (field.kind === 'float') {
          const parsed = parseFloat(String(raw ?? 0));
          payload[field.key] = isNaN(parsed) ? 0.0 : parsed;
        } else {
          payload[field.key] = String(raw ?? '');
        }
        const defOn = field.defaultOptOn !== false;
        if (typeof nextOptionEnabled[field.key] !== 'boolean') {
          nextOptionEnabled[field.key] = defOn;
        }
        if (field.kind === 'bool') {
          nextOptionEnabled[field.key] = payload[field.key] === true && nextOptionEnabled[field.key] !== false;
        }
      }

      for (const mod of SNIPER_PROTECTION_MODULES) {
        const raw = draftSettings[mod.key];
        payload[mod.key] = raw === undefined ? mod.defaultValue : raw === true || raw === 'true';
      }

      for (const [key, kind] of ADVANCED_PRO_DESK_KEYS) {
        if (key === 'smart_money_scan_mode') {
          payload[key] = 'unified';
          continue;
        }
        const raw = draftSettings[key];
        if (kind === 'bool') {
          payload[key] = raw === undefined ? true : raw === true || raw === 'true';
        } else if (kind === 'int') {
          const parsed = parseInt(String(raw ?? 0), 10);
          payload[key] = isNaN(parsed) ? 0 : parsed;
        } else if (kind === 'float') {
          const parsed = parseFloat(String(raw ?? 0));
          payload[key] = isNaN(parsed) ? 0.0 : parsed;
        } else if (kind === 'list') {
          payload[key] = Array.isArray(raw) ? raw : [];
        } else {
          payload[key] = String(raw ?? '');
        }
        if (kind === 'bool') {
          if (typeof nextOptionEnabled[key] !== 'boolean') {
            nextOptionEnabled[key] = payload[key] === true;
          }
          nextOptionEnabled[key] = payload[key] === true && nextOptionEnabled[key] !== false;
        }
      }

      // Keep canonical & pulse/stall option flags aligned
      nextOptionEnabled.stall_exit_minutes = nextOptionEnabled.stall_exit_minutes !== false;
      nextOptionEnabled.pulse_stall_exit_minutes = nextOptionEnabled.stall_exit_minutes;
      payload.option_enabled = nextOptionEnabled;
      payload.enabled_platforms = Array.isArray(draftSettings.enabled_platforms)
        ? Array.from(
            new Set(
              draftSettings.enabled_platforms
                .map((v: unknown) => String(v).trim().toLowerCase())
                .filter(Boolean)
            )
          )
        : [];

      const clientCheck = validatePythonSniperSettings({ ...payload, mode }, solPriceUsd);
      if (!clientCheck.valid) {
        pushToast({
          kind: 'error',
          title: 'Invalid unified settings',
          body: clientCheck.error || 'Adjust highlighted setting before saving.',
        });
        return;
      }

      const data = await apiFetch<any>('/api/sniper/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ settings: payload }),
      });
      if (data?.ok) {
        const saved = data.settings ? { ...payload, ...data.settings } : payload;
        setServerSettings(saved);
        setDraftSettings(saved);
        markSettingsDirty(false);
        pushToast({ kind: 'success', title: 'Unified bot settings saved' });
        void fetchStatus();
      } else {
        pushToast({
          kind: 'error',
          title: 'Settings rejected',
          body: data?.message || 'Unable to save settings.',
        });
      }
    } catch (err) {
      pushToast({ kind: 'error', title: 'Save failed', body: err instanceof Error ? err.message : 'Error' });
    }
  };

  const handleSellNow = async (mint: string) => {
    if (confirmSellMint !== mint) {
      setConfirmSellMint(mint);
      setTimeout(() => {
        setConfirmSellMint((cur) => (cur === mint ? null : cur));
      }, 4000);
      return;
    }
    setConfirmSellMint(null);
    try {
      const data = await apiFetch<any>('/api/sniper/sell', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mint }),
      });
      if (data.ok) {
        pushToast({ kind: 'success', title: data.message });
        void fetchStatus();
        void refreshSniperStatus();
      } else {
        pushToast({ kind: 'error', title: data.message });
      }
    } catch (err) {
      pushToast({ kind: 'error', title: 'Sell failed', body: err instanceof Error ? err.message : 'Error' });
    }
  };

  const handleForceDelete = async (mint: string) => {
    if (deletingMint === mint) return;
    if (confirmDeleteMint !== mint) {
      setConfirmDeleteMint(mint);
      setTimeout(() => {
        setConfirmDeleteMint((cur) => (cur === mint ? null : cur));
      }, 4000);
      return;
    }
    setConfirmDeleteMint(null);
    setDeletingMint(mint);
    try {
      const data = await apiFetch<any>('/api/sniper/delete-position', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mint, reason: 'rugpull_writeoff' }),
      });
      if (data.ok) {
        setState((prev) => {
          const nextPositions = { ...(prev.positions || {}) };
          delete nextPositions[mint];
          return { ...prev, positions: nextPositions };
        });
        pushToast({ kind: 'success', title: data.message });
        void fetchStatus();
        void refreshSniperStatus();
      } else {
        pushToast({ kind: 'error', title: data.message || 'Failed to clear position' });
      }
    } catch (err) {
      pushToast({ kind: 'error', title: 'Delete failed', body: err instanceof Error ? err.message : 'Error' });
    } finally {
      setDeletingMint((cur) => (cur === mint ? null : cur));
    }
  };

  const handleExportCsv = async () => {
    try {
      setExportingCsv(true);
      const tokenParam = apiToken ? `&token=${encodeURIComponent(apiToken)}` : '';
      const url = `/api/sniper/export/trades.csv?mode=${mode}${tokenParam}`;
      const res = await fetch(url, {
        headers: apiToken ? { 'x-api-token': apiToken } : {},
      });
      if (!res.ok) {
        throw new Error(`Export failed with HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const downloadUrl = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = downloadUrl;
      const today = new Date().toISOString().slice(0, 10);
      a.download = `sniper_${mode}_pnl_${today}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(downloadUrl);
      pushToast({
        kind: 'success',
        title: 'Trade CSV exported',
        body: `Downloaded sniper_${mode}_pnl_${today}.csv`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Export failed',
        body: err instanceof Error ? err.message : 'Error exporting CSV',
      });
    } finally {
      setExportingCsv(false);
    }
  };

  const handleClearLogs = async () => {
    try {
      setClearingLogs(true);
      const data = await apiFetch<any>('/api/sniper/logs/clear', { method: 'POST' });
      if (data?.ok) {
        setLogs([]);
        pushToast({ kind: 'info', title: 'Scan logs cleared' });
      }
    } catch (err) {
      pushToast({ kind: 'error', title: 'Clear logs failed', body: err instanceof Error ? err.message : 'Error' });
    } finally {
      setClearingLogs(false);
    }
  };

  const botRuntimeSec =
    running && startedAtMs ? Math.max(0, Math.floor((nowMs - startedAtMs) / 1000)) : 0;
  const botRuntimeText = formatBotUptime(botRuntimeSec);

  const positionsList = Object.entries(state.positions || {}).map(([mint, p]) => ({
    mint,
    ...p,
  }));

  const openPnl = positionsList.reduce((acc, p) => {
    if (p.pnl_usd !== undefined && p.pnl_usd !== null) return acc + p.pnl_usd;
    const currentPrice = p.current_price || p.entry_price;
    const chg = currentPrice / p.entry_price - 1;
    return acc + p.cost * chg;
  }, 0);

  const openCost = positionsList.reduce((acc, p) => acc + (p.cost || 0), 0);
  const closedFromTrades = trades.filter((t) => t.tradeStatus === 'CLOSED' || t.tradeStatus === 'PARTIAL');
  const winsFromTrades = closedFromTrades.filter((t) => parseFloat(t.pnlUsd || t.diffUsd || '0') > 0);
  const closedCount = closedFromTrades.length > 0 || trades.length > 0 ? closedFromTrades.length : state.closed || 0;
  const winsCount = closedFromTrades.length > 0 || trades.length > 0 ? winsFromTrades.length : state.wins || 0;
  const winRateText =
    closedCount > 0 ? `${((winsCount / closedCount) * 100).toFixed(0)}% (${winsCount}/${closedCount})` : 'no closed trades';
  const maxSlots = isPyOptionEnabled(serverSettings, 'max_open_positions', true)
    ? Math.max(1, Number(serverSettings.max_open_positions || draftSettings.max_open_positions || 3))
    : 0;
  const slotsFull = (maxSlots > 0 && positionsList.length >= maxSlots) || scanPaused;
  const cooldownRemainingSec = Number(cooldownSec || state.cooldown_remaining_sec || 0);

  const isLiveMode = mode === 'live';
  const isDryRunMode = mode === 'dry_run';
  const effectiveWalletSol = isLiveMode ? liveWallet.balanceSol ?? state.wallet_sol ?? null : null;
  const effectiveCashUsd = isLiveMode
    ? effectiveWalletSol !== null && solPriceUsd
      ? effectiveWalletSol * solPriceUsd
      : state.cash || 0
    : state.cash || 0;
  const cashDisp = fmtUnsignedUsdAndSol(effectiveCashUsd, solPriceUsd, 2);
  const totalValue = effectiveCashUsd + openCost + openPnl;
  const totalValDisp = fmtUnsignedUsdAndSol(totalValue, solPriceUsd, 2);
  const openPnlDisp = fmtSignedUsdAndSol(openPnl, solPriceUsd, 2);
  const derivedRealizedPnl = closedFromTrades.reduce(
    (acc, t) => acc + (parseFloat(t.pnlUsd || t.diffUsd || '0') || 0),
    0
  );
  const effectiveRealizedPnl = closedFromTrades.length > 0 ? derivedRealizedPnl : state.total_pnl || 0;
  const effectiveDayPnl = closedFromTrades.length > 0 ? derivedRealizedPnl : state.day_pnl || 0;
  const dayPnlDisp = fmtSignedUsdAndSol(effectiveDayPnl, solPriceUsd, 2);
  const realizedPnlDisp = fmtSignedUsdAndSol(effectiveRealizedPnl, solPriceUsd, 2);

  const filteredTrades = trades.filter((t) => {
    if (!historySearch.trim()) return true;
    const q = historySearch.toLowerCase();
    return (
      t.symbol.toLowerCase().includes(q) ||
      t.mint.toLowerCase().includes(q) ||
      t.action.toLowerCase().includes(q) ||
      (t.tradeStatus || '').toLowerCase().includes(q) ||
      t.reason.toLowerCase().includes(q) ||
      (t.partialReasons || []).some((r) => r.toLowerCase().includes(q))
    );
  });

  const newestFirstLogs = orderLogsNewestFirst(logs);
  const draftValidation = validatePythonSniperSettings({ ...draftSettings, mode }, solPriceUsd);
  const recoverPrincipalOn =
    isPyOptionEnabled(draftSettings, 'recover_principal_enabled', true) &&
    (draftSettings.recover_principal_enabled === true || draftSettings.recover_principal_enabled === 'true');

  const feedPulseOn = draftSettings.feed_pulse_enabled !== false;
  const feedAlphaOn = draftSettings.feed_alpha_enabled !== false;
  const feedSmartOn = draftSettings.smart_money_enabled !== false;
  const feedSniperOn = draftSettings.feed_sniper_enabled !== false;

  const activeFeedSummary = [
    feedPulseOn ? `Pulse (${draftSettings.pulse_stage === 'stage3' ? 'Stage 3' : draftSettings.pulse_stage === 'both' ? 'Stage 2–3' : 'Stage 2'})` : null,
    feedAlphaOn ? 'Alpha Signals' : null,
    feedSmartOn ? 'Smart Money' : null,
    feedSniperOn ? 'New Launches' : null,
  ].filter(Boolean) as string[];

  let runtimeSummary = 'STOPPED';
  let runtimeTextColor = 'text-slate-500 dark:text-slate-400';
  if (running) {
    if (cooldownRemainingSec > 0) {
      runtimeSummary = `RUNNING · Cooldown ${cooldownRemainingSec}s`;
      runtimeTextColor = 'text-amber-600 dark:text-amber-400';
    } else if (slotsFull) {
      runtimeSummary = `RUNNING · Slots Full (${positionsList.length}/${maxSlots})`;
      runtimeTextColor = 'text-amber-600 dark:text-amber-400';
    } else {
      runtimeSummary =
        priceAgeSec !== null && priceAgeSec <= 15
          ? `RUNNING · Live prices ${priceAgeSec.toFixed(1)}s ago`
          : `RUNNING · Scanning every ${serverSettings.scan_interval_sec || 1}s`;
      runtimeTextColor = 'text-emerald-600 dark:text-emerald-400';
    }
  }

  const sectionHeaderMeta: Record<UnifiedBotSection, { title: string; subtitle: string }> = {
    dashboard: {
      title: 'Unified Trading Desk',
      subtitle:
        'Single execution engine combining Pulse Stage 2–3, Alpha Signals, Smart Money whales, New Launch sniping, and hard Anti-Rug protection.',
    },
    signals: {
      title: 'Unified Signals Hub',
      subtitle:
        'Enable or toggle discovery feeds inside the single unified engine and inspect live Stage 2–3 Pulse, Alpha, and Whale signals.',
    },
    history: {
      title: 'Trade History & Ledger',
      subtitle: `Full ${isLiveMode ? 'Live Wallet' : isDryRunMode ? 'Dry Run (Live Quotes + TX Simulation)' : 'Paper Simulation'} trade ledger with entry/exit USD & SOL pricing and CSV export.`,
    },
    settings: {
      title: 'Unified Bot Settings & Shield',
      subtitle:
        'All sizing, exit triggers, bonding-curve gates, momentum filters, Anti-Rug shields, and execution speed in one non-duplicated configuration.',
    },
    logs: {
      title: 'Live Scan & Execution Logs',
      subtitle: 'Real-time console stream from the unified engine (newest entries first).',
    },
    tools: {
      title: 'Wallets & Execution Tools',
      subtitle: 'ATA rent audit & reclaim, orphan token adoption, DEX slippage scorecard, and What-If strategy backtester.',
    },
  };

  const renderFieldCard = (field: UnifiedSettingMeta) => {
    const val = draftSettings[field.key];
    const defaultOptOn = field.defaultOptOn !== false;
    const rawOptToggle = isPyOptionEnabled(draftSettings, field.key, defaultOptOn);
    const optEnabled =
      field.kind === 'bool'
        ? rawOptToggle && (val === undefined ? true : val === true || val === 'true')
        : rawOptToggle;

    const toggleOption = (checked: boolean) => {
      const nextToggles = {
        ...(draftSettings.option_enabled && typeof draftSettings.option_enabled === 'object'
          ? draftSettings.option_enabled
          : {}),
        [field.key]: checked,
      };
      if (field.kind === 'bool') {
        setDraftSettings({ ...draftSettings, [field.key]: checked, option_enabled: nextToggles });
      } else {
        setDraftSettings({ ...draftSettings, option_enabled: nextToggles });
      }
      markSettingsDirty(true);
    };

    const isUsdField = USD_SETTING_KEYS.has(field.key);
    const numericVal = parseFloat(String(val ?? ''));
    const solEquivalent =
      optEnabled && isUsdField && !isNaN(numericVal) && solPriceUsd
        ? fmtSolAmount(usdToSol(numericVal, solPriceUsd))
        : null;
    const ageHoursHelper =
      optEnabled &&
      (field.key === 'min_age_minutes' ||
        field.key === 'max_age_minutes' ||
        field.key === 'creator_fast_rug_window_min') &&
      !isNaN(numericVal) &&
      numericVal >= 60
        ? `= ${(numericVal / 60).toFixed(1)}h`
        : null;
    const trailHelper =
      field.key === 'trailing_stop_pct'
        ? optEnabled
          ? formatTrailingModeHint(
              isPyOptionEnabled(draftSettings, 'take_profit_pct', true)
                ? parseFloat(String(draftSettings.take_profit_pct ?? 0)) || 0
                : 0,
              !isNaN(numericVal) ? numericVal : 0
            )
          : 'Disabled — trailing stop rule ignored.'
        : null;
    const stopLossHelper =
      field.key === 'stop_loss_pct'
        ? optEnabled && !isNaN(numericVal) && numericVal > 0
          ? `Force-sells if PnL drops to -${numericVal}%.`
          : 'Disabled — exits only on TP / Trailing / Max Hold.'
        : null;
    const purposeNote = optEnabled
      ? trailHelper || stopLossHelper || field.note
      : 'Disabled — unified engine skips this check.';
    const hasTpRecoveryError = field.key === 'take_profit_pct' && recoverPrincipalOn && !draftValidation.valid;

    return (
      <div
        key={field.key}
        className={`space-y-1.5 rounded-xl border p-3 transition-colors ${
          optEnabled
            ? 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30'
            : 'border-slate-200/50 dark:border-slate-800/50 bg-slate-100/40 dark:bg-slate-900/15 opacity-70'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <input
              id={`py-opt-${field.key}`}
              type="checkbox"
              checked={optEnabled}
              onChange={(e) => toggleOption(e.target.checked)}
              aria-label={`Enable ${field.label}`}
              className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-700 text-teal-600 focus:ring-teal-500 cursor-pointer shrink-0"
            />
            <label
              htmlFor={`py-set-${field.key}`}
              className={`text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer truncate ${
                !optEnabled ? 'line-through opacity-60' : ''
              }`}
              title={field.label}
            >
              {field.label}
            </label>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 font-mono text-[11px] tabular-nums">
            {!optEnabled && <span className="text-slate-500 font-semibold">OFF</span>}
            {solEquivalent && <span className="text-teal-600 dark:text-teal-400">≈ {solEquivalent}</span>}
            {ageHoursHelper && <span className="text-amber-600 dark:text-amber-400">{ageHoursHelper}</span>}
          </div>
        </div>

        {field.kind === 'bool' ? (
          <select
            id={`py-set-${field.key}`}
            disabled={!optEnabled}
            value={val === true || val === 'true' ? 'true' : 'false'}
            onChange={(e) => {
              const boolVal = e.target.value === 'true';
              setDraftSettings({
                ...draftSettings,
                [field.key]: boolVal,
                option_enabled: {
                  ...(draftSettings.option_enabled && typeof draftSettings.option_enabled === 'object'
                    ? draftSettings.option_enabled
                    : {}),
                  [field.key]: boolVal,
                },
              });
              markSettingsDirty(true);
            }}
            className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100 disabled:opacity-40"
          >
            <option value="true">Enabled</option>
            <option value="false">Disabled</option>
          </select>
        ) : field.kind === 'tier' ? (
          <select
            id={`py-set-${field.key}`}
            disabled={!optEnabled}
            value={String(val || 'fast')}
            onChange={(e) => {
              setDraftSettings({ ...draftSettings, [field.key]: e.target.value });
              markSettingsDirty(true);
            }}
            className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100 disabled:opacity-40"
          >
            <option value="standard">Standard (auto)</option>
            <option value="fast">Fast (high priority)</option>
            <option value="turbo">Turbo (veryHigh + urgent exits)</option>
          </select>
        ) : field.kind === 'pulse_stage' ? (
          <select
            id={`py-set-${field.key}`}
            disabled={!optEnabled}
            value={String(val || 'stage2')}
            onChange={(e) => {
              setDraftSettings({ ...draftSettings, [field.key]: e.target.value });
              markSettingsDirty(true);
            }}
            className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono text-xs text-slate-900 dark:text-slate-100 disabled:opacity-40"
          >
            <option value="stage2">Stage 2 Only (Pre-Graduation Curve)</option>
            <option value="stage3">Stage 3 Only (Migrated AMM)</option>
            <option value="both">Both (Stage 2 + Stage 3)</option>
          </select>
        ) : (
          <input
            id={`py-set-${field.key}`}
            type={field.kind === 'int' || field.kind === 'float' ? 'number' : 'text'}
            step={field.kind === 'float' ? 'any' : '1'}
            disabled={!optEnabled}
            value={val ?? ''}
            placeholder={field.key === 'custom_rpc_url' ? 'https://mainnet.helius-rpc.com/?api-key=...' : undefined}
            onChange={(e) => {
              setDraftSettings({ ...draftSettings, [field.key]: e.target.value });
              markSettingsDirty(true);
            }}
            className={`w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 disabled:opacity-40 ${
              hasTpRecoveryError
                ? 'border-rose-500 focus:ring-rose-500'
                : 'border-slate-200 dark:border-slate-800 focus:ring-teal-500'
            }`}
          />
        )}

        <p
          className={`text-[11px] leading-snug ${
            !optEnabled
              ? 'text-slate-400 italic'
              : trailHelper || stopLossHelper
                ? 'font-mono text-teal-600 dark:text-teal-400'
                : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {purposeNote}
        </p>

        {hasTpRecoveryError && draftValidation.error && (
          <p className="text-[11px] font-medium text-rose-500">{draftValidation.error}</p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Unified Context Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
              {sectionHeaderMeta[section].title}
            </h1>
            <span className="font-mono text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
              · {isLiveMode ? 'LIVE' : isDryRunMode ? 'DRY RUN' : 'PAPER'} ·{' '}
              <span className={runtimeTextColor}>
                {running && (
                  <span
                    className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse mr-1.5 align-middle"
                    aria-hidden="true"
                  />
                )}
                {runtimeSummary}
              </span>
              {running ? ` · Runtime ${botRuntimeText}` : ''}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {sectionHeaderMeta[section].subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
          <span>
            Feeds:{' '}
            <strong className="text-slate-800 dark:text-slate-200">
              {activeFeedSummary.length > 0 ? activeFeedSummary.join(' · ') : 'None enabled'}
            </strong>
          </span>
        </div>
      </div>

      {/* Live Wallet Warning / Signer Strip */}
      {isLiveMode && (
        <div
          className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 text-xs ${
            !liveWallet.unlocked
              ? 'border-rose-500/40 bg-rose-500/5 text-rose-700 dark:text-rose-300'
              : (effectiveWalletSol ?? 0) <= 0.001
                ? 'border-amber-500/40 bg-amber-500/5 text-amber-800 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] text-slate-800 dark:text-slate-200'
          }`}
        >
          <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
            <span className="inline-flex items-center gap-2 font-sans font-semibold">
              {liveWallet.unlocked ? (
                <Wallet className="w-4 h-4 text-emerald-500" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-rose-500" />
              )}
              <span>Live Wallet: {liveWallet.maskedPublicKey}</span>
            </span>
            <span>·</span>
            <span>{liveWallet.unlocked ? 'Signer Unlocked' : 'Signer Locked'}</span>
            <span>·</span>
            <span>RPCs healthy: {liveWallet.healthyRpcs}</span>
            {liveWallet.unlocked && effectiveWalletSol !== null && effectiveWalletSol <= 0.001 && (
              <span className="font-sans font-semibold text-amber-600 dark:text-amber-400">
                · Low SOL ({effectiveWalletSol.toFixed(4)} SOL) — fund wallet before live swaps.
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefreshWallet()}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 font-semibold flex items-center gap-1.5 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh Balance</span>
            </button>
            {!liveWallet.unlocked && (
              <button
                type="button"
                onClick={() => setAppViewTab('wallets')}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold transition-colors"
              >
                Unlock Wallet
              </button>
            )}
          </div>
        </div>
      )}

      {/* Dry Run Mode Banner */}
      {isDryRunMode && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0" />
            <span>
              <strong>Dry Run Mode Active:</strong> Executes the complete live pre-buy safety shield, live Jupiter swap quote, unsigned transaction build, and RPC simulation without signing or spending real SOL.
            </span>
          </div>
          <span className="font-mono text-[11px] font-semibold">Isolated dry_run_state.json</span>
        </div>
      )}

      {/* ==================== SECTION: DASHBOARD ==================== */}
      {section === 'dashboard' && (
        <div className="space-y-6">
          {/* 6 KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-4">
              <span className="text-xs text-slate-500 font-medium block">
                {isLiveMode ? 'Wallet balance' : isDryRunMode ? 'Cash (Dry Run)' : 'Cash (Paper)'}
              </span>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {cashDisp.usdText}
                </span>
                <span className="font-mono text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                  {effectiveWalletSol !== null ? fmtSolAmount(effectiveWalletSol) : cashDisp.solText}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-4">
              <span className="text-xs text-slate-500 font-medium block">Est. total value</span>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                  {totalValDisp.usdText}
                </span>
                <span className="font-mono text-xs font-semibold tabular-nums text-slate-500 dark:text-slate-400">
                  {totalValDisp.solText}
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-4">
              <span className="text-xs text-slate-500 font-medium block">Open PnL (est.)</span>
              <div
                className={`mt-1 flex flex-wrap items-baseline gap-x-2 font-mono tabular-nums ${
                  openPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                <span className="text-lg font-bold">{openPnlDisp.usdText}</span>
                <span className="text-xs font-semibold opacity-85">{openPnlDisp.solText}</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-4">
              <span className="text-xs text-slate-500 font-medium block">Today&apos;s PnL</span>
              <div
                className={`mt-1 flex flex-wrap items-baseline gap-x-2 font-mono tabular-nums ${
                  effectiveDayPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                <span className="text-lg font-bold">{dayPnlDisp.usdText}</span>
                <span className="text-xs font-semibold opacity-85">{dayPnlDisp.solText}</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-4">
              <span className="text-xs text-slate-500 font-medium block">Realized PnL</span>
              <div
                className={`mt-1 flex flex-wrap items-baseline gap-x-2 font-mono tabular-nums ${
                  effectiveRealizedPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                <span className="text-lg font-bold">{realizedPnlDisp.usdText}</span>
                <span className="text-xs font-semibold opacity-85">{realizedPnlDisp.solText}</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-4">
              <span className="text-xs text-slate-500 font-medium block">Win rate</span>
              <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-2 block truncate">
                {winRateText}
              </span>
            </div>
          </div>

          {/* Unified Engine Summary Strip */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-slate-600 dark:text-slate-300">
              <span>
                Size: <strong>${Number(draftSettings.trade_size_usd ?? 2).toFixed(2)}</strong>
              </span>
              <span>·</span>
              <span>
                TP / SL / Trail:{' '}
                <strong>
                  +{Number(draftSettings.take_profit_pct ?? 30)}% / -{Number(draftSettings.stop_loss_pct ?? 18)}% /{' '}
                  {Number(draftSettings.trailing_stop_pct ?? 8)}%
                </strong>
              </span>
              <span>·</span>
              <span>
                RugCheck &le; <strong>{Number(draftSettings.rugcheck_max_score ?? 45)}</strong>
              </span>
              <span>·</span>
              <span>
                Pulse buffered: <strong>{pulseSignals.length}</strong> · Alpha: <strong>{alphaSignals.length}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAppViewTab('signals')}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
              >
                Open Signals Hub
              </button>
              <button
                type="button"
                onClick={() => setAppViewTab('settings')}
                className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold transition-colors"
              >
                Tune Settings
              </button>
            </div>
          </div>

          {/* Live Active Positions Table */}
          {(() => {
            const isSmartPosition = (p: (typeof positionsList)[number]) =>
              Boolean(p.smart_money_entry || (Array.isArray(p.smart_wallets_hit) && p.smart_wallets_hit.length > 0));
            const smartMoneyPositionsCount = positionsList.filter(isSmartPosition).length;
            const visiblePositions = openPositionsSmartOnly ? positionsList.filter(isSmartPosition) : positionsList;

            return (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Live Active Positions ({positionsList.length})
                    </span>
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      · 1s quote refresh
                      {priceAgeSec !== null && positionsList.length > 0
                        ? ` · updated ${priceAgeSec.toFixed(1)}s ago`
                        : ''}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {cooldownRemainingSec > 0 && running && (
                      <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-amber-600 dark:text-amber-400">
                        <PauseCircle className="w-3.5 h-3.5" />
                        <span>Rescan delay: {cooldownRemainingSec}s</span>
                      </span>
                    )}
                    {slotsFull && running && cooldownRemainingSec <= 0 && (
                      <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-amber-600 dark:text-amber-400">
                        <PauseCircle className="w-3.5 h-3.5" />
                        <span>Scan paused until slot frees</span>
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setOpenPositionsSmartOnly((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors ${
                        openPositionsSmartOnly
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/40'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>Whale Buys Only ({smartMoneyPositionsCount})</span>
                    </button>
                    <span className="text-xs font-mono tabular-nums font-semibold text-slate-500 dark:text-slate-400">
                      {positionsList.length}/{maxSlots} slots
                    </span>
                  </div>
                </div>

                {positionsList.length === 0 ? (
                  <div className="py-16 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
                    <p className="font-semibold text-slate-700 dark:text-slate-300">
                      No open positions currently.
                    </p>
                    <p>
                      When the unified engine validates a Pulse Stage 2–3, Alpha, Whale, or Launch token through the Anti-Rug Shield, it tracks here with 1s USD &amp; SOL pricing.
                    </p>
                  </div>
                ) : visiblePositions.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
                    <p className="font-semibold text-slate-700 dark:text-slate-300">
                      No open positions entered from Smart Money whales right now.
                    </p>
                    <button
                      type="button"
                      onClick={() => setOpenPositionsSmartOnly(false)}
                      className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold"
                    >
                      Show all open positions ({positionsList.length})
                    </button>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 font-mono text-[11px]">
                          <th className="py-2 px-2 font-semibold">Coin</th>
                          <th className="py-2 px-2 font-semibold text-right">PnL %</th>
                          <th className="py-2 px-2 font-semibold text-right">PnL ($ / SOL)</th>
                          <th className="py-2 px-2 font-semibold text-right">Entry ($ / SOL)</th>
                          <th className="py-2 px-2 font-semibold text-right">Price now ($ / SOL)</th>
                          <th className="py-2 px-2 font-semibold text-right">Peak / Low</th>
                          <th className="py-2 px-2 font-semibold text-right">Held</th>
                          <th className="py-2 px-2 font-semibold">Coin key</th>
                          <th className="py-2 px-2 font-semibold">Dev wallet</th>
                          <th className="py-2 px-2 font-semibold">Entry Signal</th>
                          <th className="py-2 px-2 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono">
                        {visiblePositions.map((p) => {
                          const heldMins = (Date.now() / 1000 - p.opened) / 60;
                          const currentPrice =
                            p.current_price !== undefined && p.current_price > 0 ? p.current_price : p.entry_price;
                          const inProfit = currentPrice >= p.entry_price;
                          const pnlPct = p.pnl_pct !== undefined ? p.pnl_pct : (currentPrice / p.entry_price - 1) * 100;
                          const pnlUsd = p.pnl_usd !== undefined ? p.pnl_usd : p.cost * (pnlPct / 100);
                          const pnlDisp = fmtSignedUsdAndSol(pnlUsd, solPriceUsd, 2);
                          const peakPct =
                            p.peak_pct !== undefined
                              ? p.peak_pct
                              : p.peak_price
                                ? (p.peak_price / p.entry_price - 1) * 100
                                : 0;
                          const lowPct =
                            p.low_pct !== undefined
                              ? p.low_pct
                              : p.low_price
                                ? (p.low_price / p.entry_price - 1) * 100
                                : 0;
                          const dexLabel = `${p.dex || 'dex'} · ${p.source || 'src'}`;
                          const isConfirmingSell = confirmSellMint === p.mint;

                          return (
                            <tr key={p.mint} className="hover:bg-slate-50 dark:hover:bg-slate-900/40 transition-colors">
                              <td className="py-2.5 px-2">
                                <div className="font-bold text-slate-900 dark:text-slate-100 font-sans text-xs">
                                  {p.symbol}
                                </div>
                                <span className="text-[10px] font-mono text-slate-500 uppercase block leading-tight">
                                  {dexLabel}
                                </span>
                                {p.last_sell_error && (
                                  <span
                                    className="mt-1 block text-rose-500 text-[10px] font-mono max-w-[200px] truncate"
                                    title={p.last_sell_error}
                                  >
                                    Sell retry: {p.last_sell_error}
                                  </span>
                                )}
                              </td>

                              <td
                                className={`py-2.5 px-2 text-right font-bold text-xs tabular-nums whitespace-nowrap ${
                                  pnlPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                <span className="inline-flex items-center gap-0.5 justify-end">
                                  {pnlPct >= 0 ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                                  <span>{pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(2)}%</span>
                                </span>
                              </td>

                              <td
                                className={`py-2.5 px-2 text-right font-bold text-xs tabular-nums ${
                                  pnlUsd >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                <div className="flex flex-wrap items-baseline gap-x-1 justify-end">
                                  <span>{pnlDisp.usdText}</span>
                                  <span className="text-[10px] font-medium opacity-80 whitespace-nowrap">
                                    ({pnlDisp.solText})
                                  </span>
                                </div>
                              </td>

                              <td className="py-2.5 px-2 text-right text-slate-600 dark:text-slate-300 tabular-nums">
                                <div className="flex flex-wrap items-baseline gap-x-1 justify-end">
                                  <span>${fmtUsdPrice(p.entry_price)}</span>
                                  <span className="text-[10px] text-slate-400 whitespace-nowrap">
                                    · {fmtSolPrice(p.entry_price, solPriceUsd)}
                                  </span>
                                </div>
                              </td>

                              <td
                                className={`py-2.5 px-2 text-right font-bold tabular-nums text-xs ${
                                  inProfit
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                <div className="flex flex-wrap items-baseline gap-x-1 justify-end">
                                  <span>${fmtUsdPrice(currentPrice)}</span>
                                  <span className="text-[10px] font-semibold opacity-85 whitespace-nowrap">
                                    · {fmtSolPrice(currentPrice, solPriceUsd)}
                                  </span>
                                </div>
                              </td>

                              <td className="py-2.5 px-2 text-right tabular-nums whitespace-nowrap text-[11px]">
                                <div>
                                  <span className="text-emerald-600 dark:text-emerald-400">+{peakPct.toFixed(1)}%</span>
                                  <span className="text-slate-400 mx-1">/</span>
                                  <span className="text-rose-600 dark:text-rose-400">{lowPct.toFixed(1)}%</span>
                                </div>
                                {p.trailing_active && (
                                  <span className="block text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                                    {typeof p.trailing_floor_pct === 'number'
                                      ? `Trail >= +${p.trailing_floor_pct.toFixed(1)}%`
                                      : 'Trail Active'}
                                  </span>
                                )}
                              </td>

                              <td className="py-2.5 px-2 text-right text-slate-500 tabular-nums whitespace-nowrap">
                                {fmtHeld(heldMins)}
                              </td>

                              <td className="py-2.5 px-2 max-w-[95px]">
                                <div className="flex items-center gap-1">
                                  <span className="truncate text-slate-500 dark:text-slate-400 text-[11px]" title={p.mint}>
                                    {p.mint}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleCopy(p.mint)}
                                    className="text-slate-400 hover:text-slate-100 p-0.5 rounded shrink-0"
                                    title="Copy address"
                                  >
                                    {copiedKey === p.mint ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                                  </button>
                                </div>
                              </td>

                              <td className="py-2.5 px-2 whitespace-nowrap">
                                {p.creator ? (
                                  (() => {
                                    const launches = Math.max(
                                      1,
                                      Number(
                                        p.creator_launches ??
                                          (typeof p.creator_prior_launches === 'number' ? p.creator_prior_launches + 1 : 1)
                                      )
                                    );
                                    const rugs = Math.max(0, Number(p.creator_rugged ?? 0));
                                    return (
                                      <div className="space-y-0.5 text-[11px]">
                                        <div className="flex items-center gap-1">
                                          <a
                                            href={`https://solscan.io/account/${p.creator}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="text-slate-600 dark:text-slate-300 hover:text-teal-500"
                                          >
                                            {p.creator.slice(0, 4)}...{p.creator.slice(-4)}
                                          </a>
                                          <button
                                            type="button"
                                            onClick={() => handleCopy(p.creator!)}
                                            className="text-slate-400 hover:text-slate-200 p-0.5"
                                            title={`Copy dev wallet (${p.creator})`}
                                          >
                                            {copiedKey === p.creator ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                                          </button>
                                        </div>
                                        <span
                                          className={`block text-[10px] font-semibold tabular-nums ${
                                            rugs > 0
                                              ? 'text-rose-500'
                                              : launches > 3
                                                ? 'text-amber-500'
                                                : 'text-emerald-600 dark:text-emerald-400'
                                          }`}
                                        >
                                          {launches} launched · {rugs} {rugs === 1 ? 'rug' : 'rugs'}
                                        </span>
                                      </div>
                                    );
                                  })()
                                ) : (
                                  <span className="text-[11px] text-slate-400">Unknown</span>
                                )}
                              </td>

                              <td className="py-2.5 px-2 whitespace-nowrap text-[11px]">
                                {(() => {
                                  const hitWallets = Array.isArray(p.smart_wallets_hit)
                                    ? p.smart_wallets_hit.filter(Boolean)
                                    : [];
                                  if (p.smart_money_entry || hitWallets.length > 0) {
                                    return (
                                      <div>
                                        <span className="font-sans font-semibold text-emerald-600 dark:text-emerald-400">
                                          Whale Copy{hitWallets.length > 1 ? ` (${hitWallets.length})` : ''}
                                        </span>
                                        {hitWallets[0] && (
                                          <span className="block text-[10px] text-slate-500">
                                            {hitWallets[0].slice(0, 4)}...{hitWallets[0].slice(-4)}
                                          </span>
                                        )}
                                      </div>
                                    );
                                  }
                                  if (p.pulse_entry) {
                                    return (
                                      <div>
                                        <span className="font-sans font-semibold text-cyan-600 dark:text-cyan-400">
                                          {p.pulse_stage === 'stage2' ? 'Pulse Stage 2' : 'Pulse Stage 3'}
                                        </span>
                                        {p.pulse_source && (
                                          <span className="block text-[10px] text-slate-500 truncate max-w-[140px]">
                                            {p.pulse_source}
                                          </span>
                                        )}
                                      </div>
                                    );
                                  }
                                  if (p.alpha_signal_entry) {
                                    return (
                                      <div>
                                        <span className="font-sans font-semibold text-amber-600 dark:text-amber-400">
                                          Alpha Signal
                                        </span>
                                        {p.alpha_source && (
                                          <span className="block text-[10px] text-slate-500 truncate max-w-[140px]">
                                            {p.alpha_source}
                                          </span>
                                        )}
                                      </div>
                                    );
                                  }
                                  return (
                                    <span className="font-sans font-medium text-slate-500 dark:text-slate-400">
                                      Auto Sniper
                                    </span>
                                  );
                                })()}
                              </td>

                              <td className="py-2.5 px-2 text-right whitespace-nowrap space-x-1.5">
                                <a
                                  href={p.url || `https://dexscreener.com/solana/${p.mint}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:text-teal-500 text-[11px] font-sans font-semibold"
                                >
                                  Chart <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                                <button
                                  type="button"
                                  onClick={() => void handleSellNow(p.mint)}
                                  className={`px-2.5 py-1 rounded text-[11px] font-sans font-bold transition-colors ${
                                    isConfirmingSell
                                      ? 'bg-rose-600 text-white'
                                      : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20'
                                  }`}
                                >
                                  {isConfirmingSell ? 'Confirm Sell?' : 'Sell Now'}
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingMint === p.mint}
                                  onClick={() => void handleForceDelete(p.mint)}
                                  className={`px-2 py-1 rounded text-[11px] font-sans font-semibold transition-colors ${
                                    confirmDeleteMint === p.mint
                                      ? 'bg-amber-600 text-white'
                                      : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20'
                                  }`}
                                  title="Clear dead/rugged token from open slots without swapping"
                                >
                                  {confirmDeleteMint === p.mint ? 'Confirm Clear?' : 'Force Delete'}
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {positionsList.length > 0 && (
                  <div className="pt-2 flex items-center justify-between text-xs text-slate-500">
                    <button
                      type="button"
                      onClick={() => handleCopy(positionsList.map((p) => p.mint).join('\n'))}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold transition-colors"
                    >
                      Copy all coin keys
                    </button>
                    <span className="font-mono tabular-nums">
                      {positionsList.length} of {maxSlots} slots in use
                    </span>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* ==================== SECTION: SIGNALS HUB ==================== */}
      {section === 'signals' && (
        <div className="space-y-6">
          {/* Master Strategy Feeds Strip */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Unified Discovery Feeds (All Routes Into One Anti-Rug &amp; Execution Engine)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Toggle individual signal feeds on or off. All passing signals share your unified Trade Size, TP/SL/Trail, and Rug Shield rules.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-500 font-medium">Pulse Stage:</span>
                {(
                  [
                    { id: 'stage2', label: 'Stage 2 Only' },
                    { id: 'stage3', label: 'Stage 3 Only' },
                    { id: 'both', label: 'Stage 2 + 3' },
                  ] as const
                ).map((opt) => {
                  const active = String(draftSettings.pulse_stage || 'stage2') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={savingQuickConfig}
                      onClick={async () => {
                        await saveQuickSniperSettings(
                          { pulse_stage: opt.id },
                          `Pulse stage set to ${opt.label}`
                        );
                        void fetchPulseSignals(true);
                      }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        active
                          ? 'bg-teal-600 text-white border-teal-600'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {[
                {
                  key: 'feed_pulse_enabled',
                  checked: feedPulseOn,
                  title: 'Pulse Stage 2–3',
                  desc: 'Pre-graduation curves & migrated AMM pools.',
                  onToggle: (v: boolean) =>
                    saveQuickSniperSettings(
                      { feed_pulse_enabled: v, pulse_auto_find: v, pulse_auto_buy: v },
                      v ? 'Pulse Stage 2–3 feed enabled' : 'Pulse Stage 2–3 feed paused'
                    ),
                },
                {
                  key: 'feed_alpha_enabled',
                  checked: feedAlphaOn,
                  title: 'Alpha Signals',
                  desc: 'High-velocity curve inflows & DexScreener boosts.',
                  onToggle: (v: boolean) =>
                    saveQuickSniperSettings(
                      { feed_alpha_enabled: v, alpha_signal_auto_find: v, alpha_signal_auto_snipe: v },
                      v ? 'Alpha Signals feed enabled' : 'Alpha Signals feed paused'
                    ),
                },
                {
                  key: 'smart_money_enabled',
                  checked: feedSmartOn,
                  title: 'Smart Money Whales',
                  desc: 'Tracks profitable Solana KOL wallets & auto-exits.',
                  onToggle: (v: boolean) =>
                    saveQuickSniperSettings(
                      { smart_money_enabled: v },
                      v ? 'Smart Money whale copy enabled' : 'Smart Money whale copy paused'
                    ),
                },
                {
                  key: 'feed_sniper_enabled',
                  checked: feedSniperOn,
                  title: 'New Launch Sniper',
                  desc: 'Fresh launches across enabled Solana DEX launchpads.',
                  onToggle: (v: boolean) =>
                    saveQuickSniperSettings(
                      { feed_sniper_enabled: v },
                      v ? 'New Launch Sniper feed enabled' : 'New Launch Sniper feed paused'
                    ),
                },
              ].map((feed) => (
                <label
                  key={feed.key}
                  className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition-colors ${
                    feed.checked
                      ? 'border-teal-500/40 bg-teal-500/[0.04]'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 opacity-75'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={feed.checked}
                    disabled={savingQuickConfig}
                    onChange={(e) => void feed.onToggle(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-teal-600 focus:ring-teal-500 w-4 h-4 shrink-0"
                  />
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                      {feed.title}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5">
                      {feed.desc}
                    </span>
                  </div>
                </label>
              ))}
            </div>

            {/* Quick Manual Buy Bar */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-end gap-3">
              <div className="flex-1 min-w-[260px] space-y-1">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Quick Manual Buy by Solana Mint Address
                </label>
                <input
                  type="text"
                  value={pulseManualMint}
                  onChange={(e) => setPulseManualMint(e.target.value)}
                  placeholder="Paste Solana token mint address..."
                  className="w-full px-3 py-2 rounded-lg font-mono text-xs bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-500"
                />
              </div>
              <button
                type="button"
                disabled={pulseManualBuying || !pulseManualMint.trim()}
                onClick={() => void handleManualPulseBuy()}
                className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold disabled:opacity-50"
              >
                {pulseManualBuying
                  ? 'Queuing Buy...'
                  : `Buy Coin Now ($${Number(draftSettings.trade_size_usd ?? 2).toFixed(2)})`}
              </button>
            </div>
          </div>

          {/* Segmented Feed Stream Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Signal Stream View"
              className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            >
              {[
                { id: 'pulse' as const, label: `Pulse Stage 2–3 (${pulseSignals.length})`, icon: Radio },
                { id: 'alpha' as const, label: `Alpha Signals (${alphaSignals.length})`, icon: Zap },
                {
                  id: 'smart_money' as const,
                  label: `Smart Money Whales (${Array.isArray(draftSettings.smart_wallets) ? draftSettings.smart_wallets.length : 0})`,
                  icon: Users,
                },
              ].map((t) => {
                const Icon = t.icon;
                const active = signalFeedTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSignalFeedTab(t.id)}
                    className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 transition-colors ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sub-view 1: Pulse Stage 2-3 */}
          {signalFeedTab === 'pulse' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="text-xs font-mono tabular-nums text-slate-500">
                  <span>
                    Showing {pulseSignals.length} candidate(s)
                    {pulseLastScanAt ? ` · Last scan ${new Date(pulseLastScanAt).toLocaleTimeString()}` : ''}
                  </span>
                  <span className="mx-2">·</span>
                  <span>
                    Curve {Number(draftSettings.pulse_stage2_min_curve_pct ?? 25)}–
                    {Number(draftSettings.pulse_stage2_max_curve_pct ?? 65)}% · Stage 3 Liq &ge; $
                    {Number(draftSettings.pulse_stage3_min_liquidity_usd ?? 20000).toLocaleString()} · RugCheck &le;{' '}
                    {Number(draftSettings.rugcheck_max_score ?? 45)}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={pulseLoading}
                  onClick={() => void fetchPulseSignals(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${pulseLoading ? 'animate-spin' : ''}`} />
                  <span>{pulseLoading ? 'Scanning...' : 'Scan Stage 2–3 Now'}</span>
                </button>
              </div>

              {pulseSignals.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  Click &ldquo;Scan Stage 2–3 Now&rdquo; or start the unified bot to stream qualifying Stage 2 bonding curves &amp; Stage 3 migrated pools.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs font-mono">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-500 text-[11px]">
                        <th className="py-2.5 px-3 font-semibold">Time</th>
                        <th className="py-2.5 px-3 font-semibold">Token / Mint</th>
                        <th className="py-2.5 px-3 font-semibold">Stage &amp; Source</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Curve / Liquidity</th>
                        <th className="py-2.5 px-3 font-semibold text-right">5m Flow &amp; Chg</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Risk</th>
                        <th className="py-2.5 px-3 font-semibold text-center">Status</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {pulseSignals.map((sig) => (
                        <tr key={sig.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40 transition-colors">
                          <td className="py-2.5 px-3 text-slate-400 tabular-nums">{sig.timestamp}</td>
                          <td className="py-2.5 px-3">
                            <span className="font-bold text-slate-900 dark:text-slate-100 block">${sig.symbol}</span>
                            <div className="flex items-center gap-1 text-[10px] text-teal-600 dark:text-teal-400">
                              <a
                                href={`https://solscan.io/token/${sig.mint}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="hover:underline"
                              >
                                {sig.mint.slice(0, 6)}...{sig.mint.slice(-4)}
                              </a>
                              <button type="button" onClick={() => handleCopy(sig.mint)} className="text-slate-400 hover:text-slate-200">
                                {copiedKey === sig.mint ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Copy className="w-2.5 h-2.5" />}
                              </button>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-sans">
                            <span
                              className={`font-semibold text-[11px] block ${
                                sig.stage === 'stage2' ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {sig.stage === 'stage2' ? `Stage 2 · ${sig.curvePct.toFixed(1)}% Curve` : 'Stage 3 · Migrated'}
                            </span>
                            <span className="text-[11px] text-slate-500">{sig.source}</span>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            <span className="font-bold text-emerald-600 dark:text-emerald-400 block">
                              ${sig.liquidityUsd.toLocaleString(undefined, { maximumFractionDigits: 0 })}
                            </span>
                            <span className="text-[10px] text-slate-400">
                              {sig.realSol.toFixed(1)} SOL · {sig.curvePct.toFixed(1)}%
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            <span className="block">
                              {sig.buys5m}B / {sig.sells5m}S
                            </span>
                            <span className={`text-[10px] ${sig.priceChange5m >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                              {sig.priceChange5m >= 0 ? '+' : ''}
                              {sig.priceChange5m.toFixed(1)}%
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold tabular-nums">
                            <span className={sig.riskScore <= 25 ? 'text-emerald-500' : sig.riskScore <= 50 ? 'text-amber-500' : 'text-rose-500'}>
                              {sig.riskScore}/100
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span
                              className={`text-[10px] font-bold uppercase ${
                                sig.status === 'AUTO_BUY'
                                  ? 'text-emerald-500'
                                  : sig.status === 'READY'
                                    ? 'text-cyan-500'
                                    : sig.status === 'SKIPPED'
                                      ? 'text-rose-500'
                                      : 'text-amber-500'
                              }`}
                            >
                              {sig.status}
                            </span>
                            {sig.skipReason && (
                              <span className="block text-[10px] font-sans text-slate-500 mt-0.5">{sig.skipReason}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="flex items-center justify-end gap-1.5 font-sans">
                              <a
                                href={`https://dexscreener.com/solana/${sig.mint}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold"
                              >
                                Dex
                              </a>
                              <button
                                type="button"
                                onClick={() => void handleManualPulseBuy(sig.mint)}
                                className="px-2.5 py-1 rounded bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-bold"
                              >
                                Buy
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Sub-view 2: Alpha Signals */}
          {signalFeedTab === 'alpha' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="text-xs font-mono tabular-nums text-slate-500">
                  Showing {alphaSignals.length} Alpha signal(s)
                  {alphaLastScanAt ? ` · Last scan ${new Date(alphaLastScanAt).toLocaleTimeString()}` : ''}
                </div>
                <button
                  type="button"
                  disabled={alphaLoading}
                  onClick={() => void fetchAlphaSignals(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${alphaLoading ? 'animate-spin' : ''}`} />
                  <span>{alphaLoading ? 'Scanning...' : 'Scan Alpha Signals Now'}</span>
                </button>
              </div>

              {alphaSignals.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  Click &ldquo;Scan Alpha Signals Now&rdquo; or run the unified bot to collect PumpPortal curve inflows &amp; DexScreener Boost momentum signals.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs font-mono">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-500 text-[11px]">
                        <th className="py-2.5 px-3 font-semibold">Time</th>
                        <th className="py-2.5 px-3 font-semibold">Token / Mint</th>
                        <th className="py-2.5 px-3 font-semibold">Source</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Real SOL / Liq</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Dev / 5m Flow</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Risk</th>
                        <th className="py-2.5 px-3 font-semibold text-center">Status</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {alphaSignals.map((sig) => (
                        <tr key={sig.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40 transition-colors">
                          <td className="py-2.5 px-3 text-slate-400 tabular-nums">{sig.timestamp}</td>
                          <td className="py-2.5 px-3">
                            <span className="font-bold text-slate-900 dark:text-slate-100 block">${sig.symbol}</span>
                            <div className="flex items-center gap-1 text-[10px] text-teal-600 dark:text-teal-400">
                              <a href={`https://solscan.io/token/${sig.mint}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
                                {sig.mint.slice(0, 6)}...{sig.mint.slice(-4)}
                              </a>
                              <button type="button" onClick={() => handleCopy(sig.mint)} className="text-slate-400 hover:text-slate-200">
                                {copiedKey === sig.mint ? <Check className="w-2.5 h-2.5 text-emerald-400" /> : <Copy className="w-2.5 h-2.5" />}
                              </button>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300 font-sans text-[11px]">{sig.source}</td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            <span className="font-bold text-emerald-600 dark:text-emerald-400 block">{sig.realSol.toFixed(2)} SOL</span>
                            {typeof sig.liquidityUsd === 'number' && sig.liquidityUsd > 0 && (
                              <span className="text-[10px] text-slate-400">${sig.liquidityUsd.toLocaleString(undefined, { maximumFractionDigits: 0 })}</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            <span className="block">{sig.devBuySol > 0 ? `${sig.devBuySol.toFixed(2)} SOL` : '0 SOL'}</span>
                            {(sig.buys5m || sig.sells5m) ? (
                              <span className="text-[10px] text-slate-400">{sig.buys5m ?? 0}B / {sig.sells5m ?? 0}S</span>
                            ) : null}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold tabular-nums">
                            <span className={sig.riskScore <= 25 ? 'text-emerald-500' : sig.riskScore <= 45 ? 'text-amber-500' : 'text-rose-500'}>
                              {sig.riskScore}/100
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span
                              className={`text-[10px] font-bold uppercase ${
                                sig.status === 'AUTO_SNIPED'
                                  ? 'text-emerald-500'
                                  : sig.status === 'READY'
                                    ? 'text-teal-500'
                                    : sig.status === 'SKIPPED'
                                      ? 'text-rose-500'
                                      : 'text-amber-500'
                              }`}
                            >
                              {sig.status}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="flex items-center justify-end gap-1.5 font-sans">
                              <a
                                href={`https://dexscreener.com/solana/${sig.mint}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold"
                              >
                                Dex
                              </a>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const tipVal = Number(draftSettings.jito_tip_sol ?? 0.0005);
                                    const res = await apiFetch<any>('/api/sniper/alpha-signals/snipe', {
                                      method: 'POST',
                                      headers: { 'Content-Type': 'application/json' },
                                      body: JSON.stringify({ mint: sig.mint, jitoTipSol: tipVal }),
                                    });
                                    pushToast({
                                      kind: res?.ok ? 'success' : 'error',
                                      title: res?.message || `Snipe order queued for $${sig.symbol}`,
                                    });
                                    void fetchAlphaSignals(false);
                                  } catch (err) {
                                    pushToast({
                                      kind: 'error',
                                      title: 'Snipe queue failed',
                                      body: err instanceof Error ? err.message : 'Error',
                                    });
                                  }
                                }}
                                className="px-2.5 py-1 rounded bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-bold"
                              >
                                Snipe
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Sub-view 3: Smart Money Whales */}
          {signalFeedTab === 'smart_money' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    disabled={discoveringWhales}
                    onClick={() => void handleDiscoverWhales()}
                    className="px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Search className={`w-3.5 h-3.5 ${discoveringWhales ? 'animate-spin' : ''}`} />
                    <span>{discoveringWhales ? 'Scanning Whales...' : 'Scan & Discover Active Whales'}</span>
                  </button>
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftSettings.smart_money_auto_discover !== false)}
                      onChange={(e) => {
                        setDraftSettings({ ...draftSettings, smart_money_auto_discover: e.target.checked });
                        markSettingsDirty(true);
                      }}
                      className="rounded border-slate-300 text-teal-600"
                    />
                    <span>Auto-Discover</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(draftSettings.smart_money_follow_older_coins !== false)}
                      onChange={(e) => {
                        setDraftSettings({ ...draftSettings, smart_money_follow_older_coins: e.target.checked });
                        markSettingsDirty(true);
                      }}
                      className="rounded border-slate-300 text-teal-600"
                    />
                    <span>Follow 1h–72h+ Whale Coins</span>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isSettingsDirty && (
                    <button
                      type="button"
                      disabled={savingQuickConfig}
                      onClick={() =>
                        void saveQuickSniperSettings(
                          {
                            smart_money_auto_discover: draftSettings.smart_money_auto_discover !== false,
                            smart_money_follow_older_coins: draftSettings.smart_money_follow_older_coins !== false,
                            smart_wallets: Array.isArray(draftSettings.smart_wallets) ? draftSettings.smart_wallets : [],
                          },
                          'Smart Money watchlist saved'
                        )
                      }
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>Save Watchlist</span>
                    </button>
                  )}
                  {Array.isArray(draftSettings.smart_wallets) && draftSettings.smart_wallets.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftSettings({ ...draftSettings, smart_wallets: [] });
                        markSettingsDirty(true);
                        pushToast({ kind: 'info', title: 'Watchlist cleared (click Save Watchlist to persist)' });
                      }}
                      className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-rose-500 text-xs font-semibold"
                    >
                      Clear All
                    </button>
                  )}
                </div>
              </div>

              {discoveredWhales.length > 0 && (
                <div className="p-4 rounded-xl border border-teal-500/30 bg-teal-500/[0.03] space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-teal-600 dark:text-teal-400 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Discovered Active Whales ({discoveredWhales.length})</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const current = Array.isArray(draftSettings.smart_wallets) ? draftSettings.smart_wallets : [];
                        const merged = Array.from(new Set([...current, ...discoveredWhales.map((w) => w.address)]));
                        setDraftSettings({ ...draftSettings, smart_wallets: merged });
                        markSettingsDirty(true);
                        setDiscoveredWhales([]);
                      }}
                      className="text-xs font-bold text-teal-600 dark:text-teal-400 hover:underline"
                    >
                      + Add All to Watchlist
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {discoveredWhales.map((w) => (
                      <div key={w.address} className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] space-y-1.5 text-xs">
                        <div className="flex items-center justify-between font-mono">
                          <span className="font-bold">{w.label}</span>
                          <span className="text-emerald-500 font-bold">{w.winRate}</span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono">
                          <span>Recent: ${w.recentToken}</span>
                          <span>+{w.totalProfitSol} SOL</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Add Wallet Bar */}
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="text"
                  placeholder="Enter Solana Wallet Address to follow..."
                  value={newSmartWalletInput}
                  onChange={(e) => setNewSmartWalletInput(e.target.value)}
                  className="flex-1 min-w-[260px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => {
                    const addr = newSmartWalletInput.trim();
                    if (!addr) return;
                    const current = Array.isArray(draftSettings.smart_wallets) ? draftSettings.smart_wallets : [];
                    if (current.includes(addr)) return;
                    setDraftSettings({ ...draftSettings, smart_wallets: [...current, addr] });
                    markSettingsDirty(true);
                    setNewSmartWalletInput('');
                    pushToast({ kind: 'success', title: 'Wallet added (click Save Watchlist)' });
                  }}
                  className="px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold"
                >
                  Add Wallet
                </button>
                {Array.isArray(draftSettings.smart_wallets) && draftSettings.smart_wallets.length > 0 && (
                  <input
                    type="text"
                    placeholder="Filter tracked wallets..."
                    value={smartWalletSearch}
                    onChange={(e) => setSmartWalletSearch(e.target.value)}
                    className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono w-56"
                  />
                )}
              </div>

              {!Array.isArray(draftSettings.smart_wallets) || draftSettings.smart_wallets.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  No tracked whale wallets yet. Click &ldquo;Scan &amp; Discover Active Whales&rdquo; or paste a wallet address above.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-xl max-h-[420px] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs font-mono">
                    <thead className="sticky top-0 z-10">
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-500 text-[11px]">
                        <th className="py-2 px-3">#</th>
                        <th className="py-2 px-3">Profile &amp; Source</th>
                        <th className="py-2 px-3">Recent / Held Coin</th>
                        <th className="py-2 px-3">Wallet Address</th>
                        <th className="py-2 px-3">Win Rate</th>
                        <th className="py-2 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {(draftSettings.smart_wallets as string[])
                        .map((addr, idx) => ({ addr, idx, profile: smartWalletProfiles[addr] }))
                        .filter(({ addr, profile }) => {
                          const q = smartWalletSearch.trim().toLowerCase();
                          if (!q) return true;
                          return (
                            addr.toLowerCase().includes(q) ||
                            String(profile?.label || '').toLowerCase().includes(q) ||
                            String(profile?.recentToken || '').toLowerCase().includes(q)
                          );
                        })
                        .map(({ addr, idx, profile }) => (
                          <tr key={addr} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                            <td className="py-2 px-3 text-slate-400 tabular-nums">{idx + 1}</td>
                            <td className="py-2 px-3">
                              <span className="font-bold text-slate-900 dark:text-slate-100 block">
                                {profile?.label || `Trader #${idx + 1}`}
                              </span>
                              <span className="text-[10px] text-slate-500 font-sans">
                                {profile?.source || profile?.category || 'Tracked Wallet'}
                              </span>
                            </td>
                            <td className="py-2 px-3">
                              {profile?.recentToken ? (
                                <span className="font-semibold text-teal-600 dark:text-teal-400">
                                  ${profile.recentToken}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-300">
                              {addr.slice(0, 8)}...{addr.slice(-6)}
                            </td>
                            <td className="py-2 px-3 text-emerald-500 font-bold tabular-nums">
                              {profile?.winRate || 'Observed'}
                            </td>
                            <td className="py-2 px-3 text-right space-x-1.5 whitespace-nowrap font-sans">
                              <a
                                href={`https://solscan.io/account/${addr}#defiactivities`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[11px] font-semibold"
                              >
                                Solscan ↗
                              </a>
                              <button
                                type="button"
                                onClick={() => {
                                  const current = Array.isArray(draftSettings.smart_wallets)
                                    ? draftSettings.smart_wallets
                                    : [];
                                  setDraftSettings({
                                    ...draftSettings,
                                    smart_wallets: current.filter((w: string) => w !== addr),
                                  });
                                  markSettingsDirty(true);
                                }}
                                className="px-2 py-1 rounded bg-rose-500/10 text-rose-500 text-[11px] font-semibold"
                              >
                                Remove
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
          {/* Candidate Verdict Queue & Post-Rejection Outcomes */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* Formal Candidate Verdict Queue */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Candidate Verdict Queue ({queueCounts.total})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    PASS ({queueCounts.pass}) · WATCH hold ({queueCounts.watch}) · REJECT ({queueCounts.reject})
                  </p>
                </div>
                <div className="flex items-center gap-1 text-[11px] font-mono">
                  {(['ALL', 'PASS', 'WATCH', 'REJECT'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setQueueFilter(st)}
                      className={`px-2.5 py-1 rounded-lg border font-semibold transition-colors ${
                        queueFilter === st
                          ? 'bg-teal-600 text-white border-teal-600'
                          : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              {candidateQueue.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  No candidate screening verdicts recorded yet. Start the bot to inspect PASS / WATCH / REJECT queues.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[320px] overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs font-mono">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 text-[10px]">
                      <tr className="border-b border-slate-200 dark:border-slate-800">
                        <th className="py-2 px-2.5">Coin</th>
                        <th className="py-2 px-2.5">Verdict</th>
                        <th className="py-2 px-2.5 text-right">Cluster Risk</th>
                        <th className="py-2 px-2.5">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {candidateQueue
                        .filter((c) => queueFilter === 'ALL' || c.state === queueFilter)
                        .slice(0, 40)
                        .map((c) => (
                          <tr key={`${c.mint}-${c.updatedAtMs}`} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                            <td className="py-2 px-2.5">
                              <span className="font-bold text-slate-900 dark:text-slate-100 block">${c.symbol}</span>
                              <span className="text-[10px] text-slate-400">
                                {c.mint.slice(0, 5)}..{c.mint.slice(-4)} · {c.dex || 'sol'}
                              </span>
                            </td>
                            <td className="py-2 px-2.5">
                              <span
                                className={`text-[10px] font-bold uppercase ${
                                  c.state === 'PASS'
                                    ? 'text-emerald-500'
                                    : c.state === 'WATCH'
                                      ? 'text-amber-500'
                                      : 'text-rose-500'
                                }`}
                              >
                                {c.state}
                              </span>
                              {c.state === 'WATCH' && (
                                <span className="block text-[10px] text-slate-400">
                                  retry {c.retryCount}/{c.maxRetries ?? 3}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2.5 text-right tabular-nums">
                              <span
                                className={`font-bold ${
                                  (c.clusterScore ?? 0) >= 70
                                    ? 'text-rose-500'
                                    : (c.clusterScore ?? 0) >= 30
                                      ? 'text-amber-500'
                                      : 'text-emerald-500'
                                }`}
                              >
                                {c.clusterScore ?? 0}/100
                              </span>
                              <span className="block text-[10px] text-slate-400 uppercase">{c.clusterConfidence || 'low'}</span>
                            </td>
                            <td className="py-2 px-2.5 font-sans text-[11px] text-slate-600 dark:text-slate-300 max-w-[260px] truncate" title={c.primaryReason}>
                              {c.primaryReason || '—'}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Post-Rejection Outcome Validation */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Post-Rejection Outcome Tracker ({outcomeStats.total})
                  </h3>
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                    Prevented Rug/Dump Rate:{' '}
                    <strong className="text-emerald-500">{outcomeStats.catchRatePct}%</strong> · Rugged{' '}
                    <strong className="text-rose-500">{outcomeStats.ruggedCount}</strong> · Dumped{' '}
                    <strong className="text-amber-500">{outcomeStats.dumpedCount}</strong> · Missed Pumps{' '}
                    <strong className="text-cyan-500">{outcomeStats.pumpedCount}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void fetchCandidateIntelligence()}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold"
                >
                  Refresh
                </button>
              </div>

              {rejectionOutcomes.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  Rejected tokens are re-checked after 3+ minutes to prove whether the Anti-Rug Shield blocked real rugs or missed runners.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[320px] overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-xl">
                  <table className="w-full text-left border-collapse text-xs font-mono">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-slate-500 text-[10px]">
                      <tr className="border-b border-slate-200 dark:border-slate-800">
                        <th className="py-2 px-2.5">Coin</th>
                        <th className="py-2 px-2.5">Blocked For</th>
                        <th className="py-2 px-2.5 text-right">Post-Reject Chg</th>
                        <th className="py-2 px-2.5 text-right">Outcome</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {rejectionOutcomes.slice(0, 40).map((o) => (
                        <tr key={`${o.mint}-${o.rejectedAtMs}`} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                          <td className="py-2 px-2.5">
                            <span className="font-bold text-slate-900 dark:text-slate-100 block">${o.symbol}</span>
                            <span className="text-[10px] text-slate-400">{o.mint.slice(0, 5)}..{o.mint.slice(-4)}</span>
                          </td>
                          <td className="py-2 px-2.5 font-sans text-[11px] text-slate-600 dark:text-slate-300 max-w-[200px] truncate" title={o.primaryReason}>
                            {o.primaryReason || o.reasonCode}
                          </td>
                          <td className="py-2 px-2.5 text-right tabular-nums">
                            {typeof o.changePct === 'number' ? (
                              <span className={o.changePct >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                                {o.changePct >= 0 ? '+' : ''}
                                {o.changePct.toFixed(1)}%
                              </span>
                            ) : (
                              <span className="text-slate-400">Pending</span>
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-right font-bold text-[10px]">
                            <span
                              className={
                                o.outcome === 'RUGGED'
                                  ? 'text-rose-500'
                                  : o.outcome === 'DUMPED'
                                    ? 'text-amber-500'
                                    : o.outcome === 'PUMPED'
                                      ? 'text-cyan-500'
                                      : o.outcome === 'FLAT'
                                        ? 'text-slate-500'
                                        : 'text-slate-400'
                              }
                            >
                              {o.outcome}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== SECTION: TRADE HISTORY ==================== */}
      {section === 'history' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-3 text-xs">
              <h2 className="font-bold text-slate-900 dark:text-slate-100 uppercase tracking-wider">
                {isLiveMode
                  ? `Live Trade Ledger (${trades.length})`
                  : isDryRunMode
                    ? `Dry Run Trade Ledger (${trades.length})`
                    : `Paper Trade Ledger (${trades.length})`}
              </h2>
              <span className="text-slate-500 font-mono tabular-nums">
                Win Rate: <strong className="text-slate-900 dark:text-slate-100">{winRateText}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Filter coin or reason..."
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono w-48"
              />
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                disabled={exportingCsv}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5 text-emerald-500" />
                <span>{exportingCsv ? 'Exporting...' : 'Export CSV'}</span>
              </button>
            </div>
          </div>

          {filteredTrades.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
              No trades match the filter or have been recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 font-mono text-[11px]">
                    <th className="py-2 px-2 font-semibold">Time</th>
                    <th className="py-2 px-2 font-semibold">Status</th>
                    <th className="py-2 px-2 font-semibold">Outcome</th>
                    <th className="py-2 px-2 font-semibold">Coin</th>
                    <th className="py-2 px-2 font-semibold text-right">Buy Price ($ / SOL)</th>
                    <th className="py-2 px-2 font-semibold text-right">Sell Price ($ / SOL)</th>
                    <th className="py-2 px-2 font-semibold text-right">Buy / Exit ($ &amp; Diff)</th>
                    <th className="py-2 px-2 font-semibold text-right">PnL ($ / SOL)</th>
                    <th className="py-2 px-2 font-semibold text-right">PnL %</th>
                    <th className="py-2 px-2 font-semibold">Reason</th>
                    <th className="py-2 px-2 font-semibold text-center">Links</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono">
                  {filteredTrades.map((t, idx) => {
                    const trStatus =
                      t.tradeStatus || (t.action === 'BUY' ? 'OPEN' : t.action === 'PARTIAL' ? 'PARTIAL' : 'CLOSED');
                    const isOpenOnly = trStatus === 'OPEN';
                    const isPartial = trStatus === 'PARTIAL';
                    const numPnlUsd = parseFloat(t.pnlUsd);
                    const numPnlPct = parseFloat(t.pnlPct);
                    const buyTotalNum = parseFloat(t.buyAmountUsd ?? t.amount ?? '0');
                    const exitTotalNum = parseFloat(t.exitAmountUsd ?? (isOpenOnly ? '' : t.amount) ?? '');
                    const hasExitTotal = !isOpenOnly && Number.isFinite(exitTotalNum);
                    const diffNum = Number.isFinite(parseFloat(t.diffUsd || ''))
                      ? parseFloat(t.diffUsd!)
                      : hasExitTotal && Number.isFinite(buyTotalNum)
                        ? exitTotalNum - buyTotalNum
                        : NaN;

                    const tradeSolPx = t.solPriceUsd ? parseFloat(t.solPriceUsd) : null;
                    const effectiveSolPx =
                      tradeSolPx && Number.isFinite(tradeSolPx) && tradeSolPx > 0 ? tradeSolPx : solPriceUsd;

                    const hasPnl = !isOpenOnly && !isNaN(numPnlUsd);
                    const isProfit = hasPnl && numPnlUsd > 0;
                    const isLoss = hasPnl && numPnlUsd < 0;

                    const buyDisp = fmtUnsignedUsdAndSol(Number.isFinite(buyTotalNum) ? buyTotalNum : 0, effectiveSolPx, 2);
                    const exitDisp = hasExitTotal ? fmtUnsignedUsdAndSol(exitTotalNum, effectiveSolPx, 2) : null;
                    const diffDisp = !isNaN(diffNum) ? fmtSignedUsdAndSol(diffNum, effectiveSolPx, 2) : null;
                    const pnlDisp = fmtSignedUsdAndSol(isNaN(numPnlUsd) ? 0 : numPnlUsd, effectiveSolPx, 4);
                    const chartUrl = (t.dexscreener || (t.mint ? `https://dexscreener.com/solana/${t.mint}` : '')).trim();
                    const hasEntryTimeDiff = Boolean(t.entryTime && t.exitTime && t.entryTime !== t.exitTime);

                    return (
                      <tr key={`${t.mint || idx}-${t.entryTime || t.time}-${idx}`} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                        <td className="py-2 px-2 text-slate-500 whitespace-nowrap text-[11px] tabular-nums">
                          <div>{fmtDate(t.time)}</div>
                          {hasEntryTimeDiff && <div className="text-[10px] text-slate-400">In: {fmtDate(t.entryTime!)}</div>}
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap text-[11px] font-bold">
                          <span className={isOpenOnly ? 'text-sky-500' : isPartial ? 'text-amber-500' : 'text-slate-500'}>
                            {isOpenOnly ? 'OPEN' : isPartial ? 'PARTIAL' : 'CLOSED'}
                          </span>
                        </td>
                        <td className="py-2 px-2 whitespace-nowrap text-[11px] font-bold">
                          {isOpenOnly ? (
                            <span className="text-sky-500">HOLDING</span>
                          ) : isPartial ? (
                            <span className="text-teal-500">SCALED</span>
                          ) : isProfit ? (
                            <span className="text-emerald-500">PROFIT</span>
                          ) : isLoss ? (
                            <span className="text-rose-500">LOSS</span>
                          ) : (
                            <span className="text-slate-400">EVEN</span>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          <div className="font-bold text-slate-900 dark:text-slate-100 font-sans text-xs">{t.symbol}</div>
                          {t.mint && <span className="text-[10px] text-slate-500 block truncate max-w-[70px]">{t.mint}</span>}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {t.entryPrice ? (
                            <>
                              <span>${fmtUsdPrice(t.entryPrice)}</span>
                              <span className="block text-[10px] text-slate-400">{fmtSolPrice(t.entryPrice, effectiveSolPx)}</span>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td
                          className={`py-2 px-2 text-right tabular-nums font-semibold ${
                            isOpenOnly ? 'text-slate-500 font-normal' : isProfit ? 'text-emerald-500' : isLoss ? 'text-rose-500' : ''
                          }`}
                        >
                          {!isOpenOnly && t.exitPrice ? (
                            <>
                              <span>${fmtUsdPrice(t.exitPrice)}</span>
                              <span className="block text-[10px] opacity-80">{fmtSolPrice(t.exitPrice, effectiveSolPx)}</span>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums whitespace-nowrap">
                          {isOpenOnly ? (
                            <span>Buy {buyDisp.usdText}</span>
                          ) : (
                            <>
                              <div>
                                <span className="text-slate-400">{buyDisp.usdText}</span>
                                <span className="mx-1">→</span>
                                <span className="font-semibold">{exitDisp ? exitDisp.usdText : '—'}</span>
                              </div>
                              {diffDisp && (
                                <div className={`text-[10px] font-bold ${diffNum > 0 ? 'text-emerald-500' : diffNum < 0 ? 'text-rose-500' : 'text-slate-400'}`}>
                                  {diffDisp.usdText} ({diffDisp.solText})
                                </div>
                              )}
                            </>
                          )}
                        </td>
                        <td
                          className={`py-2 px-2 text-right font-bold tabular-nums ${
                            isOpenOnly ? 'text-slate-400' : isProfit ? 'text-emerald-500' : isLoss ? 'text-rose-500' : 'text-slate-400'
                          }`}
                        >
                          {isOpenOnly ? '—' : `${pnlDisp.usdText} (${pnlDisp.solText})`}
                        </td>
                        <td
                          className={`py-2 px-2 text-right font-bold tabular-nums whitespace-nowrap ${
                            isOpenOnly ? 'text-slate-400' : isProfit ? 'text-emerald-500' : isLoss ? 'text-rose-500' : 'text-slate-400'
                          }`}
                        >
                          {isOpenOnly ? '—' : !isNaN(numPnlPct) ? `${numPnlPct >= 0 ? '+' : ''}${numPnlPct.toFixed(2)}%` : '—'}
                        </td>
                        <td className="py-2 px-2 text-[11px] text-slate-600 dark:text-slate-300">{t.reason || '—'}</td>
                        <td className="py-2 px-2 text-center whitespace-nowrap space-x-1 font-sans">
                          {t.txBuy && (
                            <a href={`https://solscan.io/tx/${t.txBuy}`} target="_blank" rel="noopener noreferrer" className="text-slate-500 hover:text-teal-500 text-[11px] font-semibold">
                              Buy TX
                            </a>
                          )}
                          {t.txSell && (
                            <a href={`https://solscan.io/tx/${t.txSell}`} target="_blank" rel="noopener noreferrer" className="text-slate-500 hover:text-teal-500 text-[11px] font-semibold">
                              Sell TX
                            </a>
                          )}
                          {chartUrl && (
                            <a href={chartUrl} target="_blank" rel="noopener noreferrer" className="text-teal-600 dark:text-teal-400 hover:underline text-[11px] font-semibold">
                              Chart ↗
                            </a>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== SECTION: UNIFIED SETTINGS & SHIELD ==================== */}
      {section === 'settings' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div>
              <div className="flex items-center gap-3">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  Unified Bot Configuration (settings.json)
                </h2>
                {isSettingsDirty && (
                  <span className="font-mono text-xs font-semibold text-amber-600 dark:text-amber-400">
                    · Unsaved changes
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Single source of truth for Sniper, Pulse Stage 2–3, Alpha Signals, Smart Money whales, and Anti-Rug Shield.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleResetDefaults('unified')}
                disabled={resettingDefaults}
                className="px-3.5 py-2 rounded-xl text-xs font-bold border border-teal-500/40 bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
                title="Restores harmonized optimal defaults ($2 size, TP +30% / SL -18% / Trail 8%, 45m hold, Stage 2 25–65% curve, RugCheck <= 45, Anti-Rug Shield ON)"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${resettingDefaults ? 'animate-spin' : ''}`} />
                <span>{resettingDefaults ? 'Restoring…' : 'Restore Perfect Defaults'}</span>
              </button>

              {isSettingsDirty && (
                <button
                  type="button"
                  onClick={() => {
                    setDraftSettings({ ...serverSettings });
                    markSettingsDirty(false);
                    pushToast({ kind: 'info', title: 'Edits discarded' });
                  }}
                  className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
                >
                  Discard Changes
                </button>
              )}

              {!isLiveMode && (
                <button
                  type="button"
                  onClick={() => void handleReset()}
                  className={`px-3.5 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 transition-colors ${
                    confirmReset ? 'bg-rose-600 hover:bg-rose-500' : 'bg-amber-600 hover:bg-amber-500'
                  }`}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{confirmReset ? 'Confirm Reset Account?' : `Reset ${isDryRunMode ? 'Dry Run' : 'Paper'} Account`}</span>
                </button>
              )}
            </div>
          </div>

          {(Number(draftSettings.min_liquidity_usd ?? 0) < 1500 ||
            Number(draftSettings.ultra_early_grace_sec ?? 0) > 0 ||
            draftSettings.use_rugcheck === false ||
            draftSettings.early_rug_shield_enabled === false ||
            Number(draftSettings.max_top10_holder_pct ?? 100) > 45 ||
            Number(draftSettings.rugcheck_max_score ?? 100) > 60) && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-bold">Weak Anti-Rug Settings Detected</p>
                <p className="text-[11px] opacity-90">
                  Low liquidity (&lt;$1,500), disabled RugCheck/Early-Launch Shield, or high Top-10% (&gt;45%) increases rugpull exposure. Click <strong>Restore Perfect Defaults</strong> above to restore safe thresholds.
                </p>
              </div>
            </div>
          )}

          <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-8">
            {/* 1. Core Sizing & Exits */}
            <section className="space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                <Coins className="w-4 h-4 text-teal-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  1. Core Sizing &amp; Exits
                </h3>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {CORE_SIZING_AND_EXIT_FIELDS.map(renderFieldCard)}
              </div>
            </section>

            {/* 2. Pulse Curve, Stage & Momentum Filters */}
            <section className="space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <Radio className="w-4 h-4 text-cyan-500" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    2. Pulse Curve, Stage &amp; Momentum Filters
                  </h3>
                </div>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(draftSettings.pulse_stage3_require_pullback)}
                    onChange={(e) => {
                      setDraftSettings({ ...draftSettings, pulse_stage3_require_pullback: e.target.checked });
                      markSettingsDirty(true);
                    }}
                    className="rounded border-slate-300 text-teal-600"
                  />
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    Wait Stage 3 Pullback Dip ({Number(draftSettings.pulse_stage3_pullback_pct ?? 10)}%)
                  </span>
                </label>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {PULSE_AND_MOMENTUM_FIELDS.map(renderFieldCard)}
              </div>
            </section>

            {/* 3. Anti-Rug & Capital Shield */}
            <section className="space-y-5">
              <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  3. Anti-Rug &amp; Capital Shield
                </h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {ANTI_RUG_CORE_FIELDS.map(renderFieldCard)}
              </div>

              {/* Speed & Protection Modules */}
              {(() => {
                const isModEnabled = (mod: SniperProtectionModuleOption) => {
                  const raw = draftSettings[mod.key];
                  return raw === undefined ? mod.defaultValue : raw === true || raw === 'true';
                };
                const toggleModule = (key: string, nextVal: boolean) => {
                  setDraftSettings({ ...draftSettings, [key]: nextVal });
                  markSettingsDirty(true);
                };
                return (
                  <div data-testid="sniper-protection-modules" className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {SNIPER_PROTECTION_MODULES.map((mod) => {
                      const checked = isModEnabled(mod);
                      return (
                        <label
                          key={mod.key}
                          htmlFor={`py-prot-${mod.key}`}
                          className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                            checked
                              ? 'border-teal-500/40 bg-teal-500/[0.03]'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/20 opacity-75'
                          }`}
                        >
                          <input
                            id={`py-prot-${mod.key}`}
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => toggleModule(mod.key, e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-teal-600 focus:ring-teal-500 shrink-0"
                          />
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                                {mod.label}
                              </span>
                              <span
                                className={`font-mono text-[10px] font-bold ${
                                  checked ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                                }`}
                              >
                                {checked ? 'ON' : 'OFF'}
                              </span>
                            </div>
                            <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                              {mod.description}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                );
              })()}

              {/* Advanced Smart Execution, Sybil & Regime Guards */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                {/* Anti-Sybil */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Anti-Sybil Cluster</span>
                    <input
                      type="checkbox"
                      checked={isPyOptEnabled('anti_sybil_enabled')}
                      onChange={(e) => togglePyOpt('anti_sybil_enabled', e.target.checked)}
                      className="rounded border-slate-300 text-teal-600"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Fresh Wallet (m)</label>
                      <input
                        type="number"
                        value={draftSettings.fresh_wallet_minutes ?? 30}
                        disabled={!isPyOptEnabled('anti_sybil_enabled')}
                        onChange={(e) => {
                          setDraftSettings({ ...draftSettings, fresh_wallet_minutes: Number(e.target.value) });
                          markSettingsDirty(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Max Shared Funders</label>
                      <input
                        type="number"
                        value={draftSettings.max_shared_funder_count ?? 3}
                        disabled={!isPyOptEnabled('anti_sybil_enabled')}
                        onChange={(e) => {
                          setDraftSettings({ ...draftSettings, max_shared_funder_count: Number(e.target.value) });
                          markSettingsDirty(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      />
                    </div>
                  </div>
                </div>

                {/* Reused Socials & Wash Filter */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Reused Socials &amp; Wash Filter</span>
                    <input
                      type="checkbox"
                      checked={isPyOptEnabled('wash_trade_filter_enabled')}
                      onChange={(e) => togglePyOpt('wash_trade_filter_enabled', e.target.checked)}
                      className="rounded border-slate-300 text-teal-600"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Min Makers Ratio</label>
                      <input
                        type="number"
                        step="0.05"
                        value={draftSettings.min_unique_makers_ratio ?? 0.25}
                        disabled={!isPyOptEnabled('wash_trade_filter_enabled')}
                        onChange={(e) => {
                          setDraftSettings({ ...draftSettings, min_unique_makers_ratio: Number(e.target.value) });
                          markSettingsDirty(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Max Social Reuse</label>
                      <input
                        type="number"
                        value={draftSettings.max_social_reuse_count ?? 2}
                        onChange={(e) => {
                          setDraftSettings({ ...draftSettings, max_social_reuse_count: Number(e.target.value) });
                          markSettingsDirty(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      />
                    </div>
                  </div>
                </div>

                {/* SOL Regime & Top-Wick Guard */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">SOL Red Regime &amp; Top-Wick</span>
                    <input
                      type="checkbox"
                      checked={isPyOptEnabled('sol_regime_filter_enabled')}
                      onChange={(e) => togglePyOpt('sol_regime_filter_enabled', e.target.checked)}
                      className="rounded border-slate-300 text-teal-600"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">SOL 15m Drop %</label>
                      <input
                        type="number"
                        step="0.1"
                        value={draftSettings.sol_regime_max_drop_pct ?? 2.0}
                        disabled={!isPyOptEnabled('sol_regime_filter_enabled')}
                        onChange={(e) => {
                          setDraftSettings({ ...draftSettings, sol_regime_max_drop_pct: Number(e.target.value) });
                          markSettingsDirty(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Max 15s Spike %</label>
                      <input
                        type="number"
                        value={draftSettings.max_short_spike_pct ?? 60}
                        onChange={(e) => {
                          setDraftSettings({ ...draftSettings, max_short_spike_pct: Number(e.target.value) });
                          markSettingsDirty(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      />
                    </div>
                  </div>
                </div>

                {/* Conviction Sizing & Narrative Cap */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Conviction Sizing</span>
                    <input
                      type="checkbox"
                      checked={isPyOptEnabled('conviction_sizing_enabled')}
                      onChange={(e) => togglePyOpt('conviction_sizing_enabled', e.target.checked)}
                      className="rounded border-slate-300 text-teal-600"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Min Mult</label>
                      <input
                        type="number"
                        step="0.1"
                        value={draftSettings.conviction_min_mult ?? 0.5}
                        disabled={!isPyOptEnabled('conviction_sizing_enabled')}
                        onChange={(e) => {
                          setDraftSettings({ ...draftSettings, conviction_min_mult: Number(e.target.value) });
                          markSettingsDirty(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Max Mult</label>
                      <input
                        type="number"
                        step="0.1"
                        value={draftSettings.conviction_max_mult ?? 1.5}
                        disabled={!isPyOptEnabled('conviction_sizing_enabled')}
                        onChange={(e) => {
                          setDraftSettings({ ...draftSettings, conviction_max_mult: Number(e.target.value) });
                          markSettingsDirty(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      />
                    </div>
                  </div>
                </div>

                {/* Streak Throttle & Narrative Cap */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">Streak Throttle &amp; Meta Cap</span>
                    <input
                      type="checkbox"
                      checked={isPyOptEnabled('streak_throttle_enabled')}
                      onChange={(e) => togglePyOpt('streak_throttle_enabled', e.target.checked)}
                      className="rounded border-slate-300 text-teal-600"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Loss Streak Limit</label>
                      <input
                        type="number"
                        value={draftSettings.streak_loss_limit ?? 3}
                        disabled={!isPyOptEnabled('streak_throttle_enabled')}
                        onChange={(e) => {
                          setDraftSettings({ ...draftSettings, streak_loss_limit: Number(e.target.value) });
                          markSettingsDirty(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-slate-500 mb-1">Max Same Meta</label>
                      <input
                        type="number"
                        value={draftSettings.max_same_narrative_positions ?? 1}
                        onChange={(e) => {
                          setDraftSettings({ ...draftSettings, max_same_narrative_positions: Number(e.target.value) });
                          markSettingsDirty(true);
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg font-mono bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      />
                    </div>
                  </div>
                </div>

                {/* WS Exit, Jito Dontfront, Auto-Rent & Orphan */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                  <span className="font-semibold text-slate-900 dark:text-slate-100 block">
                    Live Execution Shields
                  </span>
                  {[
                    { key: 'ws_exit_stream_enabled', label: 'WS Exit Stream (<200ms)' },
                    { key: 'jito_dontfront_enabled', label: 'Jito Sandwich Guard (dontfront)' },
                    { key: 'orphan_sweep_enabled', label: 'Orphan Position Auto-Adopt' },
                    { key: 'smart_money_auto_exit_on_sell', label: 'Auto-Exit When Whale Dumps' },
                  ].map((item) => (
                    <label key={item.key} className="flex items-center gap-2 text-[11px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isPyOptEnabled(item.key)}
                        onChange={(e) => togglePyOpt(item.key, e.target.checked)}
                        className="rounded border-slate-300 text-teal-600"
                      />
                      <span className="text-slate-700 dark:text-slate-300">{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </section>

            {/* 4. Target Launchpads & Execution */}
            <section className="space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                <Globe className="w-4 h-4 text-indigo-500" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  4. Target Launchpads &amp; Live Execution
                </h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {EXECUTION_FIELDS.map(renderFieldCard)}
              </div>

              {(() => {
                const selectedWebsites: string[] = Array.isArray(draftSettings.enabled_platforms)
                  ? draftSettings.enabled_platforms.map((x: unknown) => String(x).trim().toLowerCase()).filter(Boolean)
                  : [];
                const toggleWebsite = (siteId: string) => {
                  const next = selectedWebsites.includes(siteId)
                    ? selectedWebsites.filter((id) => id !== siteId)
                    : [...selectedWebsites, siteId];
                  setDraftSettings({ ...draftSettings, enabled_platforms: next });
                  markSettingsDirty(true);
                };
                const setWebsites = (next: string[]) => {
                  setDraftSettings({ ...draftSettings, enabled_platforms: next });
                  markSettingsDirty(true);
                };

                return (
                  <div
                    data-testid="sniper-website-filter"
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/30 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs">
                        <span className="font-bold text-slate-800 dark:text-slate-100">
                          Target Launchpads:{' '}
                        </span>
                        <span className="font-mono text-teal-600 dark:text-teal-400">
                          {selectedWebsites.length === 0 ? 'All Websites Active' : `${selectedWebsites.length} Selected`}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setWebsites([])}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                            selectedWebsites.length === 0
                              ? 'bg-teal-600 text-white border-teal-600'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          All Websites
                        </button>
                        <button
                          type="button"
                          onClick={() => setWebsites(['pumpfun'])}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                            selectedWebsites.length === 1 && selectedWebsites[0] === 'pumpfun'
                              ? 'bg-teal-600 text-white border-teal-600'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          Pump.fun Only
                        </button>
                        <button
                          type="button"
                          onClick={() => setWebsites(['axiom'])}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                            selectedWebsites.length === 1 && selectedWebsites[0] === 'axiom'
                              ? 'bg-teal-600 text-white border-teal-600'
                              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          Axiom Only
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                      {SNIPER_WEBSITE_OPTIONS.map((site) => {
                        const checked = selectedWebsites.includes(site.id);
                        return (
                          <label
                            key={site.id}
                            htmlFor={`py-site-${site.id}`}
                            className={`flex items-start gap-2 p-2.5 rounded-lg border cursor-pointer text-xs ${
                              checked
                                ? 'border-teal-500/50 bg-teal-500/10'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F]'
                            }`}
                          >
                            <input
                              id={`py-site-${site.id}`}
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleWebsite(site.id)}
                              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-teal-600 shrink-0"
                            />
                            <div className="min-w-0">
                              <span className="font-semibold text-slate-800 dark:text-slate-100 block truncate">
                                {site.name}
                              </span>
                              <span className="text-[10px] text-slate-500 block truncate">{site.note}</span>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </section>

            {/* Footer Save Bar */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <span className={`text-xs ${!draftValidation.valid ? 'text-rose-500 font-semibold' : 'text-slate-500'}`}>
                {!draftValidation.valid
                  ? draftValidation.error || 'Fix highlighted settings before saving.'
                  : isSettingsDirty
                    ? 'You have unsaved changes. Click Save Unified Settings to apply.'
                    : 'All settings are synced with settings.json.'}
              </span>
              <button
                type="submit"
                disabled={!draftValidation.valid}
                className="px-6 py-2.5 rounded-xl text-xs font-semibold bg-teal-600 hover:bg-teal-500 disabled:bg-slate-400 disabled:cursor-not-allowed text-white transition-colors"
              >
                Save Unified Settings
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== SECTION: SCAN LOGS ==================== */}
      {section === 'logs' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#070B12] p-4 space-y-3 font-mono text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 text-slate-400 pb-2 border-b border-slate-800">
            <span>Unified Console Stream · Newest entries at top</span>
            <div className="flex items-center gap-3">
              <span className="tabular-nums">{logs.length} log events</span>
              <button
                type="button"
                onClick={() => void handleClearLogs()}
                disabled={clearingLogs || logs.length === 0}
                className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200 text-[11px] font-semibold flex items-center gap-1.5 disabled:opacity-40"
              >
                <Trash2 className="w-3 h-3 text-rose-400" />
                <span>{clearingLogs ? 'Clearing...' : 'Clear logs'}</span>
              </button>
            </div>
          </div>
          <div className="h-[520px] overflow-y-auto space-y-1 pr-2">
            {newestFirstLogs.length === 0 ? (
              <div className="text-slate-500 py-12 text-center">
                No scan log events yet. Start the unified bot from the top bar to stream live activity.
              </div>
            ) : (
              newestFirstLogs.map((l) => {
                const color =
                  l.tag === 'buy'
                    ? 'text-emerald-400 font-semibold'
                    : l.tag === 'sell'
                      ? 'text-sky-400 font-semibold'
                      : l.tag === 'reject'
                        ? 'text-slate-500'
                        : l.tag === 'warn'
                          ? 'text-amber-400'
                          : 'text-slate-300';
                return (
                  <div key={l.id} className={`${color} leading-relaxed`}>
                    <span className="text-slate-600 mr-2 tabular-nums">[{l.timestamp}]</span>
                    <span>{l.message}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ==================== SECTION: WALLETS & EXECUTION TOOLS ==================== */}
      {section === 'tools' && (
        <div className="space-y-6">
          {/* ATA Rent Audit + Orphan Sweep + DEX Scorecard */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <Activity className="w-5 h-5 text-teal-500" />
                <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  ATA Rent Reclaim, Orphan Sweep &amp; DEX Execution Scorecard
                </h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePyRunOrphanSweep()}
                  disabled={pySweepLoading}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${pySweepLoading ? 'animate-spin' : ''}`} />
                  <span>{pySweepLoading ? 'Sweeping...' : 'Orphan Position Sweep'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void loadPyRentAudit();
                    void loadPyScorecard();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${pyRentLoading || pyScorecardLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh Audit</span>
                </button>
              </div>
            </div>

            {pySweepResult && (
              <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs font-mono">
                Scanned {pySweepResult.scanned} token account(s) · Adopted {pySweepResult.adopted} position(s)
                {pySweepResult.adoptedSymbols.length > 0 ? `: ${pySweepResult.adoptedSymbols.join(', ')}` : ''}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-1 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
                <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 block">
                  Empty ATA Rent Reclaim (~0.002 SOL/acc)
                </span>
                {pyRentReport ? (
                  <div className="space-y-3 font-mono text-xs tabular-nums">
                    <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900 space-y-1">
                      <div className="flex justify-between">
                        <span className="text-slate-500">Empty ATAs:</span>
                        <span className="font-bold">{pyRentReport.emptyCount}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-500">Dust Accounts:</span>
                        <span className="font-bold">{pyRentReport.dustCount}</span>
                      </div>
                      <div className="flex justify-between text-teal-600 dark:text-teal-400 font-bold pt-1 border-t border-slate-200 dark:border-slate-800">
                        <span>Reclaimable SOL:</span>
                        <span>
                          {(pyRentReport.emptyReclaimableSol + pyRentReport.dustReclaimableSol).toFixed(4)} SOL
                        </span>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-xs font-sans">
                      <input
                        type="checkbox"
                        checked={pyBurnDust}
                        onChange={(e) => setPyBurnDust(e.target.checked)}
                        className="rounded border-slate-300 text-teal-600"
                      />
                      <span className="text-slate-700 dark:text-slate-300">Include dust accounts (&lt; $0.05)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => void handlePyReclaimRent(pyBurnDust)}
                      disabled={pyRentLoading}
                      className="w-full py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs disabled:opacity-50"
                    >
                      {pyRentLoading ? 'Processing…' : 'Reclaim All ATA Rent'}
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-slate-400 italic">Audit report loading…</div>
                )}
              </div>

              <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                    DEX Slippage &amp; Latency Scorecard
                  </span>
                  <span className="text-xs text-slate-400 font-mono">Real vs Quoted Execution</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400">
                        <th className="pb-2 font-medium">DEX / Platform</th>
                        <th className="pb-2 font-medium">Trades</th>
                        <th className="pb-2 font-medium">Avg Slippage</th>
                        <th className="pb-2 font-medium">Max Slippage</th>
                        <th className="pb-2 font-medium">Avg Latency &amp; Stage Breakdown</th>
                        <th className="pb-2 font-medium">Win Rate</th>
                        <th className="pb-2 font-medium">Net P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                      {pyScorecardRows.map((row) => {
                        const sb = row.stageBreakdown;
                        const stageSummary = sb
                          ? [
                              sb.detectToScreenMs ? `Detect ${sb.detectToScreenMs}ms` : null,
                              sb.screenSafetyMs ? `Safety ${sb.screenSafetyMs}ms` : null,
                              sb.clusterMs ? `Cluster ${sb.clusterMs}ms` : null,
                              sb.quoteMs ? `Quote ${sb.quoteMs}ms` : null,
                              sb.simMs ? `Sim ${sb.simMs}ms` : null,
                              sb.signSubmitMs ? `Send ${sb.signSubmitMs}ms` : null,
                              sb.confirmMs ? `Confirm ${sb.confirmMs}ms` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          : null;
                        return (
                          <tr key={`${row.dex}-${row.platform}`}>
                            <td className="py-2.5 font-bold text-slate-900 dark:text-slate-100 uppercase">
                              {row.dex} <span className="text-[10px] text-slate-400">({row.platform})</span>
                            </td>
                            <td className="py-2.5 tabular-nums">{row.tradeCount}</td>
                            <td className="py-2.5 tabular-nums text-amber-500">{row.avgSlippagePct.toFixed(2)}%</td>
                            <td className="py-2.5 tabular-nums text-rose-500">{row.maxSlippagePct.toFixed(2)}%</td>
                            <td className="py-2.5 tabular-nums">
                              <span className="font-semibold">{row.avgLatencyMs.toFixed(0)}ms</span>
                              {stageSummary && (
                                <span className="block text-[10px] text-slate-400 font-sans mt-0.5">{stageSummary}</span>
                              )}
                            </td>
                            <td className="py-2.5 tabular-nums font-semibold text-teal-500">{row.winRatePct.toFixed(1)}%</td>
                            <td className={`py-2.5 tabular-nums font-bold ${row.netPnlSol >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                              {row.netPnlSol >= 0 ? '+' : ''}
                              {row.netPnlSol.toFixed(3)} SOL
                            </td>
                          </tr>
                        );
                      })}
                      {pyScorecardRows.length === 0 && (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-slate-400 italic">
                            No execution telemetry recorded yet.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>

          {/* Local What-If Strategy Backtester */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-6 space-y-6">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <BarChart3 className="w-5 h-5 text-teal-500" />
                <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  Local Strategy What-If Backtester
                </h2>
              </div>
              <span className="font-mono text-xs text-slate-400">Historical Replay Simulator</span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <form onSubmit={(e) => void handlePyRunBacktest(e)} className="lg:col-span-1 space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
                <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 block">Simulation Parameters</span>
                <div className="space-y-3 font-mono text-xs">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Lookback Hours</label>
                    <input
                      type="number"
                      value={pyBacktestReq.lookbackHours}
                      onChange={(e) => setPyBacktestReq({ ...pyBacktestReq, lookbackHours: Number(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Take Profit %</label>
                      <input
                        type="number"
                        value={pyBacktestReq.takeProfitPct}
                        onChange={(e) => setPyBacktestReq({ ...pyBacktestReq, takeProfitPct: Number(e.target.value) })}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Stop Loss %</label>
                      <input
                        type="number"
                        value={pyBacktestReq.stopLossPct}
                        onChange={(e) => setPyBacktestReq({ ...pyBacktestReq, stopLossPct: Number(e.target.value) })}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      />
                    </div>
                  </div>
                  <label className="flex items-center justify-between py-1 font-sans">
                    <span className="text-slate-700 dark:text-slate-300">Enable Trailing Stop</span>
                    <input
                      type="checkbox"
                      checked={pyBacktestReq.trailingEnabled}
                      onChange={(e) => setPyBacktestReq({ ...pyBacktestReq, trailingEnabled: e.target.checked })}
                      className="rounded border-slate-300 text-teal-600"
                    />
                  </label>
                  {pyBacktestReq.trailingEnabled && (
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Trailing Drop %</label>
                      <input
                        type="number"
                        value={pyBacktestReq.trailingDropPct}
                        onChange={(e) => setPyBacktestReq({ ...pyBacktestReq, trailingDropPct: Number(e.target.value) })}
                        className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                      />
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={pyBacktestLoading}
                    className="w-full py-2.5 px-4 rounded-xl bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-50"
                  >
                    <Play className={`w-3.5 h-3.5 ${pyBacktestLoading ? 'animate-spin' : ''}`} />
                    <span>{pyBacktestLoading ? 'Running Backtest…' : 'Run Strategy Backtest'}</span>
                  </button>
                </div>
              </form>

              <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
                <span className="font-semibold text-sm text-slate-900 dark:text-slate-100 block">Backtest Comparison Results</span>
                {pyBacktestResult ? (
                  <div className="space-y-4 font-mono text-xs tabular-nums">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                        <span className="text-[10px] text-slate-400 block uppercase">Sample</span>
                        <span className="font-bold text-sm">{pyBacktestResult.sampleSize}</span>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                        <span className="text-[10px] text-slate-400 block uppercase">Evaluated</span>
                        <span className="font-bold text-sm">{pyBacktestResult.evaluatedTrades}</span>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                        <span className="text-[10px] text-slate-400 block uppercase">Filtered Out</span>
                        <span className="font-bold text-sm text-amber-500">{pyBacktestResult.filteredOutCount}</span>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                        <span className="text-[10px] text-slate-400 block uppercase">Unit</span>
                        <span className="font-bold text-sm uppercase text-teal-500">{pyBacktestResult.pnlUnit}</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2">
                        <span className="font-bold text-slate-400 block uppercase text-[10px]">Baseline Strategy</span>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Win Rate:</span>
                          <span className="font-bold">{pyBacktestResult.baselineWinRatePct.toFixed(1)}%</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Net P&amp;L:</span>
                          <span className={`font-bold ${pyBacktestResult.baselineNetPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {pyBacktestResult.baselineNetPnl >= 0 ? '+' : ''}
                            {pyBacktestResult.baselineNetPnl.toFixed(3)} {pyBacktestResult.pnlUnit}
                          </span>
                        </div>
                      </div>
                      <div className="p-4 rounded-xl border border-teal-500/30 bg-teal-500/[0.03] space-y-2">
                        <span className="font-bold text-teal-500 block uppercase text-[10px]">Simulated Strategy</span>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Win Rate:</span>
                          <span className="font-bold text-teal-500">{pyBacktestResult.simulatedWinRatePct.toFixed(1)}%</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Net P&amp;L:</span>
                          <span className={`font-bold ${pyBacktestResult.simulatedNetPnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                            {pyBacktestResult.simulatedNetPnl >= 0 ? '+' : ''}
                            {pyBacktestResult.simulatedNetPnl.toFixed(3)} {pyBacktestResult.pnlUnit}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="py-12 text-center text-slate-400 italic text-xs">
                    Run a strategy backtest simulation to compare historical trade performance.
                  </div>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
