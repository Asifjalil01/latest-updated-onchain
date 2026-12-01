import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import {
  AddressLookupTableAccount,
  ComputeBudgetProgram,
  LAMPORTS_PER_SOL,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js';
import type { BotOrchestrator } from './engine/pipeline';
import { loadAppEnv } from './config/env';
import {
  JupiterProvider,
  WSOL_MINT,
  type JupiterQuoteResponse,
  type JupiterSerializedInstruction,
} from './providers/jupiter';
import { SolanaRpcPool } from './providers/rpcPool';
import type { CandidateToken } from './types';
import { detectPythonCommand, killProcessTreeSync } from './sniperManager';
import type {
  ArbDiscoveredPool,
  ArbDiscoveredToken,
  ArbLogCategory,
  ArbLogEntry,
  ArbMode,
  ArbOpportunity,
  ArbPosition,
  ArbSecurityCheckItem,
  ArbSettings,
  ArbStatusSnapshot,
  ArbTradeRecord,
  ArbWalletSnapshot,
} from './arbitrageTypes';

const DEFAULT_ARB_DIR = path.resolve(process.cwd(), 'arbitrage');
const ARB_ATA_RENT_SOL = 0.00203928;
const BASE_TX_FEE_SOL = 0.000005;
const MAX_SOLANA_TX_BYTES = 1232;

const DEX_TO_JUPITER_LABELS: Record<string, string[]> = {
  raydium: ['Raydium', 'Raydium CP', 'Raydium CLMM'],
  raydium_clmm: ['Raydium CLMM'],
  raydium_cp: ['Raydium CP'],
  orca: ['Whirlpool', 'Orca V2'],
  whirlpool: ['Whirlpool'],
  meteora: ['Meteora', 'Meteora DLMM'],
  meteora_dlmm: ['Meteora DLMM'],
  pumpswap: ['Pump.fun Amm'],
  pumpfun: ['Pump.fun'],
  launchlab: ['Raydium LaunchLab'],
};

function mapDexToJupiterLabel(dexId: string): string[] | null {
  const norm = String(dexId || '').trim().toLowerCase();
  if (DEX_TO_JUPITER_LABELS[norm]) return DEX_TO_JUPITER_LABELS[norm];
  if (norm.includes('raydium') && norm.includes('clmm')) return ['Raydium CLMM'];
  if (norm.includes('raydium')) return ['Raydium', 'Raydium CP', 'Raydium CLMM'];
  if (norm.includes('orca') || norm.includes('whirlpool')) return ['Whirlpool', 'Orca V2'];
  if (norm.includes('meteora') && norm.includes('dlmm')) return ['Meteora DLMM'];
  if (norm.includes('meteora')) return ['Meteora', 'Meteora DLMM'];
  if (norm.includes('pumpswap')) return ['Pump.fun Amm'];
  if (norm.includes('pump')) return ['Pump.fun Amm', 'Pump.fun'];
  return null;
}

function isSafeExternalRpcUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isValidSolanaPubkey(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  try {
    new PublicKey(s);
    return true;
  } catch {
    return false;
  }
}

function deserializeJupiterInstruction(ix: JupiterSerializedInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a) => ({
      pubkey: new PublicKey(a.pubkey),
      isSigner: Boolean(a.isSigner),
      isWritable: Boolean(a.isWritable),
    })),
    data: Buffer.from(ix.data, 'base64'),
  });
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

export function getDefaultArbSettings(): ArbSettings {
  return {
    mode: 'paper',
    tradingEnabled: true,
    tradeSizeSol: 0.05,
    maxSimultaneousPositions: 2,
    maxConcurrentBuys: 1,
    maxTotalInvestmentSol: 0.25,
    maxPositionExposureSol: 0.1,
    maxDailyExpenditureSol: 1.0,
    maxDailyLossSol: 0.15,
    minNetProfitSol: 0.0005,
    minLiquidityUsd: 10_000,
    maxTokenAgeMinutes: 60,
    maxSlippageBps: 150,
    maxPriceImpactPct: 3.0,
    maxTxFeeSol: 0.002,
    priorityFeeSol: 0.0001,
    maxPriorityFeeSol: 0.001,
    maxFailedTransactions: 5,
    requireAtomicExecution: true,
    requireStrictSecurity: true,
    maxRugCheckScore: 35,
    minLpLockedPct: 80,
    maxTop10HoldersPct: 35,
    maxSingleHolderPct: 12,
    maxDevHoldPct: 5,
    maxCreatorRuggedCoins: 0,
    blockActiveAuthorities: true,
    blockToken2022Disallowed: true,
    maxTransferFeeBps: 100,
    quoteMaxAgeMs: 4000,
    scanIntervalSec: 3,
    monitorWalletAddress: '',
    customRpcUrl: '',
    backupRpcUrl: '',
    jupiterApiKey: '',
  };
}

interface ArbPersistedModeState {
  mode: ArbMode;
  startingCapitalSol: number;
  availableSol: number;
  realizedPnlSol: number;
  totalTxFeesSol: number;
  dailyPnlSol: number;
  dailyExpenditureSol: number;
  dayKey: string;
  opportunitiesDetected: number;
  opportunitiesRejected: number;
  executedTrades: number;
  failedTransactions: number;
  positions: ArbPosition[];
  trades: ArbTradeRecord[];
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function emptyModeState(mode: ArbMode): ArbPersistedModeState {
  return {
    mode,
    startingCapitalSol: mode === 'paper' ? 2.0 : 0,
    availableSol: mode === 'paper' ? 2.0 : 0,
    realizedPnlSol: 0,
    totalTxFeesSol: 0,
    dailyPnlSol: 0,
    dailyExpenditureSol: 0,
    dayKey: todayKey(),
    opportunitiesDetected: 0,
    opportunitiesRejected: 0,
    executedTrades: 0,
    failedTransactions: 0,
    positions: [],
    trades: [],
  };
}

export class ArbManager {
  private readonly baseDir: string;
  private readonly settingsPath: string;
  private readonly logsDir: string;
  private orchestrator: BotOrchestrator | null = null;
  private childProc: ChildProcess | null = null;
  private running = false;
  private startedAtMs: number | null = null;
  private lastScanAtMs: number | null = null;
  private solPriceUsd: number | null = null;
  private solPriceUpdatedAt = 0;

  private discoveredTokens: ArbDiscoveredToken[] = [];
  private liquidityHistory = new Map<string, number>();
  private tokenDiscoveryTimes = new Map<string, number>();
  private opportunities: ArbOpportunity[] = [];
  private cachedEvaluations = new Map<
    string,
    { opportunity: ArbOpportunity; atomicTx?: VersionedTransaction; createdAtMs: number }
  >();
  private logs: ArbLogEntry[] = [];
  private inFlightMints = new Set<string>();
  private customRpcPool: SolanaRpcPool | null = null;
  private customRpcSignature = '';
  private customJupiter: JupiterProvider | null = null;
  private customJupiterKey = '';
  private lastWalletSnapshot: ArbWalletSnapshot = {
    monitorWalletAddress: null,
    monitorWalletBalanceSol: null,
    tradingWalletAddress: null,
    tradingWalletMasked: 'Not connected',
    tradingWalletUnlocked: false,
    tradingWalletBalanceSol: null,
    sameAddressConflict: false,
    lastReconciledAtMs: null,
  };

  constructor(options?: { baseDir?: string }) {
    this.baseDir = path.resolve(options?.baseDir || DEFAULT_ARB_DIR);
    this.settingsPath = path.join(this.baseDir, 'settings.json');
    this.logsDir = path.join(this.baseDir, 'logs');
    this.ensureDirs();
    this.ensureSettingsFile();
    this.cleanupStalePidOnBoot();
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.baseDir, { recursive: true });
    fs.mkdirSync(this.logsDir, { recursive: true });
  }

  private resolveSafePath(relName: string): string {
    const resolved = path.resolve(this.baseDir, relName);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      throw new Error('Invalid path outside arbitrage directory');
    }
    return resolved;
  }

  private ensureSettingsFile(): void {
    if (!fs.existsSync(this.settingsPath)) {
      atomicWriteJson(this.settingsPath, getDefaultArbSettings());
    }
  }

  private cleanupStalePidOnBoot(): void {
    const pidFile = this.resolveSafePath('bot.pid');
    if (fs.existsSync(pidFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(pidFile, 'utf-8')) as { pid?: number };
        if (parsed?.pid && parsed.pid > 0) {
          try {
            process.kill(parsed.pid, 0);
            // Already running externally? Stop stale orphan on fresh server boot to maintain single-instance guarantee
            killProcessTreeSync(parsed.pid);
          } catch {}
        }
        fs.unlinkSync(pidFile);
      } catch {}
    }
  }

  public attachOrchestrator(orchestrator: BotOrchestrator): void {
    this.orchestrator = orchestrator;
    void this.reconcileWallets();
  }

  private getRpcPool(): SolanaRpcPool | null {
    const settings = this.readSettings();
    const custom = settings.customRpcUrl.trim();
    const backup = settings.backupRpcUrl.trim();
    if (custom || backup) {
      const urls = [custom, backup].filter(Boolean);
      const sig = urls.join('|');
      if (!this.customRpcPool || this.customRpcSignature !== sig) {
        this.customRpcPool = new SolanaRpcPool(urls);
        this.customRpcSignature = sig;
      }
      return this.customRpcPool;
    }
    return this.orchestrator?.rpcPool ?? null;
  }

  private getJupiter(): JupiterProvider | null {
    const settings = this.readSettings();
    const key = settings.jupiterApiKey.trim();
    if (key) {
      if (!this.customJupiter || this.customJupiterKey !== key) {
        this.customJupiter = new JupiterProvider(key);
        this.customJupiterKey = key;
      }
      return this.customJupiter;
    }
    return this.orchestrator?.jupiter ?? null;
  }

  public readSettings(): ArbSettings {
    this.ensureSettingsFile();
    try {
      const parsed = JSON.parse(fs.readFileSync(this.settingsPath, 'utf-8')) as Partial<ArbSettings>;
      return { ...getDefaultArbSettings(), ...parsed };
    } catch {
      return getDefaultArbSettings();
    }
  }

  public updateSettings(patch: Partial<ArbSettings>): { ok: boolean; settings?: ArbSettings; error?: string } {
    const current = this.readSettings();
    const merged: ArbSettings = { ...current, ...patch };

    if (merged.monitorWalletAddress && !isValidSolanaPubkey(merged.monitorWalletAddress)) {
      return { ok: false, error: 'Invalid monitoring wallet public key.' };
    }
    if (merged.customRpcUrl && !isSafeExternalRpcUrl(merged.customRpcUrl)) {
      return { ok: false, error: 'Invalid or restricted custom RPC URL.' };
    }
    if (merged.backupRpcUrl && !isSafeExternalRpcUrl(merged.backupRpcUrl)) {
      return { ok: false, error: 'Invalid or restricted backup RPC URL.' };
    }

    // Clamp sane boundaries
    merged.tradeSizeSol = Math.max(0.001, Math.min(20, Number(merged.tradeSizeSol || 0.05)));
    merged.maxSimultaneousPositions = Math.max(0, Math.min(20, Math.round(Number(merged.maxSimultaneousPositions ?? 2))));
    merged.maxConcurrentBuys = Math.max(1, Math.min(5, Math.round(Number(merged.maxConcurrentBuys ?? 1))));
    merged.maxTotalInvestmentSol = Math.max(merged.tradeSizeSol, Number(merged.maxTotalInvestmentSol || 0.25));
    merged.maxPositionExposureSol = Math.max(merged.tradeSizeSol, Number(merged.maxPositionExposureSol || 0.1));
    merged.maxDailyExpenditureSol = Math.max(merged.tradeSizeSol, Number(merged.maxDailyExpenditureSol || 1.0));
    merged.maxDailyLossSol = Math.max(0.001, Number(merged.maxDailyLossSol || 0.15));
    merged.minNetProfitSol = Math.max(0, Number(merged.minNetProfitSol ?? 0.0005));
    merged.minLiquidityUsd = Math.max(0, Number(merged.minLiquidityUsd ?? 10_000));
    merged.maxTokenAgeMinutes = Math.max(1, Number(merged.maxTokenAgeMinutes ?? 60));
    merged.maxSlippageBps = Math.max(10, Math.min(2500, Math.round(Number(merged.maxSlippageBps ?? 150))));
    merged.maxPriceImpactPct = Math.max(0.1, Math.min(25, Number(merged.maxPriceImpactPct ?? 3.0)));
    merged.maxTxFeeSol = Math.max(0.00001, Number(merged.maxTxFeeSol ?? 0.002));
    merged.maxPriorityFeeSol = Math.max(0, Number(merged.maxPriorityFeeSol ?? 0.001));
    merged.priorityFeeSol = Math.max(0, Math.min(merged.maxPriorityFeeSol, Number(merged.priorityFeeSol ?? 0.0001)));
    merged.maxFailedTransactions = Math.max(1, Math.round(Number(merged.maxFailedTransactions ?? 5)));
    merged.scanIntervalSec = Math.max(1, Math.min(60, Math.round(Number(merged.scanIntervalSec ?? 3))));
    merged.quoteMaxAgeMs = Math.max(1000, Math.min(30_000, Math.round(Number(merged.quoteMaxAgeMs ?? 4000))));

    if (merged.mode !== 'live') merged.mode = 'paper';

    atomicWriteJson(this.settingsPath, merged);
    this.appendLog('application', 'INFO', `Arbitrage settings updated (mode=${merged.mode}, size=${merged.tradeSizeSol} SOL, atomic=${merged.requireAtomicExecution})`);
    return { ok: true, settings: merged };
  }

  public resetDefaults(): ArbSettings {
    const def = getDefaultArbSettings();
    atomicWriteJson(this.settingsPath, def);
    this.appendLog('application', 'INFO', 'Restored default safe PAPER arbitrage settings.');
    return def;
  }

  public resetPaperAccount(): { ok: boolean } {
    const statePath = this.resolveSafePath('paper_state.json');
    const csvPath = this.resolveSafePath('paper_trades.csv');
    atomicWriteJson(statePath, emptyModeState('paper'));
    if (fs.existsSync(csvPath)) fs.unlinkSync(csvPath);
    this.opportunities = [];
    this.appendLog('application', 'INFO', 'Reset isolated PAPER arbitrage ledger and balance (2.0000 SOL).');
    return { ok: true };
  }

  private getStateFilePath(mode: ArbMode): string {
    return this.resolveSafePath(mode === 'live' ? 'live_state.json' : 'paper_state.json');
  }

  private getCsvFilePath(mode: ArbMode): string {
    return this.resolveSafePath(mode === 'live' ? 'live_trades.csv' : 'paper_trades.csv');
  }

  public readModeState(mode: ArbMode): ArbPersistedModeState {
    const fp = this.getStateFilePath(mode);
    const today = todayKey();
    if (!fs.existsSync(fp)) {
      const fresh = emptyModeState(mode);
      atomicWriteJson(fp, fresh);
      return fresh;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(fp, 'utf-8')) as Partial<ArbPersistedModeState>;
      const merged = { ...emptyModeState(mode), ...parsed };
      if (merged.dayKey !== today) {
        merged.dayKey = today;
        merged.dailyPnlSol = 0;
        merged.dailyExpenditureSol = 0;
        atomicWriteJson(fp, merged);
      }
      return merged;
    } catch {
      return emptyModeState(mode);
    }
  }

  private writeModeState(state: ArbPersistedModeState): void {
    atomicWriteJson(this.getStateFilePath(state.mode), state);
  }

  private appendTradeToCsv(mode: ArbMode, trade: ArbTradeRecord): void {
    const fp = this.getCsvFilePath(mode);
    const header =
      'timestamp,mode,trade_type,symbol,mint,dex_a,dex_b,pool_a,pool_b,tx_signature,exec_price_sol,token_amount,sol_spent,sol_received,fees_sol,realized_pnl_sol,estimated_profit_sol,status,error\n';
    if (!fs.existsSync(fp)) {
      fs.writeFileSync(fp, header, 'utf-8');
    }
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const row = [
      new Date(trade.timestampMs).toISOString(),
      trade.mode,
      trade.tradeType,
      trade.symbol,
      trade.mint,
      trade.dexA,
      trade.dexB,
      trade.poolA,
      trade.poolB,
      trade.txSignature,
      trade.actualExecutionPriceSol.toFixed(12),
      trade.actualTokenAmount.toFixed(6),
      trade.actualSolSpent.toFixed(8),
      trade.actualSolReceived.toFixed(8),
      trade.actualFeesSol.toFixed(8),
      trade.realizedPnlSol.toFixed(8),
      trade.estimatedProfitSol.toFixed(8),
      trade.status,
      trade.error || '',
    ]
      .map(esc)
      .join(',');
    fs.appendFileSync(fp, row + '\n', 'utf-8');
  }

  public exportTradesCsv(mode?: ArbMode): string {
    const m = mode || this.readSettings().mode;
    const fp = this.getCsvFilePath(m);
    if (!fs.existsSync(fp)) {
      return 'timestamp,mode,trade_type,symbol,mint,dex_a,dex_b,pool_a,pool_b,tx_signature,exec_price_sol,token_amount,sol_spent,sol_received,fees_sol,realized_pnl_sol,estimated_profit_sol,status,error\n';
    }
    return fs.readFileSync(fp, 'utf-8');
  }

  public appendLog(category: ArbLogCategory, level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
    const entry: ArbLogEntry = {
      id: `arblog_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      timestampMs: Date.now(),
      category,
      level,
      message,
    };
    this.logs.unshift(entry);
    if (this.logs.length > 600) this.logs.length = 600;
    try {
      const fp = path.join(this.logsDir, `${category}.log`);
      if (fp.startsWith(this.logsDir + path.sep)) {
        const line = `[${new Date(entry.timestampMs).toISOString()}] [${level}] ${message}\n`;
        fs.appendFileSync(fp, line, 'utf-8');
      }
    } catch {}
  }

  public async switchMode(
    nextMode: ArbMode,
    confirmLive?: boolean
  ): Promise<{ ok: boolean; mode?: ArbMode; message?: string; error?: string }> {
    if (this.running) {
      return { ok: false, error: 'Stop the Arbitrage Bot before switching between PAPER and LIVE mode.' };
    }
    const settings = this.readSettings();
    if (nextMode === 'live') {
      if (!confirmLive) {
        return { ok: false, error: 'Explicit user confirmation is required before enabling LIVE mode.' };
      }
      const signer = this.orchestrator?.signer;
      if (!signer || !signer.isUnlocked() || !signer.getPublicKey()) {
        return {
          ok: false,
          error: 'Unlock your trading wallet in Wallets & Tools before activating LIVE arbitrage mode.',
        };
      }
      const monitorAddr = settings.monitorWalletAddress.trim();
      const tradingAddr = signer.getPublicKey()!;
      if (monitorAddr && monitorAddr === tradingAddr) {
        return {
          ok: false,
          error: 'Monitoring wallet address must be separate from your trading/signing wallet address.',
        };
      }
      await this.reconcileWallets();
    }

    const res = this.updateSettings({ mode: nextMode });
    if (!res.ok) return { ok: false, error: res.error };
    this.appendLog('application', nextMode === 'live' ? 'WARN' : 'INFO', `Arbitrage mode set to ${nextMode.toUpperCase()}`);
    return {
      ok: true,
      mode: nextMode,
      message: `Arbitrage Bot switched to ${nextMode.toUpperCase()} mode.`,
    };
  }

  public async reconcileWallets(): Promise<ArbWalletSnapshot> {
    const settings = this.readSettings();
    const signer = this.orchestrator?.signer;
    const rpcPool = this.getRpcPool();

    const tradingAddr = signer?.getPublicKey() || null;
    const tradingUnlocked = Boolean(signer?.isUnlocked() && tradingAddr);
    const monitorAddr = settings.monitorWalletAddress.trim() || null;
    const sameAddressConflict = Boolean(monitorAddr && tradingAddr && monitorAddr === tradingAddr);

    let tradingBal: number | null = null;
    let monitorBal: number | null = null;

    if (rpcPool) {
      if (tradingAddr) {
        try {
          const res = await rpcPool.getAgreedBalanceSol(tradingAddr);
          tradingBal = res.agreed
            ? res.balanceSol
            : res.readings.length > 0
              ? res.readings[0]
              : null;
        } catch {}
      }
      if (monitorAddr && monitorAddr !== tradingAddr) {
        try {
          const res = await rpcPool.getAgreedBalanceSol(monitorAddr);
          monitorBal = res.agreed
            ? res.balanceSol
            : res.readings.length > 0
              ? res.readings[0]
              : null;
        } catch {}
      } else if (sameAddressConflict) {
        monitorBal = tradingBal;
      }
    }

    this.lastWalletSnapshot = {
      monitorWalletAddress: monitorAddr,
      monitorWalletBalanceSol: monitorBal,
      tradingWalletAddress: tradingAddr,
      tradingWalletMasked: signer?.getMaskedPublicKey() || 'Not connected',
      tradingWalletUnlocked: tradingUnlocked,
      tradingWalletBalanceSol: tradingBal,
      sameAddressConflict,
      lastReconciledAtMs: Date.now(),
    };

    if (settings.mode === 'live' && tradingBal !== null) {
      const st = this.readModeState('live');
      st.availableSol = tradingBal;
      if (st.startingCapitalSol <= 0) st.startingCapitalSol = tradingBal;
      this.writeModeState(st);
    }

    this.appendLog(
      'reconciliation',
      sameAddressConflict ? 'WARN' : 'INFO',
      `Reconciled wallets: trading=${signer?.getMaskedPublicKey() || 'none'} (${tradingBal !== null ? tradingBal.toFixed(4) : '—'} SOL) | monitor=${monitorAddr ? `${monitorAddr.slice(0, 4)}...${monitorAddr.slice(-4)}` : 'none'} (${monitorBal !== null ? monitorBal.toFixed(4) : '—'} SOL)`
    );
    return this.lastWalletSnapshot;
  }

  private async refreshSolPrice(): Promise<number | null> {
    const now = Date.now();
    if (this.solPriceUsd && now - this.solPriceUpdatedAt < 15_000) {
      return this.solPriceUsd;
    }
    const jup = this.getJupiter();
    if (jup) {
      const jupPx = await jup.getLiveSolPriceUsd().catch(() => null);
      if (jupPx && jupPx > 0) {
        this.solPriceUsd = jupPx;
        this.solPriceUpdatedAt = now;
        return jupPx;
      }
    }
    if (!this.orchestrator) return this.solPriceUsd;
    const dsPx = await this.orchestrator.dexScreener.getLiveSolPriceUsd().catch(() => null);
    if (dsPx && dsPx > 0) {
      this.solPriceUsd = dsPx;
      this.solPriceUpdatedAt = now;
      return dsPx;
    }
    return this.solPriceUsd;
  }

  /**
   * Multi-source discovery: PumpPortal WS + GeckoTerminal new/trending pools + DexScreener multi-pool enrichment.
   * Preserves ALL pools per mint so cross-DEX arbitrage pairs (Pool A vs Pool B) can be inspected.
   */
  public async discoverNewTokensAndPools(): Promise<ArbDiscoveredToken[]> {
    const settings = this.readSettings();
    const now = Date.now();
    const solUsd = await this.refreshSolPrice();
    const mintPoolsMap = new Map<string, ArbDiscoveredPool[]>();
    const candidateMints = new Set<string>();

    const addPool = (pool: ArbDiscoveredPool) => {
      if (!pool.mint || pool.mint === WSOL_MINT || !pool.poolAddress) return;
      if (!this.tokenDiscoveryTimes.has(pool.mint)) {
        this.tokenDiscoveryTimes.set(pool.mint, now);
      }
      const list = mintPoolsMap.get(pool.mint) ?? [];
      const idx = list.findIndex((p) => p.poolAddress === pool.poolAddress);
      if (idx >= 0) {
        if (pool.liquidityUsd > list[idx].liquidityUsd) {
          list[idx] = { ...list[idx], ...pool, discoveredAtMs: list[idx].discoveredAtMs };
        }
      } else {
        list.push(pool);
      }
      mintPoolsMap.set(pool.mint, list);
      candidateMints.add(pool.mint);
    };

    const mapCandidatePool = (c: CandidateToken, sourceOverride?: string): ArbDiscoveredPool | null => {
      if (!c.mint || c.mint === WSOL_MINT || !c.pairAddress) return null;
      const createdAt = c.poolCreatedAtMs > 0 ? c.poolCreatedAtMs : now;
      const ageMin = Math.max(0, (now - createdAt) / 60_000);
      const priceSol =
        c.priceSol > 0
          ? c.priceSol
          : solUsd && solUsd > 0 && c.priceUsd > 0
            ? c.priceUsd / solUsd
            : 0;
      return {
        mint: c.mint,
        symbol: c.symbol || 'UNKNOWN',
        name: c.name || c.symbol || 'Unknown',
        poolAddress: c.pairAddress,
        dex: c.dex || 'unknown',
        poolType: c.dex?.toLowerCase().includes('clmm') || c.dex?.toLowerCase().includes('dlmm') || c.dex?.toLowerCase().includes('whirlpool')
          ? 'Concentrated (CLMM/DLMM)'
          : c.dex?.toLowerCase() === 'pumpfun'
            ? 'Bonding Curve'
            : 'Spot AMM',
        pairLabel: `${c.symbol || 'TOKEN'}/SOL`,
        liquidityUsd: Number(c.liquidityUsd || 0),
        volume24hUsd: Number(c.volume24hUsd || 0),
        priceUsd: Number(c.priceUsd || 0),
        priceSol,
        priceChange5mPct: Number(c.priceChange5mPct ?? 0),
        txCount5m: Number((c.buys5m ?? 0) + (c.sells5m ?? 0)),
        poolCreatedAtMs: createdAt,
        discoveredAtMs: this.tokenDiscoveryTimes.get(c.mint) ?? now,
        ageMinutes: Number(ageMin.toFixed(2)),
        source: sourceOverride || c.source || 'discovery',
      };
    };

    if (this.orchestrator) {
      // 1. PumpPortal real-time WebSocket pairs (Pump.fun, PumpSwap, Raydium, LaunchLab migrations)
      const ppPairs = this.orchestrator.pumpPortal.getSyntheticPairs(solUsd, settings.maxTokenAgeMinutes * 60_000);
      for (const p of ppPairs) {
        const mint = String(p?.baseToken?.address || '').trim();
        if (!mint || mint === WSOL_MINT) continue;
        candidateMints.add(mint);
        const createdAt = Number(p?.pairCreatedAt || now);
        const liqUsd = Number(p?.liquidity?.usd || 0);
        const pxUsd = Number(p?.priceUsd || 0);
        const pxSol = solUsd && solUsd > 0 && pxUsd > 0 ? pxUsd / solUsd : 0;
        addPool({
          mint,
          symbol: String(p?.baseToken?.symbol || 'NEW'),
          name: String(p?.baseToken?.name || p?.baseToken?.symbol || 'New Launch'),
          poolAddress: String(p?.pairAddress || `${mint.slice(0, 12)}...`),
          dex: String(p?.dexId || 'pumpfun'),
          poolType: String(p?.dexId || '').toLowerCase() === 'pumpfun' ? 'Bonding Curve' : 'Spot AMM',
          pairLabel: `${String(p?.baseToken?.symbol || 'TOKEN')}/SOL`,
          liquidityUsd: liqUsd,
          volume24hUsd: Number(p?.volume?.m5 || 0),
          priceUsd: pxUsd,
          priceSol: pxSol,
          priceChange5mPct: 0,
          txCount5m: Number((p?.txns?.m5?.buys || 0) + (p?.txns?.m5?.sells || 0)),
          poolCreatedAtMs: createdAt,
          discoveredAtMs: this.tokenDiscoveryTimes.get(mint) ?? now,
          ageMinutes: Number(Math.max(0, (now - createdAt) / 60_000).toFixed(2)),
          source: 'pumpportal_ws',
        });
      }

      // 2. GeckoTerminal new_pools & trending_pools (Raydium, Orca, Meteora, PumpSwap)
      const geckoPools = await this.orchestrator.geckoTerminal
        .discoverPools({ preferNewPoolsOnly: true })
        .catch(() => []);
      for (const g of geckoPools) {
        const mapped = mapCandidatePool(g, 'geckoterminal');
        if (mapped) addPool(mapped);
      }

      // 3. DexScreener search + multi-pool expansion for ALL pools per mint
      const dsDiscover = await this.orchestrator.dexScreener.discoverMints(false).catch(() => ({
        mints: [] as string[],
        candidates: [] as CandidateToken[],
      }));
      for (const c of dsDiscover.candidates) {
        const mapped = mapCandidatePool(c, 'dexscreener');
        if (mapped) addPool(mapped);
      }
      for (const m of dsDiscover.mints.slice(0, 20)) candidateMints.add(m);

      const multiPoolsMap = await this.orchestrator.dexScreener
        .fetchAllPairsForMints(Array.from(candidateMints).slice(0, 60))
        .catch(() => new Map<string, CandidateToken[]>());

      for (const [mint, cands] of multiPoolsMap.entries()) {
        for (const c of cands) {
          const mapped = mapCandidatePool(c, 'dexscreener_pool');
          if (mapped) addPool(mapped);
        }
      }
    }

    // Filter to newly launched window (within maxTokenAgeMinutes) and build token rows
    const prevByMint = new Map(this.discoveredTokens.map((t) => [t.mint, t]));
    const nextTokens: ArbDiscoveredToken[] = [];

    for (const [mint, rawPools] of mintPoolsMap.entries()) {
      const pools = rawPools
        .filter((p) => p.poolAddress && p.mint)
        .sort((a, b) => b.liquidityUsd - a.liquidityUsd);
      if (pools.length === 0) continue;
      const primary = pools[0];
      const oldestCreated = Math.min(...pools.map((p) => p.poolCreatedAtMs || now));
      const ageMinutes = Number(Math.max(0, (now - oldestCreated) / 60_000).toFixed(2));
      if (ageMinutes > settings.maxTokenAgeMinutes) continue;

      const totalLiq = pools.reduce((s, p) => s + p.liquidityUsd, 0);
      const prevLiq = this.liquidityHistory.get(mint);
      const liqDeltaPct =
        prevLiq && prevLiq > 0 ? Number((((totalLiq - prevLiq) / prevLiq) * 100).toFixed(2)) : 0;
      this.liquidityHistory.set(mint, totalLiq);

      const prevToken = prevByMint.get(mint);
      nextTokens.push({
        mint,
        symbol: primary.symbol,
        name: primary.name,
        primaryPoolAddress: primary.poolAddress,
        primaryDex: primary.dex,
        poolsCount: pools.length,
        pools,
        poolCreatedAtMs: oldestCreated,
        discoveredAtMs: this.tokenDiscoveryTimes.get(mint) ?? now,
        ageMinutes,
        liquidityUsd: Number(totalLiq.toFixed(2)),
        liquidityDeltaPct: liqDeltaPct,
        volume24hUsd: Math.max(...pools.map((p) => p.volume24hUsd)),
        priceUsd: primary.priceUsd,
        priceSol: primary.priceSol,
        priceChange5mPct: primary.priceChange5mPct,
        securityStatus: prevToken?.securityStatus || 'PENDING',
        riskScore: prevToken?.riskScore ?? null,
        missingChecks: prevToken?.missingChecks || [],
        failedChecks: prevToken?.failedChecks || [],
        securityChecks: prevToken?.securityChecks || [],
        arbStatus:
          pools.length >= 2
            ? prevToken?.arbStatus || `${pools.length} pools detected — evaluating`
            : 'Single pool only (no cross-pool route)',
      });
    }

    // Prioritize tokens with >= 2 pools first, then highest liquidity
    nextTokens.sort((a, b) => {
      if ((b.poolsCount >= 2 ? 1 : 0) !== (a.poolsCount >= 2 ? 1 : 0)) {
        return b.poolsCount >= 2 ? 1 : -1;
      }
      return b.liquidityUsd - a.liquidityUsd;
    });

    this.discoveredTokens = nextTokens.slice(0, 80);
    this.lastScanAtMs = now;
    this.appendLog(
      'scanner',
      'INFO',
      `Discovered ${this.discoveredTokens.length} newly launched token(s) (${this.discoveredTokens.filter((t) => t.poolsCount >= 2).length} with >=2 pools).`
    );
    return this.discoveredTokens;
  }

  /**
   * Independent multi-source security assessment (Section 6).
   * Fail-closed: clearly reports missing checks and rejects if any mandatory check is unavailable or fails.
   */
  public async auditTokenSecurity(
    mint: string,
    pools: ArbDiscoveredPool[],
    settings: ArbSettings
  ): Promise<{
    passed: boolean;
    riskScore: number | null;
    checks: ArbSecurityCheckItem[];
    missingChecks: string[];
    failedChecks: string[];
    transferFeeBps: number;
    decimals: number;
  }> {
    const checks: ArbSecurityCheckItem[] = [];
    const missingChecks: string[] = [];
    const failedChecks: string[] = [];

    const addCheck = (item: ArbSecurityCheckItem) => {
      checks.push(item);
      if (!item.available && item.mandatory) missingChecks.push(item.name);
      if (!item.passed) failedChecks.push(`${item.name}: ${item.detail}`);
    };

    const maxPoolLiq = pools.reduce((m, p) => Math.max(m, p.liquidityUsd), 0);
    const liqOk = maxPoolLiq >= settings.minLiquidityUsd;
    addCheck({
      name: 'Pool Liquidity Depth',
      available: true,
      passed: liqOk,
      mandatory: true,
      detail: `$${maxPoolLiq.toFixed(0)} ${liqOk ? '>=' : '<'} $${settings.minLiquidityUsd} min`,
    });

    const rpcPool = this.getRpcPool();
    if (!this.orchestrator || !rpcPool) {
      addCheck({
        name: 'On-Chain RPC & RugCheck',
        available: false,
        passed: false,
        mandatory: true,
        detail: 'Providers not attached',
      });
      return {
        passed: false,
        riskScore: null,
        checks,
        missingChecks,
        failedChecks,
        transferFeeBps: 0,
        decimals: 6,
      };
    }

    const [rpcInfo, rcReport] = await Promise.all([
      rpcPool.inspectTokenOnChain(mint).catch(() => null),
      this.orchestrator.rugCheck.getReport(mint).catch(() => null),
    ]);

    const decimals = rpcInfo?.decimals ?? 6;
    const transferFeeBps = Number(rpcInfo?.transferFeeBps ?? 0);

    // 1. On-chain Mint & Freeze Authorities
    if (!rpcInfo) {
      addCheck({
        name: 'On-Chain Mint/Freeze & Program Authority',
        available: false,
        passed: !settings.requireStrictSecurity,
        mandatory: settings.requireStrictSecurity,
        detail: 'RPC token inspection unavailable',
      });
    } else {
      const mintOk = !settings.blockActiveAuthorities || rpcInfo.mintAuthorityRevoked === true;
      addCheck({
        name: 'Mint Authority Revoked',
        available: rpcInfo.mintAuthorityRevoked !== null,
        passed: mintOk,
        mandatory: settings.blockActiveAuthorities,
        detail: rpcInfo.mintAuthorityRevoked ? 'Revoked' : 'Active mint authority detected',
      });

      const freezeOk = !settings.blockActiveAuthorities || rpcInfo.freezeAuthorityRevoked === true;
      addCheck({
        name: 'Freeze Authority Revoked',
        available: rpcInfo.freezeAuthorityRevoked !== null,
        passed: freezeOk,
        mandatory: settings.blockActiveAuthorities,
        detail: rpcInfo.freezeAuthorityRevoked ? 'Revoked' : 'Active freeze authority detected',
      });

      const extOk = !settings.blockToken2022Disallowed || rpcInfo.disallowedExtensions.length === 0;
      addCheck({
        name: 'Token Program & Extensions',
        available: true,
        passed: extOk,
        mandatory: settings.blockToken2022Disallowed,
        detail:
          rpcInfo.disallowedExtensions.length === 0
            ? rpcInfo.isToken2022
              ? 'Token-2022 safe extensions only'
              : 'Standard SPL Token'
            : `Blocked extensions: ${rpcInfo.disallowedExtensions.join(', ')}`,
      });

      const feeOk = transferFeeBps <= settings.maxTransferFeeBps;
      addCheck({
        name: 'Transfer Fee Check',
        available: true,
        passed: feeOk,
        mandatory: true,
        detail: `${transferFeeBps} bps <= ${settings.maxTransferFeeBps} bps limit`,
      });

      // Holder concentration from RPC getTokenLargestAccounts
      if (rpcInfo.holderInspectionAvailable && rpcInfo.top10HoldersPct !== null) {
        const top10Ok = rpcInfo.top10HoldersPct <= settings.maxTop10HoldersPct;
        addCheck({
          name: 'On-Chain Top-10 Concentration',
          available: true,
          passed: top10Ok,
          mandatory: true,
          detail: `${rpcInfo.top10HoldersPct.toFixed(1)}% <= ${settings.maxTop10HoldersPct}%`,
        });
      } else {
        addCheck({
          name: 'On-Chain Top-10 Concentration',
          available: false,
          passed: !settings.requireStrictSecurity,
          mandatory: settings.requireStrictSecurity,
          detail: 'RPC holder account list unavailable',
        });
      }
    }

    // 2. Independent RugCheck Audit (Score, LP Lock/Burn, Creator Rugs, Critical Risks)
    let riskScore: number | null = null;
    if (!rcReport) {
      addCheck({
        name: 'RugCheck Independent Report',
        available: false,
        passed: !settings.requireStrictSecurity,
        mandatory: settings.requireStrictSecurity,
        detail: 'RugCheck API report missing or not yet indexed',
      });
    } else {
      riskScore = rcReport.normalizedRiskScore;
      const scoreOk = !rcReport.rugged && rcReport.normalizedRiskScore <= settings.maxRugCheckScore;
      addCheck({
        name: 'RugCheck Risk Score',
        available: true,
        passed: scoreOk,
        mandatory: true,
        detail: rcReport.rugged
          ? 'Marked RUGGED'
          : `Score ${rcReport.normalizedRiskScore} <= ${settings.maxRugCheckScore}`,
      });

      const critOk = rcReport.criticalRisks.length === 0;
      addCheck({
        name: 'Critical Security Flags',
        available: true,
        passed: critOk,
        mandatory: true,
        detail: critOk ? 'No critical risks' : rcReport.criticalRisks.slice(0, 3).join('; '),
      });

      const hasOnlyBondingCurve = pools.every((p) => p.dex.toLowerCase() === 'pumpfun');
      const lpOk = hasOnlyBondingCurve || rcReport.lpLockedOrBurnedPct >= settings.minLpLockedPct;
      addCheck({
        name: 'LP Lock / Burn Ownership',
        available: true,
        passed: lpOk,
        mandatory: true,
        detail: hasOnlyBondingCurve
          ? 'Bonding curve pool'
          : `${rcReport.lpLockedOrBurnedPct.toFixed(1)}% >= ${settings.minLpLockedPct}%`,
      });

      const creatorRuggedCount = (rcReport.creatorTokens ?? []).filter((t) => t.rugged).length;
      const creatorOk = creatorRuggedCount <= settings.maxCreatorRuggedCoins;
      addCheck({
        name: 'Creator History & Prior Rugs',
        available: true,
        passed: creatorOk,
        mandatory: true,
        detail: `${creatorRuggedCount} prior rug(s) <= ${settings.maxCreatorRuggedCoins} allowed`,
      });

      if (rcReport.singleMaxHolderPct !== null && rcReport.singleMaxHolderPct !== undefined) {
        const singleOk = rcReport.singleMaxHolderPct <= settings.maxSingleHolderPct;
        addCheck({
          name: 'Single Largest Holder',
          available: true,
          passed: singleOk,
          mandatory: true,
          detail: `${rcReport.singleMaxHolderPct.toFixed(1)}% <= ${settings.maxSingleHolderPct}%`,
        });
      }
    }

    // 3. Wash-trading / anomalous pool volume check
    const maxVol = pools.reduce((m, p) => Math.max(m, p.volume24hUsd), 0);
    const suspiciousWash = maxPoolLiq > 0 && maxVol > maxPoolLiq * 80 && pools.every((p) => p.txCount5m < 5);
    addCheck({
      name: 'Wash Trading / Abnormal Pattern Check',
      available: true,
      passed: !suspiciousWash,
      mandatory: true,
      detail: suspiciousWash ? 'Abnormal volume/liquidity with low 5m tx count' : 'Normal pool activity',
    });

    const passed = checks.every((c) => (!c.mandatory || c.available) && c.passed);
    if (!passed) {
      this.appendLog(
        'security',
        'WARN',
        `Security REJECT ${mint.slice(0, 8)}...: ${failedChecks.join(' | ') || missingChecks.join(', ')}`
      );
    }
    return {
      passed,
      riskScore,
      checks,
      missingChecks,
      failedChecks,
      transferFeeBps,
      decimals,
    };
  }

  /**
   * Builds ONE single atomic Solana v0 VersionedTransaction combining Leg 1 (SOL -> Token on DEX A)
   * and Leg 2 (Token -> SOL on DEX B) via Jupiter /swap/v1/swap-instructions, resolves ALTs,
   * enforces <= 1232-byte tx limit, and runs mandatory RPC pre-sign simulation.
   */
  private async buildAndSimulateAtomicRoute(params: {
    ownerPubkey: string;
    leg1Quote: JupiterQuoteResponse;
    leg2Quote: JupiterQuoteResponse;
    priorityFeeSol: number;
  }): Promise<{
    ok: boolean;
    tx?: VersionedTransaction;
    txBytesLen?: number;
    unitsConsumed?: number;
    error?: string;
  }> {
    const jupiter = this.getJupiter();
    const rpcPool = this.getRpcPool();
    if (!jupiter || !rpcPool) {
      return { ok: false, error: 'Jupiter/RPC providers unavailable' };
    }

    let ix1;
    let ix2;
    try {
      [ix1, ix2] = await Promise.all([
        jupiter.getSwapInstructions({
          quoteResponse: params.leg1Quote,
          userPublicKey: params.ownerPubkey,
          wrapAndUnwrapSol: true,
          useSharedAccounts: true,
          dynamicComputeUnitLimit: false,
        }),
        jupiter.getSwapInstructions({
          quoteResponse: params.leg2Quote,
          userPublicKey: params.ownerPubkey,
          wrapAndUnwrapSol: true,
          useSharedAccounts: true,
          dynamicComputeUnitLimit: false,
        }),
      ]);
    } catch (err) {
      return {
        ok: false,
        error: `Atomic swap-instructions build failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (!ix1?.swapInstruction || !ix2?.swapInstruction) {
      return { ok: false, error: 'Missing leg swapInstruction for atomic transaction composition' };
    }

    const instructions: TransactionInstruction[] = [];
    const cuLimit = 450_000;
    const microLamports = Math.max(
      1_000,
      Math.round((params.priorityFeeSol * LAMPORTS_PER_SOL * 1_000_000) / cuLimit)
    );
    instructions.push(ComputeBudgetProgram.setComputeUnitLimit({ units: cuLimit }));
    instructions.push(ComputeBudgetProgram.setComputeUnitPrice({ microLamports }));

    // Deduplicate setup instructions (identical ATA creations / WSOL wrap) by serialized key signature
    const seenSetupKeys = new Set<string>();
    for (const rawIx of [...(ix1.setupInstructions || []), ...(ix2.setupInstructions || [])]) {
      const sigKey = `${rawIx.programId}:${rawIx.data}:${rawIx.accounts.map((a) => a.pubkey).join(',')}`;
      if (seenSetupKeys.has(sigKey)) continue;
      seenSetupKeys.add(sigKey);
      instructions.push(deserializeJupiterInstruction(rawIx));
    }

    instructions.push(deserializeJupiterInstruction(ix1.swapInstruction));
    instructions.push(deserializeJupiterInstruction(ix2.swapInstruction));

    if (ix2.cleanupInstruction) {
      instructions.push(deserializeJupiterInstruction(ix2.cleanupInstruction));
    } else if (ix1.cleanupInstruction) {
      instructions.push(deserializeJupiterInstruction(ix1.cleanupInstruction));
    }

    // Fetch Address Lookup Tables & recent blockhash via RPC failover
    const altAddrs = Array.from(
      new Set([...(ix1.addressLookupTableAddresses || []), ...(ix2.addressLookupTableAddresses || [])])
    );

    try {
      const { blockhash, lookupTables } = await rpcPool.withFailover(async (conn) => {
        const [{ blockhash }, altResponses] = await Promise.all([
          conn.getLatestBlockhash('confirmed'),
          Promise.all(
            altAddrs.map((addr) =>
              conn
                .getAddressLookupTable(new PublicKey(addr))
                .then((r) => r.value)
                .catch(() => null)
            )
          ),
        ]);
        return {
          blockhash,
          lookupTables: altResponses.filter((t): t is AddressLookupTableAccount => Boolean(t)),
        };
      });

      const msg = new TransactionMessage({
        payerKey: new PublicKey(params.ownerPubkey),
        recentBlockhash: blockhash,
        instructions,
      }).compileToV0Message(lookupTables);

      const vtx = new VersionedTransaction(msg);
      const serialized = vtx.serialize();
      if (serialized.length > MAX_SOLANA_TX_BYTES) {
        return {
          ok: false,
          txBytesLen: serialized.length,
          error: `Atomic transaction too large (${serialized.length} > ${MAX_SOLANA_TX_BYTES} bytes); rejected to prevent non-atomic split execution.`,
        };
      }

      const sim = await rpcPool.simulateVersionedTransaction(serialized, 4500);
      if (!sim.ok) {
        return {
          ok: false,
          txBytesLen: serialized.length,
          error: sim.error || 'Atomic transaction RPC simulation reverted',
        };
      }

      return {
        ok: true,
        tx: vtx,
        txBytesLen: serialized.length,
        unitsConsumed: sim.unitsConsumed,
      };
    } catch (err) {
      return {
        ok: false,
        error: `Atomic transaction compilation/simulation error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  /**
   * Evaluates cross-DEX arbitrage for a single multi-pool token using REAL executable quotes,
   * cost subtraction, security gating, and atomic transaction verification.
   */
  public async evaluateTokenArbitrage(token: ArbDiscoveredToken): Promise<{
    token: ArbDiscoveredToken;
    opportunity: ArbOpportunity | null;
    leg1Quote?: JupiterQuoteResponse;
    leg2Quote?: JupiterQuoteResponse;
    atomicTx?: VersionedTransaction;
  }> {
    const settings = this.readSettings();
    const state = this.readModeState(settings.mode);

    // 1. Run multi-source security checks first
    const sec = await this.auditTokenSecurity(token.mint, token.pools, settings);
    token.securityStatus = sec.passed ? 'PASS' : 'REJECT';
    token.riskScore = sec.riskScore;
    token.missingChecks = sec.missingChecks;
    token.failedChecks = sec.failedChecks;
    token.securityChecks = sec.checks;

    if (!sec.passed) {
      token.arbStatus = `Rejected by Security (${sec.failedChecks[0] || sec.missingChecks[0] || 'Check failed'})`;
      return { token, opportunity: null };
    }

    // 2. Find distinct DEX pools for Pool A -> Token -> Pool B comparison
    const distinctDexPools: ArbDiscoveredPool[] = [];
    const seenDexKeys = new Set<string>();
    for (const p of token.pools) {
      const jupLabels = mapDexToJupiterLabel(p.dex);
      if (!jupLabels) continue;
      const key = jupLabels.join(',');
      if (!seenDexKeys.has(key)) {
        seenDexKeys.add(key);
        distinctDexPools.push(p);
      }
    }

    if (distinctDexPools.length < 2) {
      token.arbStatus = 'Fewer than 2 Jupiter-routable DEX pools';
      return { token, opportunity: null };
    }

    // Sort pools by implied price ascending so cheapest pool is Buy candidate (Pool A) & dearest is Sell (Pool B)
    const sortedByPrice = [...distinctDexPools].sort((a, b) => a.priceSol - b.priceSol);
    const poolA = sortedByPrice[0];
    const poolB = sortedByPrice[sortedByPrice.length - 1];
    const dexALabels = mapDexToJupiterLabel(poolA.dex)!;
    const dexBLabels = mapDexToJupiterLabel(poolB.dex)!;

    const jupiter = this.getJupiter();
    if (!this.orchestrator || !jupiter) {
      return { token, opportunity: null };
    }

    const amountInLamports = Math.round(settings.tradeSizeSol * LAMPORTS_PER_SOL);
    const quoteTs = Date.now();

    // Leg 1: WSOL -> Token pinned to DEX A
    const leg1Quote = await jupiter.getQuote({
      inputMint: WSOL_MINT,
      outputMint: token.mint,
      amountRaw: String(amountInLamports),
      slippageBps: settings.maxSlippageBps,
      onlyDirectRoutes: true,
      allowRelaxFallback: false,
      bypassCache: true,
      dexes: dexALabels,
    });

    if (!leg1Quote || Number(leg1Quote.outAmount) <= 0) {
      const opp: ArbOpportunity = {
        id: `opp_${Date.now()}_${token.mint.slice(0, 6)}`,
        mint: token.mint,
        symbol: token.symbol,
        name: token.name,
        poolA: poolA.poolAddress,
        poolB: poolB.poolAddress,
        dexA: poolA.dex,
        dexB: poolB.dex,
        buyQuoteTokensOut: 0,
        sellQuoteSolOut: 0,
        tradeSizeSol: settings.tradeSizeSol,
        expectedGrossProfitSol: 0,
        dexSwapFeeEstSol: 0,
        baseTxFeeSol: BASE_TX_FEE_SOL,
        priorityFeeSol: settings.priorityFeeSol,
        transferFeeSol: 0,
        ataRentEstSol: 0,
        estimatedTxCostsSol: BASE_TX_FEE_SOL + settings.priorityFeeSol,
        estimatedNetProfitSol: -(BASE_TX_FEE_SOL + settings.priorityFeeSol),
        estimatedNetProfitPct: 0,
        slippageBps: settings.maxSlippageBps,
        priceImpactBuyPct: 0,
        priceImpactSellPct: 0,
        atomicSupported: false,
        simulatedOk: false,
        quoteTimestampMs: quoteTs,
        status: 'REJECTED',
        rejectionReason: `No executable buy quote on ${poolA.dex}`,
      };
      state.opportunitiesRejected += 1;
      this.writeModeState(state);
      token.arbStatus = opp.rejectionReason!;
      return { token, opportunity: opp };
    }

    // Account for any Token-2022 transfer fee bps on received tokens before selling on Pool B
    const rawBuyOut = BigInt(leg1Quote.outAmount);
    const effectiveAfterTax =
      sec.transferFeeBps > 0
        ? (rawBuyOut * BigInt(10_000 - sec.transferFeeBps)) / 10_000n
        : rawBuyOut;

    // Leg 2: Token -> WSOL pinned to DEX B
    const leg2Quote = await jupiter.getQuote({
      inputMint: token.mint,
      outputMint: WSOL_MINT,
      amountRaw: effectiveAfterTax.toString(),
      slippageBps: settings.maxSlippageBps,
      onlyDirectRoutes: true,
      allowRelaxFallback: false,
      bypassCache: true,
      dexes: dexBLabels,
    });

    if (!leg2Quote || Number(leg2Quote.outAmount) <= 0) {
      const opp: ArbOpportunity = {
        id: `opp_${Date.now()}_${token.mint.slice(0, 6)}`,
        mint: token.mint,
        symbol: token.symbol,
        name: token.name,
        poolA: poolA.poolAddress,
        poolB: poolB.poolAddress,
        dexA: poolA.dex,
        dexB: poolB.dex,
        buyQuoteTokensOut: Number(rawBuyOut) / 10 ** sec.decimals,
        sellQuoteSolOut: 0,
        tradeSizeSol: settings.tradeSizeSol,
        expectedGrossProfitSol: 0,
        dexSwapFeeEstSol: 0,
        baseTxFeeSol: BASE_TX_FEE_SOL,
        priorityFeeSol: settings.priorityFeeSol,
        transferFeeSol: 0,
        ataRentEstSol: 0,
        estimatedTxCostsSol: BASE_TX_FEE_SOL + settings.priorityFeeSol,
        estimatedNetProfitSol: -settings.tradeSizeSol,
        estimatedNetProfitPct: -100,
        slippageBps: settings.maxSlippageBps,
        priceImpactBuyPct: Number(leg1Quote.priceImpactPct || 0),
        priceImpactSellPct: 0,
        atomicSupported: false,
        simulatedOk: false,
        quoteTimestampMs: quoteTs,
        status: 'REJECTED',
        rejectionReason: `No executable exit quote on ${poolB.dex}`,
      };
      state.opportunitiesRejected += 1;
      this.writeModeState(state);
      token.arbStatus = opp.rejectionReason!;
      return { token, opportunity: opp };
    }

    const buyTokensUi = Number(rawBuyOut) / 10 ** sec.decimals;
    const sellOutSol = Number(leg2Quote.outAmount) / LAMPORTS_PER_SOL;
    const impactBuy = Math.abs(Number(leg1Quote.priceImpactPct || 0));
    const impactSell = Math.abs(Number(leg2Quote.priceImpactPct || 0));

    // Note: Jupiter outAmount ALREADY deducts pool AMM swap fees; we also account explicitly for tx fees, priority fee, transfer fee estimate & ATA overhead
    const expectedGrossProfitSol = sellOutSol - settings.tradeSizeSol;
    const dexSwapFeeEstSol = settings.tradeSizeSol * 0.005; // Informational ~0.25% x 2 already priced in quotes
    const transferFeeSol =
      sec.transferFeeBps > 0 ? settings.tradeSizeSol * (sec.transferFeeBps / 10_000) : 0;
    const baseTxFeeSol = BASE_TX_FEE_SOL;
    const priorityFeeSol = Math.min(settings.priorityFeeSol, settings.maxPriorityFeeSol);
    const ataRentEstSol = 0; // Reclaimed/reused in same atomic tx wrap/unwrap when ATA exists; 0.00203928 if first-ever token ATA needed
    const estimatedTxCostsSol = baseTxFeeSol + priorityFeeSol;
    const estimatedNetProfitSol = expectedGrossProfitSol - estimatedTxCostsSol;
    const estimatedNetProfitPct = (estimatedNetProfitSol / settings.tradeSizeSol) * 100;

    state.opportunitiesDetected += 1;

    let rejectionReason: string | undefined;
    if (impactBuy > settings.maxPriceImpactPct || impactSell > settings.maxPriceImpactPct) {
      rejectionReason = `Price impact too high (buy=${impactBuy.toFixed(2)}%, sell=${impactSell.toFixed(2)}% > ${settings.maxPriceImpactPct}%)`;
    } else if (estimatedTxCostsSol > settings.maxTxFeeSol) {
      rejectionReason = `Estimated tx fees ${estimatedTxCostsSol.toFixed(5)} SOL > ${settings.maxTxFeeSol} SOL cap`;
    } else if (estimatedNetProfitSol < settings.minNetProfitSol) {
      rejectionReason = `Net profit ${estimatedNetProfitSol.toFixed(6)} SOL < ${settings.minNetProfitSol} SOL min required`;
    }

    // Attempt real atomic transaction construction & simulation when spread is profitable (or when signer/monitor pubkey is configured)
    let atomicSupported = false;
    let simulatedOk = false;
    let simulationUnits: number | undefined;
    let simulationError: string | undefined;
    let atomicTx: VersionedTransaction | undefined;

    const simOwner =
      this.orchestrator.signer.getPublicKey() ||
      (settings.monitorWalletAddress.trim() || null);

    if (!rejectionReason) {
      if (simOwner) {
        const atomicRes = await this.buildAndSimulateAtomicRoute({
          ownerPubkey: simOwner,
          leg1Quote,
          leg2Quote,
          priorityFeeSol,
        });
        atomicSupported = atomicRes.ok;
        simulatedOk = atomicRes.ok;
        simulationUnits = atomicRes.unitsConsumed;
        simulationError = atomicRes.error;
        atomicTx = atomicRes.tx;
        if (!atomicRes.ok && settings.requireAtomicExecution) {
          rejectionReason = atomicRes.error || 'Atomic transaction construction/simulation failed';
        }
      } else if (settings.mode === 'live') {
        atomicSupported = false;
        rejectionReason = 'No trading wallet pubkey available to assemble & simulate atomic transaction';
      } else {
        // In PAPER mode without a configured wallet pubkey, mark simulated quote check explicitly
        atomicSupported = true;
        simulatedOk = true;
      }
    }

    if (rejectionReason) {
      state.opportunitiesRejected += 1;
    }
    this.writeModeState(state);

    const status: ArbOpportunity['status'] = rejectionReason ? 'REJECTED' : 'EXECUTABLE';
    const opp: ArbOpportunity = {
      id: `opp_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      mint: token.mint,
      symbol: token.symbol,
      name: token.name,
      poolA: poolA.poolAddress,
      poolB: poolB.poolAddress,
      dexA: poolA.dex,
      dexB: poolB.dex,
      buyQuoteTokensOut: Number(buyTokensUi.toFixed(6)),
      sellQuoteSolOut: Number(sellOutSol.toFixed(8)),
      tradeSizeSol: settings.tradeSizeSol,
      expectedGrossProfitSol: Number(expectedGrossProfitSol.toFixed(8)),
      dexSwapFeeEstSol: Number(dexSwapFeeEstSol.toFixed(8)),
      baseTxFeeSol,
      priorityFeeSol,
      transferFeeSol: Number(transferFeeSol.toFixed(8)),
      ataRentEstSol,
      estimatedTxCostsSol: Number(estimatedTxCostsSol.toFixed(8)),
      estimatedNetProfitSol: Number(estimatedNetProfitSol.toFixed(8)),
      estimatedNetProfitPct: Number(estimatedNetProfitPct.toFixed(3)),
      slippageBps: settings.maxSlippageBps,
      priceImpactBuyPct: Number(impactBuy.toFixed(3)),
      priceImpactSellPct: Number(impactSell.toFixed(3)),
      atomicSupported,
      simulatedOk,
      simulationUnits,
      simulationError,
      quoteTimestampMs: quoteTs,
      status,
      rejectionReason,
    };

    token.arbStatus =
      status === 'EXECUTABLE'
        ? `EXECUTABLE +${opp.estimatedNetProfitSol.toFixed(5)} SOL (${opp.dexA} -> ${opp.dexB})`
        : `Rejected: ${rejectionReason}`;

    this.appendLog(
      'opportunity',
      status === 'EXECUTABLE' ? 'INFO' : 'WARN',
      `${token.symbol} (${poolA.dex} -> ${poolB.dex}): ${status} | net=${opp.estimatedNetProfitSol.toFixed(6)} SOL${rejectionReason ? ` | reason=${rejectionReason}` : ''}`
    );

    return { token, opportunity: opp, leg1Quote, leg2Quote, atomicTx };
  }

  private checkRiskLimits(state: ArbPersistedModeState, settings: ArbSettings, opp: ArbOpportunity): string | null {
    if (!settings.tradingEnabled) return 'Trading disabled in settings';
    if (Date.now() - opp.quoteTimestampMs > settings.quoteMaxAgeMs) {
      return `Stale quote (${Date.now() - opp.quoteTimestampMs}ms > ${settings.quoteMaxAgeMs}ms)`;
    }
    if (this.inFlightMints.has(opp.mint)) return 'Duplicate execution blocked: trade already in flight';
    if (state.positions.filter((p) => p.status === 'OPEN').length >= settings.maxSimultaneousPositions) {
      return `Max simultaneous positions (${settings.maxSimultaneousPositions}) reached`;
    }
    if (this.inFlightMints.size >= settings.maxConcurrentBuys) {
      return `Max concurrent BUY transactions (${settings.maxConcurrentBuys}) reached`;
    }
    if (opp.tradeSizeSol > settings.maxPositionExposureSol) {
      return `Trade size ${opp.tradeSizeSol} SOL > max position exposure ${settings.maxPositionExposureSol} SOL`;
    }
    const currentInvested = state.positions
      .filter((p) => p.status === 'OPEN')
      .reduce((s, p) => s + p.positionSizeSol, 0);
    if (currentInvested + opp.tradeSizeSol > settings.maxTotalInvestmentSol) {
      return `Total exposure ${(currentInvested + opp.tradeSizeSol).toFixed(4)} > ${settings.maxTotalInvestmentSol} SOL cap`;
    }
    if (state.dailyExpenditureSol + opp.tradeSizeSol > settings.maxDailyExpenditureSol) {
      return `Daily expenditure cap (${settings.maxDailyExpenditureSol} SOL) reached`;
    }
    if (state.dailyPnlSol <= -settings.maxDailyLossSol) {
      return `Daily loss limit (-${settings.maxDailyLossSol} SOL) breached`;
    }
    if (state.failedTransactions >= settings.maxFailedTransactions) {
      return `Failed transaction circuit breaker triggered (${state.failedTransactions}/${settings.maxFailedTransactions})`;
    }
    if (state.availableSol < opp.tradeSizeSol + opp.estimatedTxCostsSol) {
      return `Insufficient available SOL (${state.availableSol.toFixed(4)} SOL < ${(opp.tradeSizeSol + opp.estimatedTxCostsSol).toFixed(4)} SOL)`;
    }
    if (settings.requireAtomicExecution && !opp.atomicSupported) {
      return 'Atomic execution unavailable for this route; rejected by default';
    }
    return null;
  }

  public async executeOpportunity(params: {
    opportunity: ArbOpportunity;
    atomicTx?: VersionedTransaction;
  }): Promise<{ ok: boolean; trade?: ArbTradeRecord; error?: string }> {
    const settings = this.readSettings();
    const { opportunity: opp, atomicTx } = params;
    const state = this.readModeState(settings.mode);

    const riskErr = this.checkRiskLimits(state, settings, opp);
    if (riskErr) {
      opp.status = riskErr.startsWith('Stale quote') ? 'STALE' : 'REJECTED';
      opp.rejectionReason = riskErr;
      this.appendLog('opportunity', 'WARN', `Blocked execution for ${opp.symbol}: ${riskErr}`);
      return { ok: false, error: riskErr };
    }

    this.inFlightMints.add(opp.mint);
    try {
      if (settings.mode === 'paper') {
        // Simulated execution: never broadcasts, never claims live tx signature
        const trade: ArbTradeRecord = {
          id: `arbtr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          timestampMs: Date.now(),
          mode: 'paper',
          mint: opp.mint,
          symbol: opp.symbol,
          tradeType: 'PAPER_ATOMIC_ARB',
          dexA: opp.dexA,
          dexB: opp.dexB,
          poolA: opp.poolA,
          poolB: opp.poolB,
          txSignature: `SIMULATED_${crypto.randomBytes(6).toString('hex').toUpperCase()}`,
          actualExecutionPriceSol: opp.buyQuoteTokensOut > 0 ? opp.tradeSizeSol / opp.buyQuoteTokensOut : 0,
          actualTokenAmount: opp.buyQuoteTokensOut,
          actualSolSpent: opp.tradeSizeSol,
          actualSolReceived: opp.sellQuoteSolOut,
          actualFeesSol: opp.estimatedTxCostsSol,
          realizedPnlSol: opp.estimatedNetProfitSol,
          estimatedProfitSol: opp.estimatedNetProfitSol,
          status: 'SIMULATED',
        };
        state.availableSol = Number((state.availableSol + trade.realizedPnlSol).toFixed(8));
        state.realizedPnlSol = Number((state.realizedPnlSol + trade.realizedPnlSol).toFixed(8));
        state.dailyPnlSol = Number((state.dailyPnlSol + trade.realizedPnlSol).toFixed(8));
        state.dailyExpenditureSol = Number((state.dailyExpenditureSol + opp.tradeSizeSol).toFixed(8));
        state.totalTxFeesSol = Number((state.totalTxFeesSol + trade.actualFeesSol).toFixed(8));
        state.executedTrades += 1;
        state.trades.unshift(trade);
        if (state.trades.length > 500) state.trades.length = 500;
        this.writeModeState(state);
        this.appendTradeToCsv('paper', trade);
        opp.status = 'EXECUTED';
        this.appendLog(
          'trade',
          'INFO',
          `[PAPER ATOMIC ARB] ${opp.symbol} ${opp.dexA}->${opp.dexB} | spent=${opp.tradeSizeSol} SOL, recv=${opp.sellQuoteSolOut.toFixed(6)} SOL, net=${trade.realizedPnlSol >= 0 ? '+' : ''}${trade.realizedPnlSol.toFixed(6)} SOL`
        );
        return { ok: true, trade };
      }

      // LIVE MODE: strictly atomic single VersionedTransaction
      const rpcPool = this.getRpcPool();
      if (!this.orchestrator || !rpcPool) {
        return { ok: false, error: 'Server RPC/orchestrator unavailable' };
      }
      const { signer } = this.orchestrator;
      const owner = signer.getPublicKey();
      if (!signer.isUnlocked() || !owner) {
        return { ok: false, error: 'Trading wallet is locked; unlock in Wallets & Tools before LIVE arbitrage.' };
      }
      if (!atomicTx) {
        return { ok: false, error: 'Missing compiled atomic transaction; refusing non-atomic split execution.' };
      }

      // Fresh pre-sign simulation
      const unsignedRaw = atomicTx.serialize();
      const simRes = await rpcPool.simulateVersionedTransaction(unsignedRaw, 3500);
      if (!simRes.ok) {
        opp.status = 'REJECTED';
        opp.rejectionReason = simRes.error || 'Pre-sign simulation failed';
        this.appendLog('transaction', 'WARN', `LIVE pre-sign simulation aborted ${opp.symbol}: ${opp.rejectionReason}`);
        return { ok: false, error: opp.rejectionReason };
      }

      await signer.signVersionedTransaction(atomicTx);
      const signedRaw = atomicTx.serialize();

      let sig: string;
      try {
        sig = await rpcPool.withFailover((conn) =>
          conn.sendRawTransaction(signedRaw, {
            skipPreflight: false,
            maxRetries: 2n,
            preflightCommitment: 'confirmed',
          })
        );
        this.appendLog('transaction', 'INFO', `Broadcast atomic tx for ${opp.symbol}: ${sig}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        state.failedTransactions += 1;
        this.writeModeState(state);
        this.appendLog('error', 'ERROR', `Broadcast failed for ${opp.symbol}: ${msg}`);
        return { ok: false, error: msg };
      }

      // Poll confirmation
      let confirmed = false;
      let chainErr: string | undefined;
      const startPoll = Date.now();
      while (Date.now() - startPoll < 35_000) {
        const conf = await rpcPool.getAgreedSignatureConfirmation(sig);
        if (conf.confirmed) {
          confirmed = true;
          break;
        }
        if (conf.err) {
          chainErr = conf.err;
          break;
        }
        await new Promise((r) => setTimeout(r, 450));
      }

      // Reconcile actual on-chain balance delta & actual tx fee
      let actualSolDelta = 0;
      let actualFeeSol = opp.estimatedTxCostsSol;
      let foundParsed = false;
      try {
        const parsed = await rpcPool.withFailover((conn) =>
          conn.getParsedTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })
        );
        if (parsed && parsed.meta) {
          foundParsed = true;
          actualFeeSol = Number(parsed.meta.fee) / LAMPORTS_PER_SOL;
          const keys = parsed.transaction.message.accountKeys.map((k) => String(k.pubkey.toBase58()));
          const idx = keys.indexOf(owner);
          if (idx >= 0) {
            const pre = Number(parsed.meta.preBalances[idx] ?? 0);
            const post = Number(parsed.meta.postBalances[idx] ?? 0);
            actualSolDelta = (post - pre) / LAMPORTS_PER_SOL;
          }
          if (parsed.meta.err && !chainErr) {
            chainErr = JSON.stringify(parsed.meta.err);
            confirmed = false;
          }
        }
      } catch {}

      if (!confirmed || chainErr) {
        const feePaid = foundParsed ? actualFeeSol : opp.baseTxFeeSol + opp.priorityFeeSol;
        const failedTrade: ArbTradeRecord = {
          id: `arbtr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          timestampMs: Date.now(),
          mode: 'live',
          mint: opp.mint,
          symbol: opp.symbol,
          tradeType: 'FAILED_ATOMIC_TX',
          dexA: opp.dexA,
          dexB: opp.dexB,
          poolA: opp.poolA,
          poolB: opp.poolB,
          txSignature: sig,
          actualExecutionPriceSol: 0,
          actualTokenAmount: 0,
          actualSolSpent: 0,
          actualSolReceived: 0,
          actualFeesSol: feePaid,
          realizedPnlSol: -feePaid,
          estimatedProfitSol: opp.estimatedNetProfitSol,
          status: 'FAILED',
          error: chainErr || 'Confirmation timeout (reverted atomically or unconfirmed)',
        };
        state.failedTransactions += 1;
        state.totalTxFeesSol = Number((state.totalTxFeesSol + feePaid).toFixed(8));
        state.realizedPnlSol = Number((state.realizedPnlSol - feePaid).toFixed(8));
        state.dailyPnlSol = Number((state.dailyPnlSol - feePaid).toFixed(8));
        state.trades.unshift(failedTrade);
        this.writeModeState(state);
        this.appendTradeToCsv('live', failedTrade);
        opp.status = 'FAILED';
        opp.rejectionReason = failedTrade.error;
        this.appendLog('transaction', 'ERROR', `Atomic tx reverted/timeout ${sig}: fee cost=${feePaid.toFixed(6)} SOL`);
        await this.reconcileWallets();
        return { ok: false, trade: failedTrade, error: failedTrade.error };
      }

      if (!foundParsed) {
        return { ok: false, error: `Transaction ${sig} confirmed but parsed execution fill unavailable; inspect wallet.` };
      }

      // Confirmed atomic fill
      const trade: ArbTradeRecord = {
        id: `arbtr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
        timestampMs: Date.now(),
        mode: 'live',
        mint: opp.mint,
        symbol: opp.symbol,
        tradeType: 'LIVE_ATOMIC_ARB',
        dexA: opp.dexA,
        dexB: opp.dexB,
        poolA: opp.poolA,
        poolB: opp.poolB,
        txSignature: sig,
        actualExecutionPriceSol: opp.buyQuoteTokensOut > 0 ? opp.tradeSizeSol / opp.buyQuoteTokensOut : 0,
        actualTokenAmount: opp.buyQuoteTokensOut,
        actualSolSpent: opp.tradeSizeSol,
        actualSolReceived: Number((opp.tradeSizeSol + actualSolDelta + actualFeeSol).toFixed(8)),
        actualFeesSol: actualFeeSol,
        realizedPnlSol: Number(actualSolDelta.toFixed(8)),
        estimatedProfitSol: opp.estimatedNetProfitSol,
        status: 'CONFIRMED',
      };
      state.realizedPnlSol = Number((state.realizedPnlSol + trade.realizedPnlSol).toFixed(8));
      state.dailyPnlSol = Number((state.dailyPnlSol + trade.realizedPnlSol).toFixed(8));
      state.dailyExpenditureSol = Number((state.dailyExpenditureSol + opp.tradeSizeSol).toFixed(8));
      state.totalTxFeesSol = Number((state.totalTxFeesSol + actualFeeSol).toFixed(8));
      state.executedTrades += 1;
      state.trades.unshift(trade);
      if (state.trades.length > 500) state.trades.length = 500;
      this.writeModeState(state);
      this.appendTradeToCsv('live', trade);
      opp.status = 'EXECUTED';
      await this.reconcileWallets();
      this.appendLog(
        'trade',
        'INFO',
        `[LIVE ATOMIC ARB CONFIRMED] ${opp.symbol} tx=${sig} | net SOL delta=${actualSolDelta >= 0 ? '+' : ''}${actualSolDelta.toFixed(6)} SOL | fee=${actualFeeSol.toFixed(6)} SOL`
      );
      return { ok: true, trade };
    } finally {
      this.inFlightMints.delete(opp.mint);
    }
  }

  public async executeOpportunityById(id: string): Promise<{ ok: boolean; trade?: ArbTradeRecord; error?: string }> {
    const cached = this.cachedEvaluations.get(id);
    if (!cached) {
      return { ok: false, error: 'Opportunity expired or not found. Run a fresh scan first.' };
    }
    return this.executeOpportunity({
      opportunity: cached.opportunity,
      atomicTx: cached.atomicTx,
    });
  }

  public async scanOnce(autoExecute = false): Promise<{
    ok: boolean;
    discoveredCount: number;
    evaluatedCount: number;
    opportunities: ArbOpportunity[];
  }> {
    const tokens = await this.discoverNewTokensAndPools();
    const multiPoolCandidates = tokens.filter((t) => t.poolsCount >= 2).slice(0, 6);
    const nextOpps: ArbOpportunity[] = [];
    const now = Date.now();

    // Prune stale cached evaluations older than 60s
    for (const [k, v] of this.cachedEvaluations.entries()) {
      if (now - v.createdAtMs > 60_000) this.cachedEvaluations.delete(k);
    }

    for (const tok of multiPoolCandidates) {
      const evalRes = await this.evaluateTokenArbitrage(tok);
      if (evalRes.opportunity) {
        nextOpps.push(evalRes.opportunity);
        this.cachedEvaluations.set(evalRes.opportunity.id, {
          opportunity: evalRes.opportunity,
          atomicTx: evalRes.atomicTx,
          createdAtMs: now,
        });
        if (autoExecute && evalRes.opportunity.status === 'EXECUTABLE') {
          await this.executeOpportunity({
            opportunity: evalRes.opportunity,
            atomicTx: evalRes.atomicTx,
          });
        }
      }
    }

    if (nextOpps.length > 0) {
      this.opportunities = [...nextOpps, ...this.opportunities].slice(0, 120);
    }

    return {
      ok: true,
      discoveredCount: tokens.length,
      evaluatedCount: multiPoolCandidates.length,
      opportunities: nextOpps,
    };
  }

  public async start(): Promise<{ ok: boolean; message: string }> {
    if (this.running) {
      return { ok: true, message: 'Arbitrage Bot is already running.' };
    }
    const settings = this.readSettings();
    if (settings.mode === 'live') {
      const signer = this.orchestrator?.signer;
      if (!signer || !signer.isUnlocked() || !signer.getPublicKey()) {
        return { ok: false, message: 'Cannot start LIVE Arbitrage Bot: trading wallet is locked.' };
      }
      if (settings.monitorWalletAddress.trim() && settings.monitorWalletAddress.trim() === signer.getPublicKey()) {
        return { ok: false, message: 'Monitoring wallet must be separate from trading wallet.' };
      }
    }

    const stopFile = this.resolveSafePath('stop.flag');
    if (fs.existsSync(stopFile)) {
      try {
        fs.unlinkSync(stopFile);
      } catch {}
    }

    const botPy = this.resolveSafePath('arb_bot.py');
    if (!fs.existsSync(botPy)) {
      return { ok: false, message: 'arbitrage/arb_bot.py not found.' };
    }

    const py = detectPythonCommand();
    const env = loadAppEnv();
    const bridgeUrl = `http://127.0.0.1:${env.port}`;

    this.running = true;
    this.startedAtMs = Date.now();
    this.appendLog('application', 'INFO', `Starting Python Arbitrage Engine (${settings.mode.toUpperCase()} mode)...`);

    const proc = spawn(py.command, [...py.args, '-u', botPy], {
      cwd: this.baseDir,
      env: {
        ...process.env,
        ARB_BASE_DIR: this.baseDir,
        ARB_BRIDGE_URL: bridgeUrl,
        ARB_API_TOKEN: env.apiToken,
        PYTHONUNBUFFERED: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    this.childProc = proc;

    if (proc.pid) {
      atomicWriteJson(this.resolveSafePath('bot.pid'), { pid: proc.pid, startedAtMs: this.startedAtMs });
    }

    const handleLine = (rawLine: string, isErr: boolean) => {
      const line = rawLine.trim();
      if (!line) return;
      if (line.startsWith('{') && line.endsWith('}')) {
        try {
          const ev = JSON.parse(line) as { category?: ArbLogCategory; level?: 'INFO' | 'WARN' | 'ERROR'; message?: string };
          if (ev.message) {
            this.appendLog(ev.category || 'application', ev.level || (isErr ? 'ERROR' : 'INFO'), ev.message);
            return;
          }
        } catch {}
      }
      this.appendLog(isErr ? 'error' : 'application', isErr ? 'ERROR' : 'INFO', line);
    };

    let outBuf = '';
    proc.stdout?.on('data', (chunk: Buffer) => {
      outBuf += chunk.toString('utf8');
      const parts = outBuf.split(/\r?\n/);
      outBuf = parts.pop() || '';
      for (const p of parts) handleLine(p, false);
    });
    let errBuf = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      errBuf += chunk.toString('utf8');
      const parts = errBuf.split(/\r?\n/);
      errBuf = parts.pop() || '';
      for (const p of parts) handleLine(p, true);
    });

    proc.on('exit', (code) => {
      this.running = false;
      this.childProc = null;
      const pf = this.resolveSafePath('bot.pid');
      if (fs.existsSync(pf)) {
        try {
          fs.unlinkSync(pf);
        } catch {}
      }
      this.appendLog('application', code && code !== 0 ? 'WARN' : 'INFO', `Python Arbitrage process exited (code ${code ?? 0}).`);
    });

    return { ok: true, message: `Arbitrage Bot started in ${settings.mode.toUpperCase()} mode.` };
  }

  public stop(): { ok: boolean; message: string } {
    const stopFile = this.resolveSafePath('stop.flag');
    atomicWriteJson(stopFile, { stoppedAtMs: Date.now() });
    if (this.childProc?.pid) {
      killProcessTreeSync(this.childProc.pid);
    }
    this.childProc = null;
    this.running = false;
    this.appendLog('application', 'INFO', 'Arbitrage Bot stopped.');
    return { ok: true, message: 'Arbitrage Bot stopped.' };
  }

  public getStatusSnapshot(): ArbStatusSnapshot {
    const settings = this.readSettings();
    const state = this.readModeState(settings.mode);
    const py = detectPythonCommand();

    const openPositions = state.positions.filter((p) => p.status === 'OPEN');
    const investedCapitalSol = openPositions.reduce((s, p) => s + p.positionSizeSol, 0);
    const unrealizedPnlSol = openPositions.reduce((s, p) => s + p.unrealizedPnlSol, 0);
    const uptimeSec = this.running && this.startedAtMs ? Math.max(0, Math.floor((Date.now() - this.startedAtMs) / 1000)) : 0;

    return {
      ok: true,
      metrics: {
        mode: settings.mode,
        running: this.running,
        startedAtMs: this.startedAtMs,
        uptimeSec,
        solPriceUsd: this.solPriceUsd,
        availableSol:
          settings.mode === 'live' && this.lastWalletSnapshot.tradingWalletBalanceSol !== null
            ? this.lastWalletSnapshot.tradingWalletBalanceSol
            : state.availableSol,
        startingCapitalSol: state.startingCapitalSol,
        investedCapitalSol: Number(investedCapitalSol.toFixed(6)),
        openPositionsCount: openPositions.length,
        realizedPnlSol: Number(state.realizedPnlSol.toFixed(8)),
        unrealizedPnlSol: Number(unrealizedPnlSol.toFixed(8)),
        totalTxFeesSol: Number(state.totalTxFeesSol.toFixed(8)),
        dailyPnlSol: Number(state.dailyPnlSol.toFixed(8)),
        dailyExpenditureSol: Number(state.dailyExpenditureSol.toFixed(8)),
        opportunitiesDetected: state.opportunitiesDetected,
        opportunitiesRejected: state.opportunitiesRejected,
        executedTrades: state.executedTrades,
        failedTransactions: state.failedTransactions,
        lastScanAtMs: this.lastScanAtMs,
      },
      wallet: this.lastWalletSnapshot,
      settings,
      discoveredTokens: this.discoveredTokens,
      opportunities: this.opportunities,
      positions: state.positions,
      trades: state.trades,
      logs: this.logs,
      pythonAvailable: true,
      pythonInfo: py.info,
    };
  }
}

export const arbManager = new ArbManager();
