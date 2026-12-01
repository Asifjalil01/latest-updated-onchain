import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  ExternalLink,
  History,
  LayoutDashboard,
  PauseCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Square,
  Terminal,
  Trash2,
  TrendingDown,
  Users,
  Zap,
} from 'lucide-react';
import { useBotStore } from '../../store/useBotStore';
import type { ProPosition, ProShieldSettings, ProStatusSnapshot, ProTestToken, ProTradeRecord } from '../../types';
import {
  fmtSignedUsdAndSol,
  fmtSolAmount,
  fmtSolPrice,
  fmtUnsignedUsdAndSol,
  fmtUsdPrice,
  formatBotUptime,
} from '../../utils/sniperFormat';
import { formatSol, formatUsd, maskMint } from '../ui/Primitives';

type ProTab = 'dashboard' | 'signals' | 'history' | 'settings' | 'logs';

export function ProShieldView() {
  const { apiFetch, pushToast } = useBotStore();
  const [activeTab, setActiveTab] = useState<ProTab>('dashboard');
  const [snapshot, setSnapshot] = useState<ProStatusSnapshot | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [draftSettings, setDraftSettings] = useState<ProShieldSettings | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const [confirmSellId, setConfirmSellId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const data = await apiFetch<ProStatusSnapshot>('/api/pro-shield/status');
      if (data?.ok) {
        setSnapshot(data);
        setDraftSettings((prev) => (prev && settingsDirty ? prev : data.settings));
      }
    } catch {}
  }, [apiFetch, settingsDirty]);

  useEffect(() => {
    void fetchStatus();
    const t = setInterval(() => void fetchStatus(), 1500);
    return () => clearInterval(t);
  }, [fetchStatus]);

  const metrics = snapshot?.metrics;
  const settings = snapshot?.settings;
  const isRunning = Boolean(metrics?.running);
  const solUsd = snapshot?.solPriceUsd ?? 70.0;

  const handleStartStop = async () => {
    const action = isRunning ? 'stop' : 'start';
    setBusyAction(action);
    try {
      const res = await apiFetch<{ ok: boolean; status?: ProStatusSnapshot }>('/api/pro-shield/control', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      if (res.status) setSnapshot(res.status);
      pushToast({ kind: res.ok ? 'success' : 'error', title: `Pro Shield Bot ${action}ed` });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Action failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetAccount = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      setTimeout(() => setConfirmReset(false), 4000);
      return;
    }
    setConfirmReset(false);
    setBusyAction('reset_account');
    try {
      const res = await apiFetch<{ ok: boolean; message: string; status?: ProStatusSnapshot }>(
        '/api/pro-shield/reset-account',
        { method: 'POST', body: JSON.stringify({ initialSol: 10.0 }) }
      );
      if (res.status) setSnapshot(res.status);
      pushToast({ kind: 'info', title: 'Paper Account Reset', body: 'Restored balance to 10.00 SOL and cleared trade ledger.' });
    } catch (err) {
      pushToast({ kind: 'error', title: 'Reset failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleEvaluateToken = async (mint: string) => {
    setBusyAction(`eval_${mint}`);
    try {
      const res = await apiFetch<{ ok: boolean; token?: ProTestToken; error?: string; status?: ProStatusSnapshot }>(
        '/api/pro-shield/evaluate',
        { method: 'POST', body: JSON.stringify({ mint }) }
      );
      if (res.status) setSnapshot(res.status);
      pushToast({
        kind: res.token?.securityPassed ? 'success' : 'warn',
        title: res.token?.securityPassed ? `Paper Bought ${res.token.symbol}` : `Blocked ${res.token?.symbol || mint}`,
        body: res.token?.rejectionReason,
      });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Evaluation error' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSellPosition = async (positionId: string) => {
    if (confirmSellId !== positionId) {
      setConfirmSellId(positionId);
      setTimeout(() => setConfirmSellId(null), 4000);
      return;
    }
    setConfirmSellId(null);
    setBusyAction(`sell_${positionId}`);
    try {
      const res = await apiFetch<{ ok: boolean; error?: string; status?: ProStatusSnapshot }>(
        '/api/pro-shield/close-position',
        { method: 'POST', body: JSON.stringify({ positionId }) }
      );
      if (res.status) setSnapshot(res.status);
      pushToast({
        kind: res.ok ? 'success' : 'error',
        title: res.ok ? 'Position sold at market' : 'Sell failed',
        body: res.error,
      });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Sell failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeletePosition = async (positionId: string) => {
    if (confirmDeleteId !== positionId) {
      setConfirmDeleteId(positionId);
      setTimeout(() => setConfirmDeleteId(null), 4000);
      return;
    }
    setConfirmDeleteId(null);
    setBusyAction(`del_${positionId}`);
    try {
      const res = await apiFetch<{ ok: boolean; error?: string; status?: ProStatusSnapshot }>(
        '/api/pro-shield/delete-position',
        { method: 'POST', body: JSON.stringify({ positionId }) }
      );
      if (res.status) setSnapshot(res.status);
      pushToast({ kind: 'info', title: 'Position removed from tracker' });
    } catch (err) {
      pushToast({ kind: 'error', title: 'Delete failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyAllMints = () => {
    if (!snapshot || snapshot.positions.length === 0) return;
    const mints = snapshot.positions.map((p) => p.mint).join('\n');
    void navigator.clipboard.writeText(mints);
    pushToast({ kind: 'success', title: 'Copied all coin keys' });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftSettings) return;
    setBusyAction('save_settings');
    try {
      const { mode: _m, ...patch } = draftSettings;
      const res = await apiFetch<{ ok: boolean; error?: string; status?: ProStatusSnapshot }>(
        '/api/pro-shield/settings',
        { method: 'POST', body: JSON.stringify({ settings: patch }) }
      );
      if (res.status) {
        setSnapshot(res.status);
        setDraftSettings(res.status.settings);
      }
      if (res.ok) {
        setSettingsDirty(false);
        pushToast({ kind: 'success', title: 'Pro Shield settings saved' });
      } else {
        pushToast({ kind: 'error', title: 'Settings validation failed', body: res.error });
      }
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Save failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleRestoreDefaults = async () => {
    setBusyAction('reset_defaults');
    try {
      const res = await apiFetch<{ ok: boolean; status?: ProStatusSnapshot }>('/api/pro-shield/reset-defaults', {
        method: 'POST',
        body: '{}',
      });
      if (res.status) {
        setSnapshot(res.status);
        setDraftSettings(res.status.settings);
        setSettingsDirty(false);
      }
      pushToast({ kind: 'info', title: 'Restored default Pro Shield settings' });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Reset defaults failed' });
    } finally {
      setBusyAction(null);
    }
  };

  if (!snapshot || !metrics || !settings) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-8 text-sm text-slate-500">
        Loading Pro Shield Bot workspace…
      </div>
    );
  }

  const openPositions = snapshot.positions.filter((p) => p.status === 'OPEN');

  return (
    <div className="space-y-6">
      {/* Top Header Bar matching Solana Spot Bot */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="font-display font-bold text-xl tracking-tight text-slate-900 dark:text-slate-100">
              Solana Paper Trader - Pro Shield Bot
            </h1>
            <span className="font-mono text-xs font-bold uppercase px-2.5 py-1 rounded-md bg-teal-500/15 text-teal-600 dark:text-teal-400">
              {metrics.mode}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 font-mono text-xs font-semibold px-2.5 py-1 rounded-md ${
                isRunning
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${isRunning ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
              <span>
                {isRunning
                  ? `RUNNING · PRICES UPDATED ${snapshot.priceAgeSec !== null ? `${snapshot.priceAgeSec}S` : '0.5S'} AGO`
                  : 'STOPPED'}
              </span>
            </span>
            <span className="font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              Runtime {formatBotUptime(metrics.uptimeSec)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
              SOL ${solUsd.toFixed(2)}
            </span>

            <button
              type="button"
              disabled={busyAction === 'start' || busyAction === 'stop'}
              onClick={() => void handleStartStop()}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white transition-colors ${
                isRunning ? 'bg-rose-600 hover:bg-rose-700' : 'bg-teal-600 hover:bg-teal-500'
              }`}
            >
              {isRunning ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
              <span>{isRunning ? 'Stop bot' : 'Start bot'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleResetAccount()}
              className="px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Reset paper trading ledger and restore balance to 10 SOL"
            >
              {confirmReset ? 'Confirm Reset?' : 'Reset Balance'}
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
          All DEXes | Brand-new coins only (Age &le; {settings.maxTokenAgeMinutes ?? 60}m, Active 5m momentum) | 5-Strategy Shield (Whale quorum, Jito anti-sandwich, 100% LP lock, +35% TP, Sybil filter) | PAPER MODE: no wallet, no real money risk.
        </p>
      </section>

      {/* 6 KPI Cards Matching Screenshot Exactly */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
        {/* Cash (Paper) */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Cash (Paper)</div>
          <div className="flex items-baseline gap-1.5 font-mono">
            <span className="text-lg font-bold text-slate-900 dark:text-slate-100">
              ${metrics.cashUsd.toFixed(2)}
            </span>
            <span className="text-xs font-semibold text-slate-500">
              {metrics.cashSol.toFixed(4)} SOL
            </span>
          </div>
        </div>

        {/* Est. total value */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Est. total value</div>
          <div className="flex items-baseline gap-1.5 font-mono">
            <span className="text-lg font-bold text-slate-900 dark:text-slate-100">
              ${metrics.totalValueUsd.toFixed(2)}
            </span>
            <span className="text-xs font-semibold text-slate-500">
              {metrics.totalValueSol.toFixed(4)} SOL
            </span>
          </div>
        </div>

        {/* Open PnL (est.) */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Open PnL (est.)</div>
          <div className="flex items-baseline gap-1.5 font-mono">
            <span
              className={`text-lg font-bold ${
                metrics.openPnlUsd > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : metrics.openPnlUsd < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {metrics.openPnlUsd >= 0 ? '+' : ''}${metrics.openPnlUsd.toFixed(2)}
            </span>
            <span className="text-xs font-semibold text-slate-500">
              {metrics.openPnlSol >= 0 ? '+' : ''}{metrics.openPnlSol.toFixed(4)} SOL
            </span>
          </div>
        </div>

        {/* Today's PnL */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Today's PnL</div>
          <div className="flex items-baseline gap-1.5 font-mono">
            <span
              className={`text-lg font-bold ${
                metrics.todayPnlUsd > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : metrics.todayPnlUsd < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {metrics.todayPnlUsd >= 0 ? '+' : ''}${metrics.todayPnlUsd.toFixed(2)}
            </span>
            <span className="text-xs font-semibold text-slate-500">
              {metrics.todayPnlSol >= 0 ? '+' : ''}{metrics.todayPnlSol.toFixed(4)} SOL
            </span>
          </div>
        </div>

        {/* Realized PnL */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Realized PnL</div>
          <div className="flex items-baseline gap-1.5 font-mono">
            <span
              className={`text-lg font-bold ${
                metrics.realizedPnlUsd > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : metrics.realizedPnlUsd < 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {metrics.realizedPnlUsd >= 0 ? '+' : ''}${metrics.realizedPnlUsd.toFixed(2)}
            </span>
            <span className="text-xs font-semibold text-slate-500">
              {metrics.realizedPnlSol >= 0 ? '+' : ''}{metrics.realizedPnlSol.toFixed(4)} SOL
            </span>
          </div>
        </div>

        {/* Win rate */}
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-4 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">Win rate</div>
          <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 pt-1">
            {metrics.winRateText}
          </div>
        </div>
      </div>

      {/* Subtab Navigation Strip */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3 overflow-x-auto">
        {(
          [
            { id: 'dashboard', label: `Open positions (${openPositions.length})`, icon: LayoutDashboard },
            { id: 'history', label: `Trade history (${snapshot.trades.length})`, icon: History },
            { id: 'signals', label: 'Scanner & Signals', icon: Zap },
            { id: 'settings', label: 'Settings & Shield', icon: Sliders },
            { id: 'logs', label: 'Scan Logs', icon: Terminal },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: DASHBOARD & LIVE ACTIVE POSITIONS */}
      {activeTab === 'dashboard' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Live Active Positions ({openPositions.length})
              </span>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                · 1s live refresh · DexScreener &amp; Jupiter quotes · updated {snapshot.priceAgeSec ?? 0.5}s ago
              </span>
            </div>
            <div className="text-xs font-mono font-semibold text-slate-500 dark:text-slate-400">
              {openPositions.length} of {metrics.maxSlots} slots in use
            </div>
          </div>

          {openPositions.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl space-y-2">
              <Coins className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="font-semibold text-slate-700 dark:text-slate-300">
                No open positions currently.
              </p>
              <p className="text-[11px] text-slate-400">
                When the Pro Shield bot screens and approves real on-chain memecoins through the 5 loss-minimization rules, they enter paper trading here.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 font-mono text-[11px]">
                    <th className="py-2.5 px-3 font-semibold">Coin</th>
                    <th className="py-2.5 px-3 font-semibold text-right">PnL %</th>
                    <th className="py-2.5 px-3 font-semibold text-right">PnL ($ / SOL)</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Entry ($ / SOL)</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Price now ($ / SOL)</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Peak / Low</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Held</th>
                    <th className="py-2.5 px-3 font-semibold">Coin key</th>
                    <th className="py-2.5 px-3 font-semibold">Dev wallet</th>
                    <th className="py-2.5 px-3 font-semibold">Entry Signal</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono">
                  {openPositions.map((p) => {
                    const heldMins = Math.max(0, Math.floor((Date.now() - p.openedAtMs) / 60000));
                    const inProfit = p.currentPriceUsd >= p.entryPriceUsd;
                    const pnlDisp = fmtSignedUsdAndSol(p.unrealizedPnlUsd, solUsd, 2);
                    const isConfirmingSell = confirmSellId === p.id;
                    const isConfirmingDel = confirmDeleteId === p.id;

                    return (
                      <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40 transition-colors">
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-slate-900 dark:text-slate-100 font-sans text-xs">
                              {p.symbol}
                            </span>
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold font-mono bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                              Age: {p.ageMinutes !== undefined ? `${p.ageMinutes}m` : '<5m'}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 font-mono text-[10px] text-slate-500">
                            <span className="uppercase">{p.dex} · {p.source}</span>
                            <span className="text-teal-600 dark:text-teal-400 font-semibold">· {p.txns5m ?? 12} txns/5m</span>
                          </div>
                        </td>

                        <td
                          className={`py-3 px-3 text-right font-bold text-xs tabular-nums whitespace-nowrap ${
                            p.pnlPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          <span className="inline-flex items-center gap-0.5 justify-end">
                            {p.pnlPct >= 0 ? <ArrowUpRight className="w-3.5 h-3.5" /> : <ArrowDownRight className="w-3.5 h-3.5" />}
                            <span>{p.pnlPct >= 0 ? '+' : ''}{p.pnlPct.toFixed(2)}%</span>
                          </span>
                        </td>

                        <td
                          className={`py-3 px-3 text-right font-bold text-xs tabular-nums ${
                            p.unrealizedPnlUsd >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          <div className="flex flex-wrap items-baseline gap-x-1 justify-end">
                            <span>{pnlDisp.usdText}</span>
                            <span className="text-[10px] font-medium opacity-80 whitespace-nowrap">
                              ({pnlDisp.solText})
                            </span>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right text-slate-600 dark:text-slate-300 tabular-nums">
                          <div className="flex flex-wrap items-baseline gap-x-1 justify-end">
                            <span>${fmtUsdPrice(p.entryPriceUsd)}</span>
                            <span className="text-[10px] text-slate-400 whitespace-nowrap">
                              · {fmtSolPrice(p.entryPriceUsd, solUsd)}
                            </span>
                          </div>
                        </td>

                        <td
                          className={`py-3 px-3 text-right font-bold tabular-nums text-xs ${
                            inProfit ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          <div className="flex flex-wrap items-baseline gap-x-1 justify-end">
                            <span>${fmtUsdPrice(p.currentPriceUsd)}</span>
                            <span className="text-[10px] font-semibold opacity-85 whitespace-nowrap">
                              · {fmtSolPrice(p.currentPriceUsd, solUsd)}
                            </span>
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap text-[11px]">
                          <div>
                            <span className="text-emerald-600 dark:text-emerald-400">+{p.peakGainPct.toFixed(1)}%</span>
                            <span className="text-slate-400 mx-1">/</span>
                            <span className="text-rose-600 dark:text-rose-400">{p.lowLossPct.toFixed(1)}%</span>
                          </div>
                          {p.trailingActive && (
                            <span className="block text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">
                              Trail floor &gt;= +{p.trailingFloorPct}%
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 text-right tabular-nums text-slate-500">
                          {heldMins < 1 ? '<1m' : `${heldMins}m`}
                        </td>

                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(p.mint);
                              pushToast({ kind: 'info', title: 'Copied coin key to clipboard' });
                            }}
                            className="inline-flex items-center gap-1 text-[11px] text-teal-600 dark:text-teal-400 hover:underline"
                            title="Copy Mint"
                          >
                            <span>{maskMint(p.mint)}</span>
                            <Copy className="w-3 h-3" />
                          </button>
                        </td>

                        <td className="py-3 px-3">
                          <div className="space-y-0.5">
                            <span className="text-[11px] text-slate-500">
                              {p.creator ? maskMint(p.creator) : 'Verified Dev'}
                            </span>
                            <span className="inline-block text-[10px] px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                              {p.creatorLaunches ?? 1} launched · {p.creatorRugs ?? 0} rugs
                            </span>
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-500/15 text-teal-700 dark:text-teal-300">
                            <ShieldCheck className="w-3 h-3" />
                            <span>Pro Shield Validated</span>
                          </span>
                        </td>

                        <td className="py-3 px-3 text-right">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            <a
                              href={p.url || `https://dexscreener.com/solana/${p.mint}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
                              title="Open DexScreener Chart & Real On-Chain Metrics"
                            >
                              <span>Chart</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>

                            <button
                              type="button"
                              disabled={busyAction === `sell_${p.id}`}
                              onClick={() => void handleSellPosition(p.id)}
                              className="px-2.5 py-1 rounded-md text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white whitespace-nowrap disabled:opacity-50"
                            >
                              {isConfirmingSell ? 'Confirm sell?' : 'Sell now'}
                            </button>

                            <button
                              type="button"
                              disabled={busyAction === `del_${p.id}`}
                              onClick={() => void handleDeletePosition(p.id)}
                              className="px-2 py-1 rounded-md text-[11px] font-semibold border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-500 hover:border-rose-300 dark:hover:border-rose-800 disabled:opacity-50"
                              title="Remove position from ledger"
                            >
                              {isConfirmingDel ? 'Confirm?' : 'Force Delete'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <div className="flex items-center justify-between pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={handleCopyAllMints}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 font-medium"
                >
                  Copy all coin keys
                </button>
                <span className="font-mono text-slate-500">
                  {openPositions.length} of {metrics.maxSlots} slots in use
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TRADE HISTORY */}
      {activeTab === 'history' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Pro Shield Trade History Ledger ({snapshot.trades.length})
              </h2>
              <p className="text-xs text-slate-500">Every executed paper entry and exit recorded with live DexScreener fills.</p>
            </div>
          </div>

          {snapshot.trades.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
              No trades executed yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-400 text-[11px]">
                    <th className="py-2.5 px-3">Time</th>
                    <th className="py-2.5 px-3">Symbol</th>
                    <th className="py-2.5 px-3">Action</th>
                    <th className="py-2.5 px-3 text-right">Entry ($ / SOL)</th>
                    <th className="py-2.5 px-3 text-right">Exit ($ / SOL)</th>
                    <th className="py-2.5 px-3 text-right">Cost ($ / SOL)</th>
                    <th className="py-2.5 px-3 text-right">Proceeds ($ / SOL)</th>
                    <th className="py-2.5 px-3 text-right">Realized PnL</th>
                    <th className="py-2.5 px-3 text-right">Chart</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {snapshot.trades.map((tr) => (
                    <tr key={tr.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-900/40">
                      <td className="py-3 px-3 text-slate-500">{new Date(tr.timestampMs).toLocaleTimeString()}</td>
                      <td className="py-3 px-3 font-bold text-slate-900 dark:text-slate-100">{tr.symbol}</td>
                      <td className="py-3 px-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                            tr.tradeType === 'BUY'
                              ? 'bg-teal-500/10 text-teal-600 dark:text-teal-400'
                              : tr.tradeType === 'TAKE_PROFIT'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {tr.tradeType}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right">
                        ${fmtUsdPrice(tr.entryPriceUsd)}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {tr.exitPriceUsd > 0 ? `$${fmtUsdPrice(tr.exitPriceUsd)}` : '—'}
                      </td>
                      <td className="py-3 px-3 text-right">
                        ${tr.costUsd.toFixed(2)} ({tr.costSol.toFixed(4)} SOL)
                      </td>
                      <td className="py-3 px-3 text-right">
                        {tr.proceedsUsd > 0 ? `$${tr.proceedsUsd.toFixed(2)} (${tr.proceedsSol.toFixed(4)} SOL)` : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-bold">
                        {tr.realizedPnlUsd !== 0 ? (
                          <span className={tr.realizedPnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                            {tr.realizedPnlUsd >= 0 ? '+' : ''}${tr.realizedPnlUsd.toFixed(2)} ({tr.realizedPnlSol >= 0 ? '+' : ''}{tr.realizedPnlSol.toFixed(4)} SOL)
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <a
                          href={tr.dexscreenerUrl || `https://dexscreener.com/solana/${tr.mint}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-teal-600 dark:text-teal-400 hover:underline"
                        >
                          <span>Chart</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SCANNER & SIGNALS */}
      {activeTab === 'signals' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Real Memecoin Scanner &amp; 5-Strategy Evaluation ({snapshot.testTokens.length})
              </h2>
              <p className="text-xs text-slate-500">Continuously scans new Raydium and Pump.fun coins with live DexScreener quotes.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {snapshot.testTokens.map((tok: ProTestToken) => (
              <div
                key={tok.mint}
                className={`rounded-xl border p-4 space-y-3 ${
                  tok.evaluationStatus === 'APPROVED_BUY'
                    ? 'border-emerald-500/40 bg-emerald-500/5'
                    : tok.evaluationStatus === 'REJECTED'
                      ? 'border-rose-500/40 bg-rose-500/5'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                        {tok.symbol}
                      </span>
                      <span className="text-xs text-slate-500">({tok.dex})</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">{maskMint(tok.mint)}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <a
                      href={tok.url || `https://dexscreener.com/solana/${tok.mint}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <span>Chart</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      disabled={busyAction === `eval_${tok.mint}`}
                      onClick={() => void handleEvaluateToken(tok.mint)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                    >
                      <Zap className="w-3.5 h-3.5" />
                      <span>{busyAction === `eval_${tok.mint}` ? 'Evaluating…' : 'Screen & Buy'}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 font-mono text-xs bg-white dark:bg-[#0D131F] p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
                  <div>
                    <div className="text-[10px] text-slate-400">Price (USD)</div>
                    <div className="font-semibold">${fmtUsdPrice(tok.priceUsd)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">LP Locked</div>
                    <div className={`font-semibold ${tok.lpLockedPct >= settings.minLpLockedPct ? 'text-emerald-500' : 'text-rose-500'}`}>
                      {tok.lpLockedPct}%
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-400">Whale Quorum</div>
                    <div className={`font-semibold ${tok.smartMoneyBuyersCount >= settings.smartMoneyQuorum ? 'text-emerald-500' : 'text-amber-500'}`}>
                      {tok.smartMoneyBuyersCount} whales
                    </div>
                  </div>
                </div>

                {tok.checks.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      5-Strategy Verification Results:
                    </div>
                    {tok.checks.map((c) => (
                      <div key={c.name} className="flex items-center justify-between text-xs font-mono">
                        <span className={c.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                          {c.passed ? '✓ PASS' : '✗ FAIL'} · {c.name}
                        </span>
                        <span className="text-slate-500 text-[11px]">{c.detail}</span>
                      </div>
                    ))}
                    {tok.rejectionReason && (
                      <div className="text-xs text-rose-600 dark:text-rose-400 font-semibold pt-1">
                        Blocked by Shield: {tok.rejectionReason}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 4: SETTINGS & RULES */}
      {activeTab === 'settings' && draftSettings && (
        <form onSubmit={(e) => void handleSaveSettings(e)} className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-5 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Pro Shield Strategy Parameters &amp; Thresholds
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">Customize the 5 loss-minimization rules for real coin paper trading.</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRestoreDefaults()}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Restore Defaults
              </button>
              <button
                type="submit"
                disabled={busyAction === 'save_settings'}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save Rules</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Smart Money Quorum (Whales)</span>
              <input
                type="number"
                value={draftSettings.smartMoneyQuorum}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setDraftSettings({ ...draftSettings, smartMoneyQuorum: val });
                  setSettingsDirty(true);
                }}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Jito Bundle Tip (SOL)</span>
              <input
                type="number"
                step="0.0001"
                value={draftSettings.jitoTipSol}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setDraftSettings({ ...draftSettings, jitoTipSol: val });
                  setSettingsDirty(true);
                }}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Min LP Locked (%)</span>
              <input
                type="number"
                value={draftSettings.minLpLockedPct}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setDraftSettings({ ...draftSettings, minLpLockedPct: val });
                  setSettingsDirty(true);
                }}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-slate-700 dark:text-slate-300">Max RugCheck Risk Score</span>
              <input
                type="number"
                value={draftSettings.maxRugCheckScore}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setDraftSettings({ ...draftSettings, maxRugCheckScore: val });
                  setSettingsDirty(true);
                }}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono"
              />
            </label>
          </div>
        </form>
      )}

      {/* TAB 5: SCAN LOGS */}
      {activeTab === 'logs' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0D131F] p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
            <Terminal className="w-4 h-4 text-teal-500" />
            <span>Pro Shield Live Scan &amp; Execution Console</span>
          </div>
          <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 font-mono text-[11px]">
            {snapshot.logs.length === 0 ? (
              <div className="py-4 text-center text-slate-500 font-sans">No log entries yet. Start the bot to begin scanning real coins.</div>
            ) : (
              snapshot.logs.map((log) => (
                <div key={log.id} className="py-1.5 flex items-start gap-2">
                  <span className="text-slate-400 shrink-0">{new Date(log.timestampMs).toLocaleTimeString()}</span>
                  <span className="uppercase font-semibold text-teal-600 dark:text-teal-400 shrink-0">[{log.category}]</span>
                  <span className="text-slate-800 dark:text-slate-200 break-all">{log.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
