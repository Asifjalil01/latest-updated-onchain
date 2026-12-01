import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Keypair, LAMPORTS_PER_SOL, VersionedTransaction } from '@solana/web3.js';
import { ArbManager, getDefaultArbSettings } from '../arbManager';
import type { ArbDiscoveredPool, ArbDiscoveredToken } from '../arbitrageTypes';
import type { BotOrchestrator } from '../engine/pipeline';
import { WSOL_MINT } from '../providers/jupiter';

function makeTempArbDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'solana-arb-test-'));
}

async function freshPubkey(): Promise<string> {
  const kp = await Keypair.generate();
  return String(kp.publicKey.toBase58());
}

function makeMockPool(poolAddress: string, overrides: Partial<ArbDiscoveredPool> = {}): ArbDiscoveredPool {
  const now = Date.now();
  return {
    mint: 'So11111111111111111111111111111111111111113',
    symbol: 'TESTARB',
    name: 'Test Arbitrage Token',
    poolAddress,
    dex: 'raydium',
    poolType: 'Spot AMM',
    pairLabel: 'TESTARB/SOL',
    liquidityUsd: 25_000,
    volume24hUsd: 80_000,
    priceUsd: 0.015,
    priceSol: 0.0001,
    priceChange5mPct: 4.5,
    txCount5m: 32,
    poolCreatedAtMs: now - 120_000,
    discoveredAtMs: now,
    ageMinutes: 2,
    source: 'test',
    ...overrides,
  };
}

function makeMockToken(mint: string, pools: ArbDiscoveredPool[]): ArbDiscoveredToken {
  const now = Date.now();
  return {
    mint,
    symbol: 'TESTARB',
    name: 'Test Arbitrage Token',
    primaryPoolAddress: pools[0].poolAddress,
    primaryDex: pools[0].dex,
    poolsCount: pools.length,
    pools,
    poolCreatedAtMs: now - 120_000,
    discoveredAtMs: now,
    ageMinutes: 2,
    liquidityUsd: pools.reduce((s, p) => s + p.liquidityUsd, 0),
    liquidityDeltaPct: 0,
    volume24hUsd: 80_000,
    priceUsd: pools[0].priceUsd,
    priceSol: pools[0].priceSol,
    priceChange5mPct: 4.5,
    securityStatus: 'PENDING',
    riskScore: null,
    missingChecks: [],
    failedChecks: [],
    securityChecks: [],
    arbStatus: 'Evaluating',
  };
}

async function makeMockOrchestrator(opts?: {
  unlocked?: boolean;
  walletPubkey?: string;
  balanceSol?: number;
  rugCheckNull?: boolean;
  activeAuthority?: boolean;
  disallowedExt?: string[];
  transferFeeBps?: number;
  leg2OutLamports?: number;
  priceImpactPct?: string;
  missingSwapIx?: boolean;
  simOk?: boolean;
}): Promise<BotOrchestrator> {
  const kp = await Keypair.generate();
  const swapProgPub = await freshPubkey();
  const pub = opts?.walletPubkey || String(kp.publicKey.toBase58());
  const unlocked = opts?.unlocked ?? false;
  const bal = opts?.balanceSol ?? 5.0;
  const leg2Out = opts?.leg2OutLamports ?? Math.round(0.056 * LAMPORTS_PER_SOL);

  return {
    signer: {
      isUnlocked: () => unlocked,
      getPublicKey: () => (unlocked ? pub : null),
      getMaskedPublicKey: () => (unlocked ? `${pub.slice(0, 4)}...${pub.slice(-4)}` : 'Locked'),
      signVersionedTransaction: async (tx: VersionedTransaction) => {
        await tx.sign([kp]);
        return tx;
      },
    },
    rpcPool: {
      getAgreedBalanceSol: async () => ({ agreed: true, balanceSol: bal, readings: [bal] }),
      inspectTokenOnChain: async () => ({
        decimals: 6,
        mintAuthorityRevoked: !(opts?.activeAuthority ?? false),
        freezeAuthorityRevoked: !(opts?.activeAuthority ?? false),
        isToken2022: (opts?.disallowedExt?.length ?? 0) > 0 || (opts?.transferFeeBps ?? 0) > 0,
        disallowedExtensions: opts?.disallowedExt ?? [],
        transferFeeBps: opts?.transferFeeBps ?? 0,
        holderInspectionAvailable: true,
        top10HoldersPct: 18.5,
      }),
      withFailover: async (fn: (conn: any) => Promise<any>) =>
        fn({
          getLatestBlockhash: async () => ({ blockhash: '11111111111111111111111111111111' }),
          getAddressLookupTable: async () => ({ value: null }),
        }),
      simulateVersionedTransaction: async () =>
        opts?.simOk === false
          ? { ok: false, error: 'Simulated instruction error' }
          : { ok: true, unitsConsumed: 120_000 },
    },
    rugCheck: {
      getReport: async () =>
        opts?.rugCheckNull
          ? null
          : {
              normalizedRiskScore: 10,
              rugged: false,
              criticalRisks: [],
              lpLockedOrBurnedPct: 98.5,
              creatorTokens: [],
              singleMaxHolderPct: 4.5,
            },
    },
    jupiter: {
      getLiveSolPriceUsd: async () => 150,
      getQuote: async (p: any) => {
        if (p.inputMint === WSOL_MINT) {
          return {
            inputMint: WSOL_MINT,
            inAmount: p.amountRaw,
            outputMint: p.outputMint,
            outAmount: '500000000',
            slippageBps: p.slippageBps,
            priceImpactPct: opts?.priceImpactPct ?? '0.25',
            routePlan: [],
          };
        }
        return {
          inputMint: p.inputMint,
          inAmount: p.amountRaw,
          outputMint: WSOL_MINT,
          outAmount: String(leg2Out),
          slippageBps: p.slippageBps,
          priceImpactPct: opts?.priceImpactPct ?? '0.30',
          routePlan: [],
        };
      },
      getSwapInstructions: async () =>
        opts?.missingSwapIx
          ? { setupInstructions: [], swapInstruction: undefined }
          : {
              setupInstructions: [],
              swapInstruction: {
                programId: swapProgPub,
                accounts: [{ pubkey: pub, isSigner: true, isWritable: true }],
                data: Buffer.from('test').toString('base64'),
              },
              addressLookupTableAddresses: [],
            },
    },
    dexScreener: {
      getLiveSolPriceUsd: async () => 150,
      discoverMints: async () => ({ mints: [], candidates: [] }),
      fetchAllPairsForMints: async () => new Map(),
    },
    geckoTerminal: {
      discoverPools: async () => [],
    },
    pumpPortal: {
      getSyntheticPairs: () => [],
    },
  } as unknown as BotOrchestrator;
}

test('ArbManager creates isolated workspace defaults, blocks SSRF URLs and invalid monitor pubkeys', async () => {
  const dir = makeTempArbDir();
  try {
    const mgr = new ArbManager({ baseDir: dir });
    const defaults = mgr.readSettings();
    assert.equal(defaults.mode, 'paper');
    assert.equal(defaults.requireAtomicExecution, true);
    assert.equal(defaults.requireStrictSecurity, true);
    assert.ok(fs.existsSync(path.join(dir, 'settings.json')));

    const badRpc = mgr.updateSettings({ customRpcUrl: 'http://127.0.0.1:8899' });
    assert.equal(badRpc.ok, false);

    const badMetadata = mgr.updateSettings({ backupRpcUrl: 'http://169.254.169.254/latest/meta-data/' });
    assert.equal(badMetadata.ok, false);

    const badPubkey = mgr.updateSettings({ monitorWalletAddress: 'not-a-solana-pubkey' });
    assert.equal(badPubkey.ok, false);

    const validMonitor = await freshPubkey();
    const okPatch = mgr.updateSettings({
      monitorWalletAddress: validMonitor,
      customRpcUrl: 'https://solana-rpc.publicnode.com',
      tradeSizeSol: 0.04,
    });
    assert.equal(okPatch.ok, true);
    assert.equal(okPatch.settings?.tradeSizeSol, 0.04);
    assert.equal(okPatch.settings?.monitorWalletAddress, validMonitor);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ArbManager enforces LIVE mode safeguards (explicit confirmation, unlocked wallet, distinct monitor wallet)', async () => {
  const dir = makeTempArbDir();
  try {
    const mgr = new ArbManager({ baseDir: dir });
    const tradingPub = await freshPubkey();

    // Locked wallet cannot switch to LIVE
    mgr.attachOrchestrator(await makeMockOrchestrator({ unlocked: false, walletPubkey: tradingPub }));
    const noConfirm = await mgr.switchMode('live', false);
    assert.equal(noConfirm.ok, false);

    const lockedErr = await mgr.switchMode('live', true);
    assert.equal(lockedErr.ok, false);
    assert.match(lockedErr.error || '', /Unlock/i);

    // Same monitor == trading wallet must be rejected
    mgr.attachOrchestrator(await makeMockOrchestrator({ unlocked: true, walletPubkey: tradingPub }));
    mgr.updateSettings({ monitorWalletAddress: tradingPub });
    const conflictErr = await mgr.switchMode('live', true);
    assert.equal(conflictErr.ok, false);
    assert.match(conflictErr.error || '', /separate/i);

    // Separate monitor wallet allows LIVE mode with explicit confirmation
    mgr.updateSettings({ monitorWalletAddress: await freshPubkey() });
    const switched = await mgr.switchMode('live', true);
    assert.equal(switched.ok, true);
    assert.equal(switched.mode, 'live');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ArbManager auditTokenSecurity fails closed on missing RugCheck, active authorities, or disallowed Token-2022 extensions', async () => {
  const dir = makeTempArbDir();
  try {
    const mgr = new ArbManager({ baseDir: dir });
    const mint = await freshPubkey();
    const pools = [
      makeMockPool(await freshPubkey(), { mint, dex: 'raydium' }),
      makeMockPool(await freshPubkey(), { mint, dex: 'orca' }),
    ];
    const defaults = getDefaultArbSettings();

    // Missing RugCheck fails closed under requireStrictSecurity
    mgr.attachOrchestrator(await makeMockOrchestrator({ rugCheckNull: true }));
    const missingRc = await mgr.auditTokenSecurity(mint, pools, defaults);
    assert.equal(missingRc.passed, false);
    assert.ok(missingRc.missingChecks.includes('RugCheck Independent Report'));

    // Active mint/freeze authority fails
    mgr.attachOrchestrator(await makeMockOrchestrator({ activeAuthority: true }));
    const authFail = await mgr.auditTokenSecurity(mint, pools, defaults);
    assert.equal(authFail.passed, false);
    assert.ok(authFail.failedChecks.some((c) => c.includes('Mint Authority')));

    // Disallowed Token-2022 extension fails
    mgr.attachOrchestrator(await makeMockOrchestrator({ disallowedExt: ['permanentDelegate'] }));
    const extFail = await mgr.auditTokenSecurity(mint, pools, defaults);
    assert.equal(extFail.passed, false);
    assert.ok(extFail.failedChecks.some((c) => c.includes('permanentDelegate')));

    // Clean token passes all checks
    mgr.attachOrchestrator(await makeMockOrchestrator({}));
    const cleanPass = await mgr.auditTokenSecurity(mint, pools, defaults);
    assert.equal(cleanPass.passed, true);
    assert.equal(cleanPass.missingChecks.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ArbManager rejects unprofitable spreads, rejects non-atomic fallback, and accurately executes & logs PAPER atomic arbitrage', async () => {
  const dir = makeTempArbDir();
  try {
    const mgr = new ArbManager({ baseDir: dir });
    const mint = await freshPubkey();
    const pools = [
      makeMockPool(await freshPubkey(), { mint, dex: 'raydium', priceSol: 0.0001 }),
      makeMockPool(await freshPubkey(), { mint, dex: 'orca', priceSol: 0.000112 }),
    ];

    // 1. Unprofitable quote after fees -> REJECTED
    mgr.attachOrchestrator(
      await makeMockOrchestrator({
        unlocked: true,
        leg2OutLamports: Math.round(0.05005 * LAMPORTS_PER_SOL), // gross +0.00005 < tx cost 0.000105
      })
    );
    const unprof = await mgr.evaluateTokenArbitrage(makeMockToken(mint, pools));
    assert.equal(unprof.opportunity?.status, 'REJECTED');
    assert.match(unprof.opportunity?.rejectionReason || '', /min required/i);

    // 2. Profitable spread BUT atomic swapInstruction missing -> REJECTED (never split into non-atomic trades)
    mgr.attachOrchestrator(
      await makeMockOrchestrator({
        unlocked: true,
        leg2OutLamports: Math.round(0.055 * LAMPORTS_PER_SOL),
        missingSwapIx: true,
      })
    );
    const noAtomic = await mgr.evaluateTokenArbitrage(makeMockToken(mint, pools));
    assert.equal(noAtomic.opportunity?.status, 'REJECTED');
    assert.equal(noAtomic.opportunity?.atomicSupported, false);

    // 3. Profitable spread + verified atomic tx simulation -> EXECUTABLE & clean PAPER accounting + CSV
    mgr.attachOrchestrator(
      await makeMockOrchestrator({
        unlocked: true,
        leg2OutLamports: Math.round(0.055 * LAMPORTS_PER_SOL),
      })
    );
    const good = await mgr.evaluateTokenArbitrage(makeMockToken(mint, pools));
    assert.equal(good.opportunity?.status, 'EXECUTABLE');
    assert.equal(good.opportunity?.atomicSupported, true);
    assert.equal(good.opportunity?.simulatedOk, true);
    assert.ok(good.atomicTx instanceof VersionedTransaction);

    const execRes = await mgr.executeOpportunity({
      opportunity: good.opportunity!,
      atomicTx: good.atomicTx,
    });
    assert.equal(execRes.ok, true);
    assert.equal(execRes.trade?.status, 'SIMULATED');
    assert.ok(execRes.trade?.txSignature.startsWith('SIMULATED_'));
    assert.ok((execRes.trade?.realizedPnlSol ?? 0) > 0.004);

    const snap = mgr.getStatusSnapshot();
    assert.equal(snap.metrics.executedTrades, 1);
    assert.ok(snap.metrics.availableSol > 2.004);
    assert.ok(fs.existsSync(path.join(dir, 'paper_trades.csv')));

    // 4. Stale quote (> quoteMaxAgeMs) must be rejected without executing
    const staleOpp = { ...good.opportunity!, quoteTimestampMs: Date.now() - 20_000 };
    const staleRes = await mgr.executeOpportunity({ opportunity: staleOpp, atomicTx: good.atomicTx });
    assert.equal(staleRes.ok, false);
    assert.match(staleRes.error || '', /Stale quote/i);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Python arbitrage/arb_bot.py compiles cleanly and enforces profitability, security, and risk gates', () => {
  const pyScript = path.resolve(process.cwd(), 'arbitrage', 'arb_bot.py');
  assert.ok(fs.existsSync(pyScript), 'arbitrage/arb_bot.py must exist');

  execFileSync('python3', ['-m', 'py_compile', pyScript], { stdio: 'pipe' });

  const pyTestRunner = `
import sys, time
from pathlib import Path
sys.path.insert(0, str(Path(${JSON.stringify(path.resolve(process.cwd(), 'arbitrage'))})))
import arb_bot

settings = dict(arb_bot.DEFAULT_SETTINGS)

# 1. RouteProfitabilityCalculator rejects non-atomic or unprofitable routes
now_ms = int(time.time() * 1000)
good_opp = {
    "status": "EXECUTABLE",
    "mint": "Mint111",
    "quoteTimestampMs": now_ms,
    "tradeSizeSol": 0.05,
    "buyQuoteTokensOut": 1000.0,
    "sellQuoteSolOut": 0.055,
    "baseTxFeeSol": 0.000005,
    "priorityFeeSol": 0.0001,
    "estimatedTxCostsSol": 0.000105,
    "priceImpactBuyPct": 0.4,
    "priceImpactSellPct": 0.5,
    "atomicSupported": True,
    "simulatedOk": True,
}
ok, _ = arb_bot.RouteProfitabilityCalculator.validate_opportunity(good_opp, settings, now_ms=now_ms)
assert ok, "Expected valid atomic profitable route to pass"

no_atomic = dict(good_opp, atomicSupported=False)
ok2, msg2 = arb_bot.RouteProfitabilityCalculator.validate_opportunity(no_atomic, settings, now_ms=now_ms)
assert not ok2 and "Atomic" in msg2, f"Expected non-atomic route rejection, got {ok2} {msg2}"

# 2. RiskManager blocks locked wallet in live mode and blocks daily loss breaches
rm = arb_bot.RiskManager(cooldown_sec=10.0)
live_settings = dict(settings, mode="live")
ok3, msg3 = rm.can_execute(good_opp, live_settings, {"availableSol": 5.0, "positions": []}, {"tradingWalletUnlocked": False})
assert not ok3 and "locked" in msg3.lower()

loss_state = {"availableSol": 1.0, "positions": [], "dailyPnlSol": -0.20, "dailyExpenditureSol": 0.5, "failedTransactions": 0}
ok4, msg4 = rm.can_execute(good_opp, settings, loss_state, {})
assert not ok4 and "loss limit" in msg4.lower()

# 3. Cooldown prevents duplicate rapid execution on same mint
ok_cd1, _ = rm.can_execute(good_opp, settings, {"availableSol": 2.0, "positions": [], "dailyPnlSol": 0.0, "dailyExpenditureSol": 0.0, "failedTransactions": 0}, {}, now_sec=1000.0)
assert ok_cd1
rm.mark_attempted("Mint111", now_sec=1000.0)
ok_cd2, msg_cd2 = rm.can_execute(good_opp, settings, {"availableSol": 2.0, "positions": [], "dailyPnlSol": 0.0, "dailyExpenditureSol": 0.0, "failedTransactions": 0}, {}, now_sec=1002.0)
assert not ok_cd2 and "cooldown" in msg_cd2.lower()

# 4. SecurityAuditor fails closed on missing RugCheck score in strict mode
sec_ok, sec_msg = arb_bot.SecurityAuditor.validate_token_audit({"securityStatus": "PASS", "liquidityUsd": 20000, "ageMinutes": 5, "riskScore": None}, settings)
assert not sec_ok and "RugCheck" in sec_msg
print("PYTHON_ARB_TESTS_OK")
`;

  const out = execFileSync('python3', ['-c', pyTestRunner], { encoding: 'utf-8' });
  assert.match(out, /PYTHON_ARB_TESTS_OK/);
});
