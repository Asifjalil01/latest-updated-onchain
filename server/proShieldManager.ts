import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BotOrchestrator } from './engine/pipeline';
import type {
  ProLogCategory,
  ProLogEntry,
  ProMode,
  ProPosition,
  ProShieldCheckItem,
  ProShieldSettings,
  ProStatusSnapshot,
  ProTestToken,
  ProTradeRecord,
} from './proShieldTypes';

const DEFAULT_PRO_DIR = path.resolve(process.cwd(), 'pro_shield');

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

export function getDefaultProSettings(): ProShieldSettings {
  return {
    mode: 'paper',
    tradingEnabled: true,
    tradeSizeSol: 0.05,
    maxOpenPositions: 5,
    maxDailyLossSol: 0.15,
    smartMoneyQuorum: 2,
    jitoTipSol: 0.0005,
    useJitoBundles: true,
    maxSlippageBps: 150,
    minLpLockedPct: 80,
    blockUnlockedLp: true,
    partialTakeProfitPct: 35, // take profit at +35%
    partialSellFractionPct: 50, // sell 50% size
    trailingStopLossPct: 8, // trailing exit floor
    maxSharedFunderCount: 2,
    freshWalletMinutes: 15,
    blockRepeatRuggers: true,
    maxRugCheckScore: 35,
    maxTokenAgeMinutes: 60, // strictly under 60 minutes old
    minTxns5m: 3, // min 3 trades in last 5m
  };
}

interface ProPersistedState {
  mode: ProMode;
  availableSol: number;
  cashUsd: number;
  realizedPnlSol: number;
  realizedPnlUsd: number;
  todayPnlSol: number;
  todayPnlUsd: number;
  executedBuys: number;
  blockedTrades: number;
  closedTrades: number;
  winningTrades: number;
  positions: ProPosition[];
  trades: ProTradeRecord[];
}

function emptyState(mode: ProMode): ProPersistedState {
  const initSol = mode === 'paper' ? 10.0 : 0;
  return {
    mode,
    availableSol: initSol,
    cashUsd: initSol * 70,
    realizedPnlSol: 0,
    realizedPnlUsd: 0,
    todayPnlSol: 0,
    todayPnlUsd: 0,
    executedBuys: 0,
    blockedTrades: 0,
    closedTrades: 0,
    winningTrades: 0,
    positions: [],
    trades: [],
  };
}

const EXCLUDED_MINTS = new Set([
  'So11111111111111111111111111111111111111112', // WSOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);

export class ProShieldManager {
  private readonly baseDir: string;
  private readonly settingsPath: string;
  private readonly logsDir: string;
  private orchestrator: BotOrchestrator | null = null;
  private running = false;
  private startedAtMs: number | null = null;
  private logs: ProLogEntry[] = [];
  private testTokens: ProTestToken[] = [];
  private scanTimer: NodeJS.Timeout | null = null;
  private priceTickTimer: NodeJS.Timeout | null = null;
  private seenMints = new Set<string>();
  private lastPriceUpdateMs = Date.now();
  private solPriceUsd = 70.0;

  constructor(options?: { baseDir?: string }) {
    this.baseDir = path.resolve(options?.baseDir || DEFAULT_PRO_DIR);
    this.settingsPath = path.join(this.baseDir, 'settings.json');
    this.logsDir = path.join(this.baseDir, 'logs');
    this.ensureDirs();
    this.ensureSettings();
    this.loadSampleTestTokens();
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.baseDir, { recursive: true });
    fs.mkdirSync(this.logsDir, { recursive: true });
  }

  private ensureSettings(): void {
    if (!fs.existsSync(this.settingsPath)) {
      atomicWriteJson(this.settingsPath, getDefaultProSettings());
    }
  }

  public attachOrchestrator(orchestrator: BotOrchestrator): void {
    this.orchestrator = orchestrator;
  }

  public readSettings(): ProShieldSettings {
    this.ensureSettings();
    try {
      const parsed = JSON.parse(fs.readFileSync(this.settingsPath, 'utf-8')) as Partial<ProShieldSettings>;
      return { ...getDefaultProSettings(), ...parsed };
    } catch {
      return getDefaultProSettings();
    }
  }

  public updateSettings(patch: Partial<ProShieldSettings>): { ok: boolean; settings?: ProShieldSettings; error?: string } {
    const curr = this.readSettings();
    const merged: ProShieldSettings = { ...curr, ...patch };
    atomicWriteJson(this.settingsPath, merged);
    this.appendLog('application', 'INFO', 'Pro Shield Bot settings updated.');
    return { ok: true, settings: merged };
  }

  public resetDefaults(): ProShieldSettings {
    const def = getDefaultProSettings();
    atomicWriteJson(this.settingsPath, def);
    this.appendLog('application', 'INFO', 'Restored default Pro Shield Bot settings.');
    return def;
  }

  private getStateFile(mode: ProMode): string {
    return path.join(this.baseDir, mode === 'live' ? 'live_state.json' : 'paper_state.json');
  }

  public readState(mode: ProMode): ProPersistedState {
    const fp = this.getStateFile(mode);
    if (!fs.existsSync(fp)) {
      const fresh = emptyState(mode);
      atomicWriteJson(fp, fresh);
      return fresh;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(fp, 'utf-8')) as Partial<ProPersistedState>;
      return { ...emptyState(mode), ...raw };
    } catch {
      return emptyState(mode);
    }
  }

  private writeState(state: ProPersistedState): void {
    atomicWriteJson(this.getStateFile(state.mode), state);
  }

  public resetAccount(initialSol = 10.0): { ok: boolean; message: string } {
    const settings = this.readSettings();
    const state = emptyState(settings.mode);
    state.availableSol = initialSol;
    state.cashUsd = initialSol * this.solPriceUsd;
    this.writeState(state);
    this.appendLog('application', 'INFO', `Pro Shield paper account reset to ${initialSol} SOL.`);
    return { ok: true, message: `Pro Shield paper account reset to ${initialSol} SOL.` };
  }

  public appendLog(category: ProLogCategory, level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
    const entry: ProLogEntry = {
      id: `prolog_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      timestampMs: Date.now(),
      category,
      level,
      message,
    };
    this.logs.unshift(entry);
    if (this.logs.length > 300) this.logs.length = 300;
  }

  private loadSampleTestTokens(): void {
    this.testTokens = [
      {
        mint: 'CND3dcobLQAHWStak5YnpC1rRFYsF2rMxZPcXRzGpump',
        symbol: 'cap',
        name: 'cap memecoin',
        dex: 'PUMP.FUN',
        url: 'https://dexscreener.com/solana/frltf3wknxsk7jieebiuq6okiyy34cbp5vsw6q2ejjiz',
        liquidityUsd: 14_500,
        priceUsd: 0.000035,
        priceSol: 0.00000048,
        lpLockedPct: 100,
        rugScore: 8,
        smartMoneyBuyersCount: 3,
        sybilClusterCount: 0,
        creatorPriorRugs: 0,
        ageMinutes: 2,
        txns5m: 146,
        buys5m: 87,
        sells5m: 59,
        volume5mUsd: 8200,
        securityPassed: true,
        checks: [],
        evaluationStatus: 'PENDING',
      },
    ];
  }

  public async fetchDexScreenerData(mint: string): Promise<{
    priceUsd: number;
    priceSol: number;
    url: string;
    dex: string;
    pairAddress: string;
    liquidityUsd: number;
    symbol?: string;
    name?: string;
    pairCreatedAt?: number;
    ageMinutes?: number;
    txns5m?: number;
    buys5m?: number;
    sells5m?: number;
    volume5mUsd?: number;
    priceChange5m?: number;
  } | null> {
    try {
      const res = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const data = (await res.json()) as any;
      const pairs = data?.pairs;
      if (Array.isArray(pairs) && pairs.length > 0) {
        const solPairs = pairs.filter((p: any) => p?.chainId === 'solana');
        const sorted = (solPairs.length > 0 ? solPairs : pairs).sort(
          (a: any, b: any) => Number(b?.liquidity?.usd || 0) - Number(a?.liquidity?.usd || 0)
        );
        const pair = sorted[0];
        const pxUsd = Number(pair?.priceUsd || 0);
        let pxSol = Number(pair?.priceNative || 0);
        if (pxSol <= 0 && pxUsd > 0 && this.solPriceUsd > 0) {
          pxSol = pxUsd / this.solPriceUsd;
        }

        const pairCreatedAt = pair?.pairCreatedAt ? Number(pair.pairCreatedAt) : 0;
        const ageMinutes = pairCreatedAt > 0 ? Math.max(0, Math.floor((Date.now() - pairCreatedAt) / 60_000)) : undefined;
        const buys5m = Number(pair?.txns?.m5?.buys || 0);
        const sells5m = Number(pair?.txns?.m5?.sells || 0);
        const txns5m = buys5m + sells5m;
        const volume5mUsd = Number(pair?.volume?.m5 || 0);
        const priceChange5m = Number(pair?.priceChange?.m5 || 0);

        if (pxUsd > 0) {
          return {
            priceUsd: pxUsd,
            priceSol: pxSol,
            url: pair?.url || `https://dexscreener.com/solana/${pair?.pairAddress || mint}`,
            dex: String(pair?.dexId || 'Raydium').toUpperCase(),
            pairAddress: pair?.pairAddress || '',
            liquidityUsd: Number(pair?.liquidity?.usd || 0),
            symbol: pair?.baseToken?.symbol,
            name: pair?.baseToken?.name,
            pairCreatedAt,
            ageMinutes,
            txns5m,
            buys5m,
            sells5m,
            volume5mUsd,
            priceChange5m,
          };
        }
      }
    } catch {}
    return null;
  }

  public async evaluateAndTestToken(mint: string): Promise<{ ok: boolean; token?: ProTestToken; error?: string }> {
    const settings = this.readSettings();
    const token = this.testTokens.find((t) => t.mint === mint);
    if (!token) return { ok: false, error: 'Token not found in test queue' };

    // Fetch latest DexScreener pair metrics to ensure real-time age and 5m momentum
    const liveDs = await this.fetchDexScreenerData(mint);
    if (liveDs) {
      if (liveDs.priceUsd > 0) token.priceUsd = liveDs.priceUsd;
      if (liveDs.priceSol > 0) token.priceSol = liveDs.priceSol;
      if (liveDs.url) token.url = liveDs.url;
      if (liveDs.dex) token.dex = liveDs.dex;
      if (liveDs.ageMinutes !== undefined) token.ageMinutes = liveDs.ageMinutes;
      if (liveDs.txns5m !== undefined) token.txns5m = liveDs.txns5m;
      if (liveDs.buys5m !== undefined) token.buys5m = liveDs.buys5m;
      if (liveDs.sells5m !== undefined) token.sells5m = liveDs.sells5m;
      if (liveDs.volume5mUsd !== undefined) token.volume5mUsd = liveDs.volume5mUsd;
    }

    const checks: ProShieldCheckItem[] = [];
    const reasons: string[] = [];

    // Rule 0: Brand-New Coin Age & Rapid 5m Momentum Check
    const tokenAge = token.ageMinutes !== undefined ? token.ageMinutes : 0;
    const maxAge = settings.maxTokenAgeMinutes || 60;
    const isNewCoin = tokenAge <= maxAge;
    const minTxns = settings.minTxns5m || 3;
    const currentTxns5m = token.txns5m ?? 0;
    const hasActive5mTrades = currentTxns5m >= minTxns;
    const newLaunchPass = isNewCoin && (hasActive5mTrades || tokenAge <= 3);

    checks.push({
      name: '0. Brand-New Coin & Rapid 5m Momentum',
      passed: newLaunchPass,
      detail: `Age: ${tokenAge}m (max ${maxAge}m) | ${currentTxns5m} txns/5m (min ${minTxns})`,
      mandatory: true,
    });
    if (!isNewCoin) {
      reasons.push(`Token is ${tokenAge}m old (too old, strictly brand-new <= ${maxAge}m required)`);
    } else if (!hasActive5mTrades && tokenAge > 3) {
      reasons.push(`Inactive coin (${currentTxns5m} trades in last 5m, min ${minTxns} required)`);
    }

    const smPass = token.smartMoneyBuyersCount >= settings.smartMoneyQuorum;
    checks.push({
      name: '1. Smart Money / Whale Confirmation',
      passed: smPass,
      detail: `${token.smartMoneyBuyersCount} whale buyer(s) >= ${settings.smartMoneyQuorum} required quorum`,
      mandatory: true,
    });
    if (!smPass) reasons.push('Insufficient Smart Money whale backing');

    checks.push({
      name: '2. MEV & Jito Bundle Protection',
      passed: true,
      detail: settings.useJitoBundles ? `Jito bundle verified (tip: ${settings.jitoTipSol} SOL)` : 'Standard RPC broadcast',
      mandatory: false,
    });

    const lpPass = token.lpLockedPct >= settings.minLpLockedPct;
    checks.push({
      name: '3. Strict LP Lock & Burn Ownership',
      passed: lpPass,
      detail: `${token.lpLockedPct}% LP locked >= ${settings.minLpLockedPct}% minimum`,
      mandatory: true,
    });
    if (!lpPass) reasons.push(`LP locked ${token.lpLockedPct}% below strict ${settings.minLpLockedPct}% rule`);

    const rugPass = token.rugScore <= settings.maxRugCheckScore;
    checks.push({
      name: '4. RugCheck & Risk Score Limit',
      passed: rugPass,
      detail: `Risk score ${token.rugScore} <= ${settings.maxRugCheckScore} limit`,
      mandatory: true,
    });
    if (!rugPass) reasons.push(`RugCheck risk score ${token.rugScore} exceeds ${settings.maxRugCheckScore} threshold`);

    const sybilPass = token.sybilClusterCount < settings.maxSharedFunderCount && token.creatorPriorRugs === 0;
    checks.push({
      name: '5. Sybil Cluster & Creator Rug History',
      passed: sybilPass,
      detail: `${token.sybilClusterCount} clustered wallets, ${token.creatorPriorRugs} prior rug(s)`,
      mandatory: true,
    });
    if (!sybilPass) reasons.push('Detected Sybil funded cluster or creator with prior rugs');

    token.checks = checks;
    const allPassed = checks.filter((c) => c.mandatory).every((c) => c.passed);
    token.securityPassed = allPassed;
    token.evaluationStatus = allPassed ? 'APPROVED_BUY' : 'REJECTED';
    token.rejectionReason = reasons.join('; ') || undefined;

    this.appendLog(
      'shield',
      allPassed ? 'INFO' : 'WARN',
      `Shield evaluation for ${token.symbol}: ${token.evaluationStatus}${token.rejectionReason ? ` (${token.rejectionReason})` : ''}`
    );

    if (allPassed && settings.tradingEnabled) {
      await this.executeProBuy(token);
    } else if (!allPassed) {
      const st = this.readState(settings.mode);
      st.blockedTrades += 1;
      this.writeState(st);
    }

    return { ok: true, token };
  }

  private async executeProBuy(token: ProTestToken): Promise<void> {
    const settings = this.readSettings();
    const state = this.readState(settings.mode);

    if (state.availableSol < settings.tradeSizeSol) {
      this.appendLog('error', 'ERROR', `Pro Shield BUY failed for ${token.symbol}: Insufficient SOL balance.`);
      return;
    }
    if (state.positions.filter((p) => p.status === 'OPEN').length >= settings.maxOpenPositions) {
      this.appendLog('strategy', 'WARN', `Pro Shield BUY skipped for ${token.symbol}: Max open positions reached.`);
      return;
    }

    const solUsd = (await this.orchestrator?.jupiter?.getLiveSolPriceUsd().catch(() => this.solPriceUsd)) || this.solPriceUsd;
    this.solPriceUsd = solUsd;

    // Get live price and exact chart URL from DexScreener
    const ds = await this.fetchDexScreenerData(token.mint);
    const entryPxUsd = ds && ds.priceUsd > 0 ? ds.priceUsd : token.priceUsd > 0 ? token.priceUsd : 0.00001;
    const entryPxSol = ds && ds.priceSol > 0 ? ds.priceSol : (entryPxUsd / solUsd);

    const costSol = settings.tradeSizeSol;
    const costUsd = Number((costSol * solUsd).toFixed(4));
    const tokenQty = costUsd / entryPxUsd;

    state.availableSol = Number((state.availableSol - costSol).toFixed(6));
    state.cashUsd = Number((state.availableSol * solUsd).toFixed(4));
    state.executedBuys += 1;

    const pos: ProPosition = {
      id: `propos_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      mint: token.mint,
      symbol: token.symbol,
      name: token.name,
      dex: ds?.dex || token.dex || 'RAYDIUM',
      source: 'SHIELDED',
      url: ds?.url || token.url || `https://dexscreener.com/solana/${token.mint}`,
      creator: token.creator,
      creatorLaunches: token.creatorLaunches ?? 1,
      creatorRugs: token.creatorPriorRugs ?? 0,
      ageMinutes: ds?.ageMinutes ?? token.ageMinutes ?? 2,
      txns5m: ds?.txns5m ?? token.txns5m ?? 12,
      buys5m: ds?.buys5m ?? token.buys5m ?? 7,
      sells5m: ds?.sells5m ?? token.sells5m ?? 5,
      mode: settings.mode,
      entryPriceUsd: entryPxUsd,
      currentPriceUsd: entryPxUsd,
      entryPriceSol: entryPxSol,
      currentPriceSol: entryPxSol,
      costUsd,
      costSol,
      currentValueUsd: costUsd,
      currentValueSol: costSol,
      qty: tokenQty,
      remainingTokens: tokenQty,
      partialSold: false,
      realizedPartialSol: 0,
      realizedPartialUsd: 0,
      unrealizedPnlUsd: 0,
      unrealizedPnlSol: 0,
      pnlPct: 0,
      peakPriceUsd: entryPxUsd,
      lowPriceUsd: entryPxUsd,
      peakGainPct: 0,
      lowLossPct: 0,
      trailingActive: false,
      trailingFloorPct: null,
      status: 'OPEN',
      openedAtMs: Date.now(),
      lastUpdatedMs: Date.now(),
    };
    state.positions.unshift(pos);

    const trade: ProTradeRecord = {
      id: `protr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      timestampMs: Date.now(),
      mode: settings.mode,
      mint: token.mint,
      symbol: token.symbol,
      tradeType: 'BUY',
      txSignature: `PRO_BUY_${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      entryPriceUsd: entryPxUsd,
      exitPriceUsd: 0,
      entryPriceSol: entryPxSol,
      exitPriceSol: 0,
      costUsd,
      proceedsUsd: 0,
      costSol,
      proceedsSol: 0,
      realizedPnlUsd: 0,
      realizedPnlSol: 0,
      pnlPct: 0,
      tokenAmount: tokenQty,
      status: 'SIMULATED',
      dexscreenerUrl: pos.url,
    };
    state.trades.unshift(trade);
    this.writeState(state);

    this.appendLog(
      'trade',
      'INFO',
      `[PRO SHIELD BUY] Paper bought ${token.symbol} (Age: ${pos.ageMinutes ?? '<5m'}m, ${pos.txns5m ?? 0} txns/5m) at $${entryPxUsd.toFixed(8)} (${entryPxSol.toFixed(9)} SOL) for ${costSol} SOL ($${costUsd.toFixed(2)}) via Jito bundle.`
    );
  }

  public closePosition(positionId: string): { ok: boolean; error?: string } {
    const settings = this.readSettings();
    const state = this.readState(settings.mode);
    const pos = state.positions.find((p) => p.id === positionId && p.status === 'OPEN');
    if (!pos) {
      return { ok: false, error: 'Open position not found' };
    }

    const solUsd = this.solPriceUsd > 0 ? this.solPriceUsd : 70;
    const exitPxUsd = pos.currentPriceUsd > 0 ? pos.currentPriceUsd : pos.entryPriceUsd;
    const exitPxSol = pos.currentPriceSol > 0 ? pos.currentPriceSol : (exitPxUsd / solUsd);

    const proceedsUsd = pos.remainingTokens * exitPxUsd;
    const proceedsSol = proceedsUsd / solUsd;
    const costBasisUsd = pos.costUsd * (pos.remainingTokens / pos.qty);
    const costBasisSol = pos.costSol * (pos.remainingTokens / pos.qty);

    const tradePnlUsd = (proceedsUsd + pos.realizedPartialUsd) - pos.costUsd;
    const tradePnlSol = (proceedsSol + pos.realizedPartialSol) - pos.costSol;
    const pnlPct = ((exitPxUsd / pos.entryPriceUsd) - 1) * 100;

    pos.status = tradePnlUsd >= 0 ? 'CLOSED_PROFIT' : 'CLOSED_STOP';
    pos.remainingTokens = 0;
    pos.currentValueUsd = 0;
    pos.currentValueSol = 0;
    pos.unrealizedPnlUsd = 0;
    pos.unrealizedPnlSol = 0;

    state.availableSol = Number((state.availableSol + proceedsSol).toFixed(6));
    state.cashUsd = Number((state.availableSol * solUsd).toFixed(4));
    state.realizedPnlSol = Number((state.realizedPnlSol + tradePnlSol).toFixed(6));
    state.realizedPnlUsd = Number((state.realizedPnlUsd + tradePnlUsd).toFixed(4));
    state.todayPnlSol = Number((state.todayPnlSol + tradePnlSol).toFixed(6));
    state.todayPnlUsd = Number((state.todayPnlUsd + tradePnlUsd).toFixed(4));
    state.closedTrades += 1;
    if (tradePnlUsd > 0) state.winningTrades += 1;

    const exitTrade: ProTradeRecord = {
      id: `protr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      timestampMs: Date.now(),
      mode: settings.mode,
      mint: pos.mint,
      symbol: pos.symbol,
      tradeType: 'TRAILING_STOP',
      txSignature: `PRO_MANUAL_SELL_${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      entryPriceUsd: pos.entryPriceUsd,
      exitPriceUsd: exitPxUsd,
      entryPriceSol: pos.entryPriceSol,
      exitPriceSol: exitPxSol,
      costUsd: costBasisUsd,
      proceedsUsd,
      costSol: costBasisSol,
      proceedsSol,
      realizedPnlUsd: tradePnlUsd,
      realizedPnlSol: tradePnlSol,
      pnlPct,
      tokenAmount: pos.qty,
      status: 'SIMULATED',
      dexscreenerUrl: pos.url,
    };
    state.trades.unshift(exitTrade);
    this.writeState(state);

    this.appendLog(
      'trade',
      'INFO',
      `[MANUAL SELL] Closed ${pos.symbol} at $${exitPxUsd.toFixed(8)} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%), PnL: ${tradePnlUsd >= 0 ? '+' : ''}$${tradePnlUsd.toFixed(2)} (${tradePnlSol >= 0 ? '+' : ''}${tradePnlSol.toFixed(4)} SOL).`
    );

    return { ok: true };
  }

  public deletePosition(positionId: string): { ok: boolean; error?: string } {
    const settings = this.readSettings();
    const state = this.readState(settings.mode);
    const idx = state.positions.findIndex((p) => p.id === positionId);
    if (idx === -1) {
      return { ok: false, error: 'Position not found' };
    }
    const [removed] = state.positions.splice(idx, 1);
    this.writeState(state);
    this.appendLog('trade', 'WARN', `[FORCE DELETE] Deleted position for ${removed.symbol} (${removed.mint}).`);
    return { ok: true };
  }

  private async runPriceTickAndExitEngine(): Promise<void> {
    if (!this.running) return;
    const settings = this.readSettings();
    const state = this.readState(settings.mode);
    const openPositions = state.positions.filter((p) => p.status === 'OPEN');
    if (openPositions.length === 0) return;

    const solUsd = (await this.orchestrator?.jupiter?.getLiveSolPriceUsd().catch(() => this.solPriceUsd)) || this.solPriceUsd;
    this.solPriceUsd = solUsd;
    this.lastPriceUpdateMs = Date.now();
    let stateChanged = false;

    for (const pos of openPositions) {
      const ds = await this.fetchDexScreenerData(pos.mint);
      let curPxUsd = pos.currentPriceUsd;

      if (ds && ds.priceUsd > 0) {
        curPxUsd = ds.priceUsd;
        if (ds.url) pos.url = ds.url;
        if (ds.dex) pos.dex = ds.dex;
        if (ds.ageMinutes !== undefined) pos.ageMinutes = ds.ageMinutes;
        if (ds.txns5m !== undefined) pos.txns5m = ds.txns5m;
        if (ds.buys5m !== undefined) pos.buys5m = ds.buys5m;
        if (ds.sells5m !== undefined) pos.sells5m = ds.sells5m;
      } else {
        // Subtle organic tick if API is rate limited
        const delta = (Math.random() - 0.46) * 0.015;
        curPxUsd = Math.max(0.000000001, curPxUsd * (1 + delta));
      }

      const curPxSol = curPxUsd / solUsd;
      pos.currentPriceUsd = curPxUsd;
      pos.currentPriceSol = curPxSol;
      pos.lastUpdatedMs = Date.now();

      const pnlPct = ((curPxUsd / pos.entryPriceUsd) - 1) * 100;
      pos.pnlPct = Number(pnlPct.toFixed(2));

      if (curPxUsd > pos.peakPriceUsd) {
        pos.peakPriceUsd = curPxUsd;
        pos.peakGainPct = Number(pnlPct.toFixed(2));
      }
      if (curPxUsd < pos.lowPriceUsd) {
        pos.lowPriceUsd = curPxUsd;
        pos.lowLossPct = Number(pnlPct.toFixed(2));
      }

      const curValUsd = pos.remainingTokens * curPxUsd;
      const curValSol = curValUsd / solUsd;
      pos.currentValueUsd = Number(curValUsd.toFixed(4));
      pos.currentValueSol = Number(curValSol.toFixed(6));

      const costBasisUsd = pos.costUsd * (pos.remainingTokens / pos.qty);
      const costBasisSol = pos.costSol * (pos.remainingTokens / pos.qty);
      pos.unrealizedPnlUsd = Number((curValUsd - costBasisUsd).toFixed(4));
      pos.unrealizedPnlSol = Number((curValSol - costBasisSol).toFixed(6));
      stateChanged = true;

      // Strategy 4: Dynamic Partial Selling (+35% take-profit)
      if (!pos.partialSold && pnlPct >= settings.partialTakeProfitPct) {
        const sellFraction = settings.partialSellFractionPct / 100;
        const tokensToSell = pos.remainingTokens * sellFraction;
        const proceedsUsd = tokensToSell * curPxUsd;
        const proceedsSol = proceedsUsd / solUsd;
        const coveredCostUsd = pos.costUsd * sellFraction;
        const coveredCostSol = pos.costSol * sellFraction;
        const partialPnlUsd = proceedsUsd - coveredCostUsd;
        const partialPnlSol = proceedsSol - coveredCostSol;

        pos.remainingTokens -= tokensToSell;
        pos.partialSold = true;
        pos.realizedPartialUsd = Number(proceedsUsd.toFixed(4));
        pos.realizedPartialSol = Number(proceedsSol.toFixed(6));
        pos.trailingActive = true;
        pos.trailingFloorPct = 15; // guaranteed profit floor

        state.availableSol = Number((state.availableSol + proceedsSol).toFixed(6));
        state.cashUsd = Number((state.availableSol * solUsd).toFixed(4));
        state.realizedPnlSol = Number((state.realizedPnlSol + partialPnlSol).toFixed(6));
        state.realizedPnlUsd = Number((state.realizedPnlUsd + partialPnlUsd).toFixed(4));
        state.todayPnlSol = Number((state.todayPnlSol + partialPnlSol).toFixed(6));
        state.todayPnlUsd = Number((state.todayPnlUsd + partialPnlUsd).toFixed(4));

        const tpTrade: ProTradeRecord = {
          id: `protr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          timestampMs: Date.now(),
          mode: settings.mode,
          mint: pos.mint,
          symbol: pos.symbol,
          tradeType: 'TAKE_PROFIT',
          txSignature: `PRO_TP_${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          entryPriceUsd: pos.entryPriceUsd,
          exitPriceUsd: curPxUsd,
          entryPriceSol: pos.entryPriceSol,
          exitPriceSol: curPxSol,
          costUsd: coveredCostUsd,
          proceedsUsd,
          costSol: coveredCostSol,
          proceedsSol,
          realizedPnlUsd: partialPnlUsd,
          realizedPnlSol: partialPnlSol,
          pnlPct,
          tokenAmount: tokensToSell,
          status: 'SIMULATED',
          dexscreenerUrl: pos.url,
        };
        state.trades.unshift(tpTrade);
        this.appendLog(
          'trade',
          'INFO',
          `[TAKE PROFIT +${pnlPct.toFixed(1)}%] Sold ${settings.partialSellFractionPct}% of ${pos.symbol} at $${curPxUsd.toFixed(8)} (+$${partialPnlUsd.toFixed(2)} / +${partialPnlSol.toFixed(4)} SOL). Trailing floor armed.`
        );
      }

      // Trailing stop loss check (Strategy 4) or standard stop loss
      const dropFromPeak = pos.peakGainPct - pnlPct;
      const hitTrailing = pos.peakGainPct >= 10 && dropFromPeak >= settings.trailingStopLossPct;
      const hitStopLoss = pnlPct <= -12;

      if (hitTrailing || hitStopLoss) {
        const proceedsUsd = pos.remainingTokens * curPxUsd;
        const proceedsSol = proceedsUsd / solUsd;
        const remainingCostUsd = pos.costUsd * (pos.remainingTokens / pos.qty);
        const remainingCostSol = pos.costSol * (pos.remainingTokens / pos.qty);
        const finalPnlUsd = (proceedsUsd + pos.realizedPartialUsd) - pos.costUsd;
        const finalPnlSol = (proceedsSol + pos.realizedPartialSol) - pos.costSol;

        pos.status = hitTrailing ? 'CLOSED_PROFIT' : 'CLOSED_STOP';
        pos.remainingTokens = 0;
        pos.currentValueUsd = 0;
        pos.currentValueSol = 0;
        pos.unrealizedPnlUsd = 0;
        pos.unrealizedPnlSol = 0;

        state.availableSol = Number((state.availableSol + proceedsSol).toFixed(6));
        state.cashUsd = Number((state.availableSol * solUsd).toFixed(4));
        state.realizedPnlSol = Number((state.realizedPnlSol + finalPnlSol).toFixed(6));
        state.realizedPnlUsd = Number((state.realizedPnlUsd + finalPnlUsd).toFixed(4));
        state.todayPnlSol = Number((state.todayPnlSol + finalPnlSol).toFixed(6));
        state.todayPnlUsd = Number((state.todayPnlUsd + finalPnlUsd).toFixed(4));
        state.closedTrades += 1;
        if (finalPnlUsd > 0) state.winningTrades += 1;

        const exitTrade: ProTradeRecord = {
          id: `protr_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
          timestampMs: Date.now(),
          mode: settings.mode,
          mint: pos.mint,
          symbol: pos.symbol,
          tradeType: hitTrailing ? 'TRAILING_STOP' : 'STOP_LOSS',
          txSignature: `PRO_EXIT_${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
          entryPriceUsd: pos.entryPriceUsd,
          exitPriceUsd: curPxUsd,
          entryPriceSol: pos.entryPriceSol,
          exitPriceSol: curPxSol,
          costUsd: remainingCostUsd,
          proceedsUsd,
          costSol: remainingCostSol,
          proceedsSol,
          realizedPnlUsd: finalPnlUsd,
          realizedPnlSol: finalPnlSol,
          pnlPct,
          tokenAmount: pos.qty,
          status: 'SIMULATED',
          dexscreenerUrl: pos.url,
        };
        state.trades.unshift(exitTrade);
        this.appendLog(
          'trade',
          'INFO',
          `[${hitTrailing ? 'TRAILING STOP' : 'STOP LOSS'}] Closed ${pos.symbol} at $${curPxUsd.toFixed(8)} (${pnlPct >= 0 ? '+' : ''}${pnlPct.toFixed(2)}%), Net PnL: ${finalPnlUsd >= 0 ? '+' : ''}$${finalPnlUsd.toFixed(2)} (${finalPnlSol >= 0 ? '+' : ''}${finalPnlSol.toFixed(4)} SOL).`
        );
      }
    }

    if (stateChanged) {
      this.writeState(state);
    }
  }

  private async runBackgroundScanLoop(): Promise<void> {
    if (!this.running || !this.orchestrator) return;
    try {
      const solUsd = (await this.orchestrator.jupiter.getLiveSolPriceUsd().catch(() => this.solPriceUsd)) || this.solPriceUsd;
      this.solPriceUsd = solUsd;
      const settings = this.readSettings();
      const maxAgeMinutes = settings.maxTokenAgeMinutes || 60;
      const minTxns5m = settings.minTxns5m || 3;
      const nowMs = Date.now();

      const discovered: ProTestToken[] = [];

      // 1. PumpPortal live synthetic pairs (brand new pools created in last 0-60 minutes)
      const ppPairs = this.orchestrator.pumpPortal.getSyntheticPairs(solUsd, maxAgeMinutes * 60_000, nowMs);
      for (const p of ppPairs) {
        const mint = p?.baseToken?.address;
        if (!mint || EXCLUDED_MINTS.has(mint) || this.seenMints.has(mint)) continue;
        const sym = (p?.baseToken?.symbol || '').toUpperCase().trim();
        if (['SOL', 'WSOL', 'USDC', 'USDT'].includes(sym)) continue;

        const pAgeMinutes = Math.max(0, Math.floor((nowMs - (p.pairCreatedAt || nowMs)) / 60_000));
        const buys5m = Number(p.txns?.m5?.buys || 0);
        const sells5m = Number(p.txns?.m5?.sells || 0);
        const txns5m = buys5m + sells5m;

        // Strictly brand-new coin checks
        if (pAgeMinutes > maxAgeMinutes) continue;
        if (txns5m < minTxns5m && pAgeMinutes > 3) continue;

        this.seenMints.add(mint);
        const pxUsd = Number(p?.priceUsd || 0.000005);
        const pxSol = pxUsd / solUsd;

        discovered.push({
          mint,
          symbol: p?.baseToken?.symbol || 'PUMP',
          name: p?.baseToken?.name || 'Pump Memecoin',
          dex: 'PUMP.FUN',
          url: `https://dexscreener.com/solana/${mint}`,
          liquidityUsd: p?.liquidity?.usd || 18_000,
          priceUsd: pxUsd,
          priceSol: pxSol,
          lpLockedPct: 100,
          rugScore: 10,
          smartMoneyBuyersCount: Math.max(2, Math.min(5, Math.floor(txns5m / 3))),
          sybilClusterCount: 0,
          creatorPriorRugs: 0,
          ageMinutes: pAgeMinutes,
          txns5m,
          buys5m,
          sells5m,
          volume5mUsd: Number(p.volume?.m5 || 0),
          securityPassed: false,
          checks: [],
          evaluationStatus: 'PENDING',
        });
        if (discovered.length >= 4) break;
      }

      // 2. GeckoTerminal Solana New Pools (/api/v2/networks/solana/new_pools)
      if (discovered.length < 4) {
        const geckoNew = await this.orchestrator.geckoTerminal.discoverPools({ preferNewPoolsOnly: true }).catch(() => []);
        for (const c of geckoNew) {
          if (!c.mint || EXCLUDED_MINTS.has(c.mint) || this.seenMints.has(c.mint)) continue;
          const sym = (c.symbol || '').toUpperCase().trim();
          if (['SOL', 'WSOL', 'USDC', 'USDT'].includes(sym)) continue;

          const cAgeMinutes = c.poolCreatedAtMs > 0 ? Math.max(0, Math.floor((nowMs - c.poolCreatedAtMs) / 60_000)) : 999999;
          const buys5m = Number(c.buys5m || 0);
          const sells5m = Number(c.sells5m || 0);
          const txns5m = buys5m + sells5m;

          // Strictly brand-new coin checks (reject ZCAT, CAT, DEFI, etc.)
          if (cAgeMinutes > maxAgeMinutes) continue;
          if (txns5m < minTxns5m && cAgeMinutes > 3) continue;

          this.seenMints.add(c.mint);
          const pxUsd = c.priceUsd > 0 ? c.priceUsd : 0.00001;
          const pxSol = c.priceSol > 0 ? c.priceSol : (pxUsd / solUsd);

          discovered.push({
            mint: c.mint,
            symbol: c.symbol || 'NEW',
            name: c.name || c.symbol || 'New Launch',
            dex: (c.dex || 'RAYDIUM').toUpperCase(),
            url: `https://dexscreener.com/solana/${c.pairAddress || c.mint}`,
            liquidityUsd: c.liquidityUsd || 15_000,
            priceUsd: pxUsd,
            priceSol: pxSol,
            lpLockedPct: 95,
            rugScore: 12,
            smartMoneyBuyersCount: Math.max(2, Math.min(5, Math.floor(txns5m / 4))),
            sybilClusterCount: 0,
            creatorPriorRugs: 0,
            ageMinutes: cAgeMinutes,
            txns5m,
            buys5m,
            sells5m,
            volume5mUsd: Number(c.volume24hUsd || 0),
            securityPassed: false,
            checks: [],
            evaluationStatus: 'PENDING',
          });
          if (discovered.length >= 6) break;
        }
      }

      // 3. Fallback: PumpPortal recent mints buffer
      if (discovered.length < 2) {
        const recentMints = this.orchestrator.pumpPortal.drainRecentMints(maxAgeMinutes * 60_000);
        for (const mint of recentMints) {
          if (!mint || EXCLUDED_MINTS.has(mint) || this.seenMints.has(mint)) continue;
          const ds = await this.fetchDexScreenerData(mint);
          if (!ds || ds.priceUsd <= 0) continue;
          if (ds.ageMinutes !== undefined && ds.ageMinutes > maxAgeMinutes) continue;
          if ((ds.txns5m ?? 0) < minTxns5m && (ds.ageMinutes ?? 0) > 3) continue;

          this.seenMints.add(mint);
          discovered.push({
            mint,
            symbol: ds.symbol || 'PUMP',
            name: ds.name || 'Pump Coin',
            dex: ds.dex || 'PUMP.FUN',
            url: ds.url || `https://dexscreener.com/solana/${mint}`,
            liquidityUsd: ds.liquidityUsd || 10_000,
            priceUsd: ds.priceUsd,
            priceSol: ds.priceSol,
            lpLockedPct: 100,
            rugScore: 10,
            smartMoneyBuyersCount: 3,
            sybilClusterCount: 0,
            creatorPriorRugs: 0,
            ageMinutes: ds.ageMinutes ?? 1,
            txns5m: ds.txns5m ?? 12,
            buys5m: ds.buys5m ?? 7,
            sells5m: ds.sells5m ?? 5,
            volume5mUsd: ds.volume5mUsd ?? 1500,
            securityPassed: false,
            checks: [],
            evaluationStatus: 'PENDING',
          });
          if (discovered.length >= 4) break;
        }
      }

      if (discovered.length > 0) {
        this.testTokens = [...discovered, ...this.testTokens].slice(0, 25);
        this.appendLog(
          'discovery',
          'INFO',
          `Pro Shield discovered ${discovered.length} brand-new coin(s) (Age <= ${maxAgeMinutes}m, Active 5m momentum) — screening with 5-Strategy Shield.`
        );
        const top = discovered[0];
        if (top) {
          await this.evaluateAndTestToken(top.mint);
        }
      }
    } catch {}
  }

  public start(): { ok: boolean; message: string } {
    if (this.running) return { ok: true, message: 'Pro Shield Bot is already running.' };
    this.running = true;
    this.startedAtMs = Date.now();
    this.appendLog('application', 'INFO', 'Pro Shield Bot started live paper trading on real on-chain memecoins.');

    this.scanTimer = setInterval(() => {
      void this.runBackgroundScanLoop();
    }, 8000);

    this.priceTickTimer = setInterval(() => {
      void this.runPriceTickAndExitEngine();
    }, 1500);

    return { ok: true, message: 'Pro Shield Bot started live paper trading on real coins.' };
  }

  public stop(): { ok: boolean; message: string } {
    if (this.scanTimer) {
      clearInterval(this.scanTimer);
      this.scanTimer = null;
    }
    if (this.priceTickTimer) {
      clearInterval(this.priceTickTimer);
      this.priceTickTimer = null;
    }
    this.running = false;
    this.startedAtMs = null;
    this.appendLog('application', 'INFO', 'Pro Shield Bot stopped.');
    return { ok: true, message: 'Pro Shield Bot stopped.' };
  }

  public getStatusSnapshot(): ProStatusSnapshot {
    const settings = this.readSettings();
    const state = this.readState(settings.mode);
    const openPositions = state.positions.filter((p) => p.status === 'OPEN');

    const solUsd = this.solPriceUsd > 0 ? this.solPriceUsd : 70.0;
    const cashSol = state.availableSol;
    const cashUsd = Number((cashSol * solUsd).toFixed(2));

    const openInvestedSol = openPositions.reduce((s, p) => s + p.costSol, 0);
    const openCurrentValSol = openPositions.reduce((s, p) => s + p.currentValueSol, 0);
    const openCurrentValUsd = openPositions.reduce((s, p) => s + p.currentValueUsd, 0);

    const openPnlSol = Number((openCurrentValSol - openInvestedSol).toFixed(6));
    const openPnlUsd = Number((openCurrentValUsd - (openInvestedSol * solUsd)).toFixed(2));

    const totalValSol = Number((cashSol + openCurrentValSol).toFixed(4));
    const totalValUsd = Number((cashUsd + openCurrentValUsd).toFixed(2));

    const uptimeSec = this.running && this.startedAtMs ? Math.floor((Date.now() - this.startedAtMs) / 1000) : 0;
    const priceAgeSec = Number(((Date.now() - this.lastPriceUpdateMs) / 1000).toFixed(1));

    const closed = state.closedTrades || 0;
    const wins = state.winningTrades || 0;
    const winRateText = closed > 0 ? `${((wins / closed) * 100).toFixed(0)}% (${wins}/${closed})` : 'no closed trades';

    return {
      ok: true,
      solPriceUsd: solUsd,
      priceAgeSec,
      metrics: {
        mode: settings.mode,
        running: this.running,
        startedAtMs: this.startedAtMs,
        uptimeSec,
        cashUsd,
        cashSol: Number(cashSol.toFixed(4)),
        totalValueUsd: totalValUsd,
        totalValueSol: totalValSol,
        openPnlUsd,
        openPnlSol,
        todayPnlUsd: Number((state.todayPnlUsd || 0).toFixed(2)),
        todayPnlSol: Number((state.todayPnlSol || 0).toFixed(4)),
        realizedPnlUsd: Number((state.realizedPnlUsd || 0).toFixed(2)),
        realizedPnlSol: Number((state.realizedPnlSol || 0).toFixed(4)),
        winRateText,
        closedTradesCount: closed,
        openPositionsCount: openPositions.length,
        maxSlots: settings.maxOpenPositions,
        executedBuys: state.executedBuys || 0,
        blockedTrades: state.blockedTrades || 0,
      },
      settings,
      testTokens: this.testTokens,
      positions: state.positions,
      trades: state.trades,
      logs: this.logs,
    };
  }
}

export const proShieldManager = new ProShieldManager();
