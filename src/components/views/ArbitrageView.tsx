import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Square,
  Wallet,
  Zap,
} from 'lucide-react';
import { useBotStore } from '../../store/useBotStore';
import type {
  ArbDiscoveredToken,
  ArbLogCategory,
  ArbOpportunity,
  ArbSettings,
  ArbStatusSnapshot,
} from '../../types';
import { formatPct, formatSol, formatTokenPriceUsd, formatUsd, maskMint } from '../ui/Primitives';

type ArbSubTab = 'dashboard' | 'tokens' | 'scanner' | 'positions' | 'history' | 'settings' | 'logs';

const LOG_CATEGORIES: Array<{ id: 'all' | ArbLogCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'application', label: 'Application' },
  { id: 'scanner', label: 'Scanner' },
  { id: 'security', label: 'Security' },
  { id: 'opportunity', label: 'Opportunity' },
  { id: 'transaction', label: 'Transaction' },
  { id: 'trade', label: 'Trade' },
  { id: 'error', label: 'Error' },
  { id: 'reconciliation', label: 'Reconciliation' },
];

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function formatTime(ms: number | null | undefined): string {
  if (!ms) return '—';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function ArbitrageView() {
  const { apiFetch, apiToken, pushToast, colorBlindSafe } = useBotStore();
  const [snapshot, setSnapshot] = useState<ArbStatusSnapshot | null>(null);
  const [subTab, setSubTab] = useState<ArbSubTab>('dashboard');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [liveConfirmOpen, setLiveConfirmOpen] = useState(false);
  const [liveConfirmInput, setLiveConfirmInput] = useState('');
  const [expandedMint, setExpandedMint] = useState<string | null>(null);
  const [logCategory, setLogCategory] = useState<'all' | ArbLogCategory>('all');
  const [logSearch, setLogSearch] = useState('');
  const [draftSettings, setDraftSettings] = useState<ArbSettings | null>(null);
  const [settingsDirty, setSettingsDirty] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const data = await apiFetch<ArbStatusSnapshot>('/api/arbitrage/status');
      if (data?.ok) {
        setSnapshot(data);
        setDraftSettings((prev) => (prev && settingsDirty ? prev : data.settings));
      }
    } catch {
      // Keep previous snapshot cleanly on transient polling failures
    }
  }, [apiFetch, settingsDirty]);

  useEffect(() => {
    void fetchStatus();
    const timer = setInterval(() => {
      void fetchStatus();
    }, 2500);
    return () => clearInterval(timer);
  }, [fetchStatus]);

  const metrics = snapshot?.metrics;
  const wallet = snapshot?.wallet;
  const settings = snapshot?.settings;
  const mode = metrics?.mode ?? 'paper';
  const isRunning = Boolean(metrics?.running);

  const handleStartStop = async () => {
    const action = isRunning ? 'stop' : 'start';
    setBusyAction(action);
    try {
      const res = await apiFetch<{ ok: boolean; message?: string; error?: string; status?: ArbStatusSnapshot }>(
        '/api/arbitrage/control',
        { method: 'POST', body: JSON.stringify({ action }) }
      );
      if (res.status) setSnapshot(res.status);
      pushToast({
        kind: res.ok ? (action === 'start' ? 'success' : 'info') : 'error',
        title: res.message || res.error || `Arbitrage ${action}ed`,
      });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Action failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleScanOnce = async () => {
    setBusyAction('scan');
    try {
      const res = await apiFetch<{
        ok: boolean;
        discoveredCount: number;
        evaluatedCount: number;
        status?: ArbStatusSnapshot;
      }>('/api/arbitrage/scan-once', { method: 'POST', body: JSON.stringify({ autoExecute: false }) });
      if (res.status) setSnapshot(res.status);
      pushToast({
        kind: 'info',
        title: 'Arbitrage scan completed',
        body: `${res.discoveredCount} new launch tokens scanned · ${res.evaluatedCount} multi-pool routes evaluated.`,
      });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Scan failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleReconcile = async () => {
    setBusyAction('reconcile');
    try {
      const res = await apiFetch<{ ok: boolean; status?: ArbStatusSnapshot }>('/api/arbitrage/reconcile', {
        method: 'POST',
        body: '{}',
      });
      if (res.status) setSnapshot(res.status);
      pushToast({ kind: 'success', title: 'Wallets reconciled against Solana RPC' });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Reconciliation failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleModeSwitch = async (target: 'paper' | 'live', confirmLive = false) => {
    if (target === 'live' && !confirmLive) {
      setLiveConfirmInput('');
      setLiveConfirmOpen(true);
      return;
    }
    setBusyAction('mode');
    try {
      const res = await apiFetch<{ ok: boolean; message?: string; error?: string; status?: ArbStatusSnapshot }>(
        '/api/arbitrage/mode',
        { method: 'POST', body: JSON.stringify({ mode: target, confirmLive }) }
      );
      if (res.status) {
        setSnapshot(res.status);
        setDraftSettings(res.status.settings);
        setSettingsDirty(false);
      }
      if (res.ok) {
        setLiveConfirmOpen(false);
        pushToast({ kind: target === 'live' ? 'warn' : 'info', title: res.message || `Mode: ${target.toUpperCase()}` });
      } else {
        pushToast({ kind: 'error', title: 'Mode switch blocked', body: res.error });
      }
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Mode switch failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecuteOpportunity = async (opp: ArbOpportunity) => {
    setBusyAction(`exec_${opp.id}`);
    try {
      const res = await apiFetch<{ ok: boolean; error?: string; status?: ArbStatusSnapshot }>(
        '/api/arbitrage/execute',
        { method: 'POST', body: JSON.stringify({ opportunityId: opp.id }) }
      );
      if (res.status) setSnapshot(res.status);
      pushToast({
        kind: res.ok ? 'success' : 'error',
        title: res.ok ? `Executed ${opp.symbol} arbitrage` : `Execution blocked for ${opp.symbol}`,
        body: res.error,
      });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Execution error' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetPaper = async () => {
    setBusyAction('reset_paper');
    try {
      const res = await apiFetch<{ ok: boolean; status?: ArbStatusSnapshot }>('/api/arbitrage/reset-paper', {
        method: 'POST',
        body: '{}',
      });
      if (res.status) setSnapshot(res.status);
      pushToast({ kind: 'info', title: 'PAPER arbitrage account reset to 2.0000 SOL' });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Reset failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftSettings) return;
    setBusyAction('save_settings');
    try {
      const { mode: _omitMode, ...patch } = draftSettings;
      const res = await apiFetch<{ ok: boolean; error?: string; status?: ArbStatusSnapshot }>(
        '/api/arbitrage/settings',
        { method: 'POST', body: JSON.stringify({ settings: patch }) }
      );
      if (res.status) {
        setSnapshot(res.status);
        setDraftSettings(res.status.settings);
      }
      if (res.ok) {
        setSettingsDirty(false);
        pushToast({ kind: 'success', title: 'Arbitrage settings saved' });
      } else {
        pushToast({ kind: 'error', title: 'Settings validation error', body: res.error });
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
      const res = await apiFetch<{ ok: boolean; status?: ArbStatusSnapshot }>('/api/arbitrage/reset-defaults', {
        method: 'POST',
        body: '{}',
      });
      if (res.status) {
        setSnapshot(res.status);
        setDraftSettings(res.status.settings);
        setSettingsDirty(false);
      }
      pushToast({ kind: 'info', title: 'Restored default safe PAPER arbitrage settings' });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Reset defaults failed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportCsv = async () => {
    try {
      const resp = await fetch(`/api/arbitrage/export-csv?mode=${mode}`, {
        headers: { 'x-api-token': apiToken || '' },
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const text = await resp.text();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `arbitrage-${mode}-trades.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      pushToast({ kind: 'success', title: `Exported ${mode.toUpperCase()} arbitrage CSV` });
    } catch (err) {
      pushToast({ kind: 'error', title: err instanceof Error ? err.message : 'Export failed' });
    }
  };

  const filteredLogs = useMemo(() => {
    const all = snapshot?.logs ?? [];
    const q = logSearch.trim().toLowerCase();
    return all.filter((item) => {
      if (logCategory !== 'all' && item.category !== logCategory) return false;
      if (q && !item.message.toLowerCase().includes(q) && !item.category.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [snapshot?.logs, logCategory, logSearch]);

  const setNumField = (key: keyof ArbSettings, raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    setDraftSettings((prev) => (prev ? { ...prev, [key]: val } : prev));
    setSettingsDirty(true);
  };

  const setBoolField = (key: keyof ArbSettings, checked: boolean) => {
    setDraftSettings((prev) => (prev ? { ...prev, [key]: checked } : prev));
    setSettingsDirty(true);
  };

  const setTextField = (key: keyof ArbSettings, val: string) => {
    setDraftSettings((prev) => (prev ? { ...prev, [key]: val } : prev));
    setSettingsDirty(true);
  };

  if (!snapshot || !metrics || !wallet || !settings) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-8 text-sm text-slate-500 dark:text-slate-400">
        Loading standalone Spot Arbitrage workspace…
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Standalone Header Bar */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-4 lg:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display font-bold text-xl tracking-tight text-slate-900 dark:text-slate-100">
                Spot Arbitrage Engine
              </h1>
              <span className="text-slate-400 dark:text-slate-600">·</span>
              <span
                className={`font-mono text-xs font-bold uppercase ${
                  mode === 'live' ? 'text-rose-600 dark:text-rose-400' : 'text-teal-600 dark:text-teal-400'
                }`}
              >
                {mode === 'live' ? 'LIVE MAINNET' : 'PAPER SIMULATION'}
              </span>
              <span className="text-slate-400 dark:text-slate-600">·</span>
              <span
                className={`font-mono text-xs font-semibold ${
                  isRunning ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {isRunning ? `RUNNING (${formatDuration(metrics.uptimeSec)})` : 'STOPPED'}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Isolated Python spot-only cross-DEX arbitrage for new Solana launches · Single atomic v0 transactions only (no leverage, borrowing, or split unprotected legs).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Independent Mode Switch */}
            <div
              role="group"
              aria-label="Arbitrage Execution Mode"
              className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/80 p-0.5"
            >
              <button
                type="button"
                disabled={isRunning || busyAction === 'mode'}
                onClick={() => void handleModeSwitch('paper')}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                  mode === 'paper'
                    ? 'bg-teal-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                PAPER
              </button>
              <button
                type="button"
                disabled={isRunning || busyAction === 'mode'}
                onClick={() => void handleModeSwitch('live', false)}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                  mode === 'live'
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400'
                }`}
              >
                LIVE
              </button>
            </div>

            <button
              type="button"
              disabled={busyAction === 'start' || busyAction === 'stop'}
              onClick={() => void handleStartStop()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                isRunning
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90'
                  : 'bg-teal-600 hover:bg-teal-700 text-white'
              }`}
            >
              {isRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isRunning ? 'Stop Arbitrage' : 'Start Arbitrage'}</span>
            </button>

            <button
              type="button"
              disabled={busyAction === 'scan'}
              onClick={() => void handleScanOnce()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Zap className="w-3.5 h-3.5 text-teal-500" />
              <span>{busyAction === 'scan' ? 'Scanning…' : 'Scan Once'}</span>
            </button>

            <button
              type="button"
              disabled={busyAction === 'reconcile'}
              onClick={() => void handleReconcile()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'reconcile' ? 'animate-spin' : ''}`} />
              <span>Reconcile Wallets</span>
            </button>

            {mode === 'paper' && (
              <button
                type="button"
                disabled={isRunning || busyAction === 'reset_paper'}
                onClick={() => void handleResetPaper()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Paper</span>
              </button>
            )}
          </div>
        </div>

        {/* Wallet Separation Status Line */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <Wallet className="w-3.5 h-3.5 text-slate-400" />
              <span>Monitor Wallet (Read-Only):</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {wallet.monitorWalletAddress ? maskMint(wallet.monitorWalletAddress) : 'Not set'}
              </span>
              <span className="font-mono tabular-nums text-slate-500">
                ({wallet.monitorWalletBalanceSol !== null ? formatSol(wallet.monitorWalletBalanceSol) : '—'})
              </span>
            </span>

            <span className="text-slate-300 dark:text-slate-700">|</span>

            <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
              <ShieldCheck
                className={`w-3.5 h-3.5 ${
                  wallet.tradingWalletUnlocked ? 'text-emerald-500' : 'text-amber-500'
                }`}
              />
              <span>Trading Wallet (Signer):</span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                {wallet.tradingWalletMasked}
              </span>
              <span className="font-mono tabular-nums text-slate-500">
                ({wallet.tradingWalletBalanceSol !== null ? formatSol(wallet.tradingWalletBalanceSol) : '—'})
              </span>
              <span
                className={`font-mono text-[11px] uppercase font-semibold ${
                  wallet.tradingWalletUnlocked
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {wallet.tradingWalletUnlocked ? 'UNLOCKED' : 'LOCKED'}
              </span>
            </span>
          </div>

          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            Python: {snapshot.pythonInfo} · Last Reconcile: {formatTime(wallet.lastReconciledAtMs)}
          </div>
        </div>

        {wallet.sameAddressConflict && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              Wallet Separation Warning: Monitoring wallet public key matches your trading wallet. Set a distinct read-only monitor address or clear it before enabling LIVE trading.
            </span>
          </div>
        )}
      </section>

      {/* 7 Sub-Tab Navigation */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800 pb-2">
        {(
          [
            { id: 'dashboard', label: 'Dashboard' },
            { id: 'tokens', label: `New Tokens (${snapshot.discoveredTokens.length})` },
            { id: 'scanner', label: `Arbitrage Scanner (${snapshot.opportunities.length})` },
            { id: 'positions', label: `Positions (${snapshot.positions.length})` },
            { id: 'history', label: `Trade History (${snapshot.trades.length})` },
            { id: 'settings', label: 'Settings' },
            { id: 'logs', label: `Logs (${snapshot.logs.length})` },
          ] as Array<{ id: ArbSubTab; label: string }>
        ).map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 1. DASHBOARD SUB-TAB */}
      {subTab === 'dashboard' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <KpiBox label="Available Balance" value={formatSol(metrics.availableSol)} sub={metrics.solPriceUsd ? formatUsd(metrics.availableSol * metrics.solPriceUsd) : 'SOL'} />
            <KpiBox label="Starting Capital" value={formatSol(metrics.startingCapitalSol)} sub={`${mode.toUpperCase()} baseline`} />
            <KpiBox label="Invested Capital" value={formatSol(metrics.investedCapitalSol)} sub="In open positions" />
            <KpiBox label="Open Positions" value={`${metrics.openPositionsCount} / ${settings.maxSimultaneousPositions}`} sub="Spot atomic exposure" />
            <KpiBox
              label="Realized PnL"
              value={`${metrics.realizedPnlSol >= 0 ? '+' : ''}${metrics.realizedPnlSol.toFixed(5)} SOL`}
              tone={metrics.realizedPnlSol > 0 ? 'pos' : metrics.realizedPnlSol < 0 ? 'neg' : 'neutral'}
              sub={metrics.solPriceUsd ? formatUsd(metrics.realizedPnlSol * metrics.solPriceUsd) : 'Net after fees'}
            />
            <KpiBox
              label="Unrealized PnL"
              value={`${metrics.unrealizedPnlSol >= 0 ? '+' : ''}${metrics.unrealizedPnlSol.toFixed(5)} SOL`}
              tone={metrics.unrealizedPnlSol > 0 ? 'pos' : metrics.unrealizedPnlSol < 0 ? 'neg' : 'neutral'}
              sub="Marked positions"
            />
            <KpiBox label="Total Tx Fees Paid" value={formatSol(metrics.totalTxFeesSol, 5)} sub="Includes failed/reverted fees" />
            <KpiBox
              label="Daily PnL"
              value={`${metrics.dailyPnlSol >= 0 ? '+' : ''}${metrics.dailyPnlSol.toFixed(5)} SOL`}
              tone={metrics.dailyPnlSol > 0 ? 'pos' : metrics.dailyPnlSol < 0 ? 'neg' : 'neutral'}
              sub={`Loss cap -${settings.maxDailyLossSol} SOL`}
            />
            <KpiBox label="Daily Expenditure" value={formatSol(metrics.dailyExpenditureSol, 4)} sub={`Cap ${settings.maxDailyExpenditureSol} SOL`} />
            <KpiBox label="Opportunities Detected" value={String(metrics.opportunitiesDetected)} sub="Quoted >=2 pools" />
            <KpiBox label="Opportunities Rejected" value={String(metrics.opportunitiesRejected)} sub="Filtered by fee/risk/atomic" />
            <KpiBox label="Executed Trades" value={String(metrics.executedTrades)} sub={`${mode.toUpperCase()} fills`} />
            <KpiBox
              label="Failed Transactions"
              value={`${metrics.failedTransactions} / ${settings.maxFailedTransactions}`}
              tone={metrics.failedTransactions >= settings.maxFailedTransactions ? 'neg' : 'neutral'}
              sub="Circuit breaker threshold"
            />
            <KpiBox label="Last Scan & Runtime" value={formatTime(metrics.lastScanAtMs)} sub={`Runtime ${formatDuration(metrics.uptimeSec)}`} />
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Latest Arbitrage Evaluation &amp; Execution Policy
              </h2>
              <span className="font-mono text-xs text-slate-500">
                Atomic Single-Tx: {settings.requireAtomicExecution ? 'REQUIRED' : 'OPTIONAL'} · Strict Security: {settings.requireStrictSecurity ? 'FAIL-CLOSED' : 'RELAXED'}
              </span>
            </div>
            {snapshot.opportunities.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                No cross-DEX routes evaluated yet. Click <span className="font-semibold text-slate-700 dark:text-slate-200">Scan Once</span> or <span className="font-semibold text-slate-700 dark:text-slate-200">Start Arbitrage</span> to begin discovering new multi-pool Solana launches.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Token</th>
                      <th className="py-2 pr-3">Route (DEX A → DEX B)</th>
                      <th className="py-2 pr-3 text-right">Size</th>
                      <th className="py-2 pr-3 text-right">Net Est.</th>
                      <th className="py-2 pr-3">Atomic Sim</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                    {snapshot.opportunities.slice(0, 6).map((opp) => (
                      <tr key={opp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-slate-100">
                          {opp.symbol} <span className="font-mono font-normal text-slate-500">{maskMint(opp.mint)}</span>
                        </td>
                        <td className="py-2.5 pr-3 font-mono">
                          {opp.dexA} <ArrowRight className="inline w-3 h-3 mx-0.5 text-slate-400" /> {opp.dexB}
                        </td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{opp.tradeSizeSol.toFixed(4)} SOL</td>
                        <td
                          className={`py-2.5 pr-3 text-right font-mono tabular-nums font-semibold ${
                            opp.estimatedNetProfitSol > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {opp.estimatedNetProfitSol >= 0 ? '+' : ''}
                          {opp.estimatedNetProfitSol.toFixed(6)} SOL
                        </td>
                        <td className="py-2.5 pr-3 font-mono">
                          {opp.atomicSupported && opp.simulatedOk ? (
                            <span className="text-emerald-600 dark:text-emerald-400">ATOMIC + SIM OK</span>
                          ) : (
                            <span className="text-rose-600 dark:text-rose-400">NO ATOMIC</span>
                          )}
                        </td>
                        <td className="py-2.5">
                          <span className="font-mono font-semibold">{opp.status}</span>
                          {opp.rejectionReason && (
                            <span className="ml-2 text-slate-500 dark:text-slate-400">· {opp.rejectionReason}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. NEWLY LAUNCHED TOKENS SUB-TAB */}
      {subTab === 'tokens' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              Newly Launched Tokens &amp; Multi-Pool Discovery ({snapshot.discoveredTokens.length})
            </span>
            <span className="text-slate-500">Click any row to inspect individual security checks &amp; pool breakdown</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">Token</th>
                  <th className="py-2.5 px-3">Primary Pool / DEX</th>
                  <th className="py-2.5 px-3 text-right">Pools</th>
                  <th className="py-2.5 px-3 text-right">Created / Age</th>
                  <th className="py-2.5 px-3 text-right">Liquidity &amp; Δ</th>
                  <th className="py-2.5 px-3 text-right">Volume 24h</th>
                  <th className="py-2.5 px-3 text-right">Price / 5m</th>
                  <th className="py-2.5 px-3">Security</th>
                  <th className="py-2.5 px-3 text-right">Risk</th>
                  <th className="py-2.5 px-3">Arb Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {snapshot.discoveredTokens.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-slate-500">
                      No new launch tokens cached yet. Run a scan to discover Pump.fun, PumpSwap, Raydium, Orca &amp; Meteora pools.
                    </td>
                  </tr>
                ) : (
                  snapshot.discoveredTokens.map((tok: ArbDiscoveredToken) => {
                    const isOpen = expandedMint === tok.mint;
                    return (
                      <React.Fragment key={tok.mint}>
                        <tr
                          onClick={() => setExpandedMint(isOpen ? null : tok.mint)}
                          className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                              {isOpen ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
                              <span>{tok.symbol}</span>
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 pl-5">{maskMint(tok.mint)}</div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-mono text-slate-800 dark:text-slate-200">{tok.primaryDex}</div>
                            <div className="font-mono text-[11px] text-slate-500">{maskMint(tok.primaryPoolAddress)}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums">
                            <span className={tok.poolsCount >= 2 ? 'text-teal-600 dark:text-teal-400' : 'text-slate-500'}>
                              {tok.poolsCount}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <div>{formatTime(tok.poolCreatedAtMs)}</div>
                            <div className="text-[11px] text-slate-500">{tok.ageMinutes.toFixed(1)}m</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <div>{formatUsd(tok.liquidityUsd, true)}</div>
                            <div
                              className={`text-[11px] ${
                                tok.liquidityDeltaPct > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : tok.liquidityDeltaPct < 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-slate-500'
                              }`}
                            >
                              {formatPct(tok.liquidityDeltaPct)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {formatUsd(tok.volume24hUsd, true)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <div>{formatTokenPriceUsd(tok.priceUsd)}</div>
                            <div
                              className={`text-[11px] ${
                                tok.priceChange5mPct >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {formatPct(tok.priceChange5mPct)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold">
                            {tok.securityStatus === 'PASS' ? (
                              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                                {colorBlindSafe && <CheckCircle2 className="w-3.5 h-3.5" />}
                                PASS
                              </span>
                            ) : tok.securityStatus === 'REJECT' ? (
                              <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                                <ShieldAlert className="w-3.5 h-3.5" />
                                REJECT
                              </span>
                            ) : (
                              <span className="text-slate-500">PENDING</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            {tok.riskScore !== null ? `${tok.riskScore}/100` : '—'}
                          </td>
                          <td className="py-2.5 px-3 max-w-[240px] truncate text-slate-600 dark:text-slate-300">
                            {tok.arbStatus}
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-slate-50/70 dark:bg-slate-900/50">
                            <td colSpan={10} className="p-4 space-y-3">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                                    Detected Liquidity Pools ({tok.pools.length})
                                  </div>
                                  <div className="space-y-1 font-mono text-[11px]">
                                    {tok.pools.map((p) => (
                                      <div key={p.poolAddress} className="flex items-center justify-between gap-2">
                                        <span>
                                          {p.dex} ({p.poolType}) · {maskMint(p.poolAddress)}
                                        </span>
                                        <span>
                                          Liq {formatUsd(p.liquidityUsd, true)} · {p.priceSol.toFixed(9)} SOL
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                                <div>
                                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">
                                    Security Verification Matrix
                                  </div>
                                  {tok.securityChecks.length === 0 ? (
                                    <p className="text-xs text-slate-500">Audit not yet run (only multi-pool routes enter full audit).</p>
                                  ) : (
                                    <div className="space-y-1 text-[11px]">
                                      {tok.securityChecks.map((c) => (
                                        <div key={c.name} className="flex items-center justify-between gap-2">
                                          <span
                                            className={`font-medium ${
                                              c.passed ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                                            }`}
                                          >
                                            {c.passed ? 'PASS' : !c.available ? 'MISSING' : 'FAIL'} · {c.name}
                                          </span>
                                          <span className="font-mono text-slate-500">{c.detail}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. ARBITRAGE SCANNER SUB-TAB */}
      {subTab === 'scanner' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              Cross-DEX Arbitrage Scanner &amp; Quote Simulator ({snapshot.opportunities.length})
            </span>
            <span className="text-slate-500">Routes require executable Leg 1 + Leg 2 quotes, positive net profit after all fees, and verified atomic single-tx</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">Token</th>
                  <th className="py-2.5 px-3">Pool A → Pool B</th>
                  <th className="py-2.5 px-3 text-right">Buy Quote / Sell Quote</th>
                  <th className="py-2.5 px-3 text-right">Size / Gross</th>
                  <th className="py-2.5 px-3 text-right">Tx &amp; Fee Costs</th>
                  <th className="py-2.5 px-3 text-right">Net Profit</th>
                  <th className="py-2.5 px-3 text-right">Slip / Impact</th>
                  <th className="py-2.5 px-3">Atomic / Sim</th>
                  <th className="py-2.5 px-3">Status / Quote Time</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {snapshot.opportunities.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-slate-500">
                      No arbitrage opportunities evaluated yet. Run a scan to inspect cross-pool executable spreads.
                    </td>
                  </tr>
                ) : (
                  snapshot.opportunities.map((opp) => (
                    <tr key={opp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900 dark:text-slate-100">{opp.symbol}</div>
                        <div className="font-mono text-[11px] text-slate-500">{maskMint(opp.mint)}</div>
                      </td>
                      <td className="py-2.5 px-3 font-mono">
                        <div>
                          {opp.dexA} → {opp.dexB}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {maskMint(opp.poolA)} → {maskMint(opp.poolB)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div>{opp.buyQuoteTokensOut.toLocaleString(undefined, { maximumFractionDigits: 2 })} tok</div>
                        <div className="text-[11px] text-slate-500">{opp.sellQuoteSolOut.toFixed(6)} SOL</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div>{opp.tradeSizeSol.toFixed(4)} SOL</div>
                        <div className="text-[11px] text-slate-500">
                          {opp.expectedGrossProfitSol >= 0 ? '+' : ''}
                          {opp.expectedGrossProfitSol.toFixed(6)} SOL
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div>{opp.estimatedTxCostsSol.toFixed(6)} SOL</div>
                        <div className="text-[11px] text-slate-500">
                          base {opp.baseTxFeeSol.toFixed(5)} + prio {opp.priorityFeeSol.toFixed(5)}
                        </div>
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          opp.estimatedNetProfitSol > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        <div>
                          {opp.estimatedNetProfitSol >= 0 ? '+' : ''}
                          {opp.estimatedNetProfitSol.toFixed(6)} SOL
                        </div>
                        <div className="text-[11px] opacity-80">{formatPct(opp.estimatedNetProfitPct)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div>{(opp.slippageBps / 100).toFixed(2)}% slip</div>
                        <div className="text-[11px] text-slate-500">
                          imp {opp.priceImpactBuyPct.toFixed(2)}% / {opp.priceImpactSellPct.toFixed(2)}%
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[11px]">
                        <div className={opp.atomicSupported && opp.simulatedOk ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                          {opp.atomicSupported && opp.simulatedOk ? 'ATOMIC + SIM OK' : 'FAILED / UNSUPPORTED'}
                        </div>
                        {opp.simulationUnits && <div className="text-slate-500">{opp.simulationUnits.toLocaleString()} CU</div>}
                      </td>
                      <td className="py-2.5 px-3 max-w-[200px]">
                        <div className="font-mono font-semibold">{opp.status}</div>
                        <div className="text-[11px] text-slate-500 truncate" title={opp.rejectionReason || ''}>
                          {opp.rejectionReason || formatTime(opp.quoteTimestampMs)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          disabled={opp.status !== 'EXECUTABLE' || busyAction === `exec_${opp.id}`}
                          onClick={() => void handleExecuteOpportunity(opp)}
                          className="px-2.5 py-1 rounded-md text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                          {busyAction === `exec_${opp.id}` ? 'Running…' : 'Execute'}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. POSITIONS SUB-TAB */}
      {subTab === 'positions' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              Arbitrage Positions ({snapshot.positions.length})
            </span>
            <span className="text-slate-500">Atomic swaps close inside a single transaction; any manual-review residuals appear here.</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">Token</th>
                  <th className="py-2.5 px-3 text-right">Entry Price</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3 text-right">Size (SOL)</th>
                  <th className="py-2.5 px-3 text-right">Fees</th>
                  <th className="py-2.5 px-3 text-right">Est. Value</th>
                  <th className="py-2.5 px-3 text-right">Unrealized PnL</th>
                  <th className="py-2.5 px-3">Status &amp; Signatures</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {snapshot.positions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      Zero open residual positions. Atomic arbitrage swaps enter and exit inside a single confirmed transaction.
                    </td>
                  </tr>
                ) : (
                  snapshot.positions.map((pos) => (
                    <tr key={pos.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 font-mono tabular-nums">
                      <td className="py-2.5 px-3 font-sans">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">{pos.symbol}</span>{' '}
                        <span className="font-mono text-slate-500">{maskMint(pos.mint)}</span>
                      </td>
                      <td className="py-2.5 px-3 text-right">{pos.entryPriceSol.toFixed(9)}</td>
                      <td className="py-2.5 px-3 text-right">{pos.entryAmountTokens.toLocaleString()}</td>
                      <td className="py-2.5 px-3 text-right">{pos.positionSizeSol.toFixed(4)}</td>
                      <td className="py-2.5 px-3 text-right">{pos.actualTxFeesSol.toFixed(6)}</td>
                      <td className="py-2.5 px-3 text-right">{pos.currentEstimatedValueSol.toFixed(4)}</td>
                      <td className={`py-2.5 px-3 text-right font-semibold ${pos.unrealizedPnlSol >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {pos.unrealizedPnlSol >= 0 ? '+' : ''}
                        {pos.unrealizedPnlSol.toFixed(6)} SOL
                      </td>
                      <td className="py-2.5 px-3">
                        {pos.status} · {pos.txSignatures.map(maskMint).join(', ')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. TRADE HISTORY SUB-TAB */}
      {subTab === 'history' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              {mode.toUpperCase()} Arbitrage Trade History ({snapshot.trades.length})
            </span>
            <button
              type="button"
              onClick={() => void handleExportCsv()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">Timestamp</th>
                  <th className="py-2.5 px-3">Token</th>
                  <th className="py-2.5 px-3">Type / Route</th>
                  <th className="py-2.5 px-3">Tx Signature</th>
                  <th className="py-2.5 px-3 text-right">Amount</th>
                  <th className="py-2.5 px-3 text-right">SOL Spent → Recv</th>
                  <th className="py-2.5 px-3 text-right">Fees</th>
                  <th className="py-2.5 px-3 text-right">Realized PnL</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {snapshot.trades.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-slate-500">
                      No {mode.toUpperCase()} arbitrage trades recorded yet.
                    </td>
                  </tr>
                ) : (
                  snapshot.trades.map((tr) => {
                    const isSimulated = tr.txSignature.startsWith('SIMULATED_');
                    return (
                      <tr key={tr.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500">
                          {new Date(tr.timestampMs).toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{tr.symbol}</div>
                          <div className="font-mono text-[11px] text-slate-500">{maskMint(tr.mint)}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">
                          <div>{tr.tradeType}</div>
                          <div className="text-slate-500">
                            {tr.dexA} → {tr.dexB}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px]">
                          {isSimulated ? (
                            <span className="text-teal-600 dark:text-teal-400">{tr.txSignature}</span>
                          ) : (
                            <a
                              href={`https://solscan.io/tx/${tr.txSignature}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-teal-600 dark:text-teal-400 hover:underline"
                            >
                              <span>{maskMint(tr.txSignature)}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {tr.actualTokenAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {tr.actualSolSpent.toFixed(4)} → {tr.actualSolReceived.toFixed(5)} SOL
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {tr.actualFeesSol.toFixed(6)} SOL
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                            tr.realizedPnlSol > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : tr.realizedPnlSol < 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {tr.realizedPnlSol >= 0 ? '+' : ''}
                          {tr.realizedPnlSol.toFixed(6)} SOL
                        </td>
                        <td className="py-2.5 px-3 font-mono font-semibold">
                          <span>{tr.status}</span>
                          {tr.error && <div className="text-[11px] font-normal text-rose-500">{tr.error}</div>}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 6. SETTINGS SUB-TAB */}
      {subTab === 'settings' && draftSettings && (
        <form onSubmit={(e) => void handleSaveSettings(e)} className="space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-5 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Arbitrage Strategy, Risk, Security &amp; RPC Configuration
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Persisted exclusively inside <code className="font-mono">/arbitrage/settings.json</code>. Does not touch main Sniper Bot configuration.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyAction === 'reset_defaults'}
                  onClick={() => void handleRestoreDefaults()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Restore Defaults</span>
                </button>
                <button
                  type="submit"
                  disabled={busyAction === 'save_settings'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{busyAction === 'save_settings' ? 'Saving…' : 'Save Settings'}</span>
                </button>
              </div>
            </div>

            {/* Trading & Exposure */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                1. Sizing &amp; Capital Risk Limits
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <NumField label="Trade Size (SOL)" value={draftSettings.tradeSizeSol} step="0.005" onChange={(v) => setNumField('tradeSizeSol', v)} />
                <NumField label="Min Net Profit (SOL)" value={draftSettings.minNetProfitSol} step="0.0001" onChange={(v) => setNumField('minNetProfitSol', v)} />
                <NumField label="Max Single Exposure (SOL)" value={draftSettings.maxPositionExposureSol} step="0.01" onChange={(v) => setNumField('maxPositionExposureSol', v)} />
                <NumField label="Max Total Investment (SOL)" value={draftSettings.maxTotalInvestmentSol} step="0.05" onChange={(v) => setNumField('maxTotalInvestmentSol', v)} />
                <NumField label="Max Daily Expenditure (SOL)" value={draftSettings.maxDailyExpenditureSol} step="0.1" onChange={(v) => setNumField('maxDailyExpenditureSol', v)} />
                <NumField label="Max Daily Loss Limit (SOL)" value={draftSettings.maxDailyLossSol} step="0.01" onChange={(v) => setNumField('maxDailyLossSol', v)} />
                <NumField label="Max Simultaneous Positions" value={draftSettings.maxSimultaneousPositions} step="1" onChange={(v) => setNumField('maxSimultaneousPositions', v)} />
                <NumField label="Max Concurrent Buys" value={draftSettings.maxConcurrentBuys} step="1" onChange={(v) => setNumField('maxConcurrentBuys', v)} />
                <NumField label="Max Failed Tx Circuit Breaker" value={draftSettings.maxFailedTransactions} step="1" onChange={(v) => setNumField('maxFailedTransactions', v)} />
                <NumField label="Scan Interval (Seconds)" value={draftSettings.scanIntervalSec} step="1" onChange={(v) => setNumField('scanIntervalSec', v)} />
              </div>
            </div>

            {/* Execution & Fee Guardrails */}
            <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800/80">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                2. Execution, Slippage &amp; Fee Limits
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <NumField label="Max Slippage (bps)" value={draftSettings.maxSlippageBps} step="10" onChange={(v) => setNumField('maxSlippageBps', v)} />
                <NumField label="Max Price Impact (%)" value={draftSettings.maxPriceImpactPct} step="0.25" onChange={(v) => setNumField('maxPriceImpactPct', v)} />
                <NumField label="Max Total Tx Fee (SOL)" value={draftSettings.maxTxFeeSol} step="0.0001" onChange={(v) => setNumField('maxTxFeeSol', v)} />
                <NumField label="Priority Fee (SOL)" value={draftSettings.priorityFeeSol} step="0.00005" onChange={(v) => setNumField('priorityFeeSol', v)} />
                <NumField label="Max Priority Fee Cap (SOL)" value={draftSettings.maxPriorityFeeSol} step="0.0001" onChange={(v) => setNumField('maxPriorityFeeSol', v)} />
                <NumField label="Quote Max Age (ms)" value={draftSettings.quoteMaxAgeMs} step="500" onChange={(v) => setNumField('quoteMaxAgeMs', v)} />
                <NumField label="Min Pool Liquidity (USD)" value={draftSettings.minLiquidityUsd} step="1000" onChange={(v) => setNumField('minLiquidityUsd', v)} />
                <NumField label="Max Token Age (Minutes)" value={draftSettings.maxTokenAgeMinutes} step="5" onChange={(v) => setNumField('maxTokenAgeMinutes', v)} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">
                <BoolField
                  label="Trading Enabled (Master Switch)"
                  checked={draftSettings.tradingEnabled}
                  onChange={(c) => setBoolField('tradingEnabled', c)}
                />
                <BoolField
                  label="Require Atomic Single-Tx & Simulation"
                  checked={draftSettings.requireAtomicExecution}
                  onChange={(c) => setBoolField('requireAtomicExecution', c)}
                />
                <BoolField
                  label="Fail-Closed Strict Security Checks"
                  checked={draftSettings.requireStrictSecurity}
                  onChange={(c) => setBoolField('requireStrictSecurity', c)}
                />
              </div>
            </div>

            {/* Security Thresholds */}
            <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800/80">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                3. Token &amp; Anti-Rug Security Gates
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <NumField label="Max RugCheck Risk Score" value={draftSettings.maxRugCheckScore} step="1" onChange={(v) => setNumField('maxRugCheckScore', v)} />
                <NumField label="Min LP Locked / Burned (%)" value={draftSettings.minLpLockedPct} step="5" onChange={(v) => setNumField('minLpLockedPct', v)} />
                <NumField label="Max Top-10 Holders (%)" value={draftSettings.maxTop10HoldersPct} step="1" onChange={(v) => setNumField('maxTop10HoldersPct', v)} />
                <NumField label="Max Single Holder (%)" value={draftSettings.maxSingleHolderPct} step="1" onChange={(v) => setNumField('maxSingleHolderPct', v)} />
                <NumField label="Max Creator Rugged Coins" value={draftSettings.maxCreatorRuggedCoins} step="1" onChange={(v) => setNumField('maxCreatorRuggedCoins', v)} />
                <NumField label="Max Token-2022 Transfer Fee (bps)" value={draftSettings.maxTransferFeeBps} step="10" onChange={(v) => setNumField('maxTransferFeeBps', v)} />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                <BoolField
                  label="Block Active Mint or Freeze Authority"
                  checked={draftSettings.blockActiveAuthorities}
                  onChange={(c) => setBoolField('blockActiveAuthorities', c)}
                />
                <BoolField
                  label="Block Disallowed Token-2022 Extensions"
                  checked={draftSettings.blockToken2022Disallowed}
                  onChange={(c) => setBoolField('blockToken2022Disallowed', c)}
                />
              </div>
            </div>

            {/* Wallet Separation & Custom RPC/Jupiter Overrides */}
            <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800/80">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                4. Wallet Separation &amp; Dedicated RPC / Jupiter Settings (Optional)
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <TextField
                  label="Monitoring Wallet Public Address (Read-Only)"
                  placeholder="Optional watch-only Solana pubkey (never private key)"
                  value={draftSettings.monitorWalletAddress}
                  onChange={(v) => setTextField('monitorWalletAddress', v)}
                />
                <TextField
                  label="Dedicated Jupiter API Key (Optional)"
                  placeholder="Leave blank to use shared server default"
                  value={draftSettings.jupiterApiKey}
                  type="password"
                  onChange={(v) => setTextField('jupiterApiKey', v)}
                />
                <TextField
                  label="Custom Solana RPC URL (Optional)"
                  placeholder="https://... (leave blank to use shared failover pool)"
                  value={draftSettings.customRpcUrl}
                  onChange={(v) => setTextField('customRpcUrl', v)}
                />
                <TextField
                  label="Backup Solana RPC URL (Optional)"
                  placeholder="https://..."
                  value={draftSettings.backupRpcUrl}
                  onChange={(v) => setTextField('backupRpcUrl', v)}
                />
              </div>
            </div>
          </div>
        </form>
      )}

      {/* 7. LOGS SUB-TAB */}
      {subTab === 'logs' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 overflow-x-auto">
              {LOG_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setLogCategory(cat.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                    logCategory === cat.id
                      ? 'bg-teal-500/15 text-teal-700 dark:text-teal-300 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Search arbitrage logs…"
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs focus:outline-none focus:border-teal-500"
              />
            </div>
          </div>
          <div className="max-h-[520px] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 font-mono text-xs">
            {filteredLogs.length === 0 ? (
              <div className="p-8 text-center font-sans text-slate-500">No arbitrage log entries match the active filter.</div>
            ) : (
              filteredLogs.map((entry) => (
                <div key={entry.id} className="px-4 py-2 flex items-start gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <span className="text-slate-400 shrink-0">{formatTime(entry.timestampMs)}</span>
                  <span className="uppercase text-[11px] font-semibold text-teal-600 dark:text-teal-400 w-24 shrink-0">
                    [{entry.category}]
                  </span>
                  <span
                    className={`w-12 shrink-0 font-semibold ${
                      entry.level === 'ERROR'
                        ? 'text-rose-600 dark:text-rose-400'
                        : entry.level === 'WARN'
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {entry.level}
                  </span>
                  <span className="text-slate-800 dark:text-slate-200 break-all">{entry.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Explicit LIVE Mode Confirmation Modal */}
      {liveConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs"
          onClick={() => setLiveConfirmOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm LIVE Spot Arbitrage Mode"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-rose-500/40 bg-white dark:bg-[#0D131F] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h2 className="font-display font-bold text-base text-slate-900 dark:text-slate-100">
                  Enable LIVE Solana Mainnet Arbitrage?
                </h2>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  LIVE mode submits real signed atomic transactions spending SOL from your unlocked trading wallet ({wallet.tradingWalletMasked}). Even simulated atomic routes can fail on-chain due to pool races or MEV competition, costing priority and base tx fees.
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Type <code className="font-mono font-bold text-rose-600 dark:text-rose-400">LIVE</code> to confirm:
              </label>
              <input
                type="text"
                value={liveConfirmInput}
                onChange={(e) => setLiveConfirmInput(e.target.value)}
                placeholder="LIVE"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono focus:outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLiveConfirmOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Cancel (Stay PAPER)
              </button>
              <button
                type="button"
                disabled={liveConfirmInput.trim().toUpperCase() !== 'LIVE' || busyAction === 'mode'}
                onClick={() => void handleModeSwitch('live', true)}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-40"
              >
                Activate LIVE Mode
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiBox({
  label,
  value,
  sub,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  sub: string;
  tone?: 'pos' | 'neg' | 'neutral';
}) {
  const valCls =
    tone === 'pos'
      ? 'text-emerald-600 dark:text-emerald-400'
      : tone === 'neg'
        ? 'text-rose-600 dark:text-rose-400'
        : 'text-slate-900 dark:text-slate-100';
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D131F] p-3.5 space-y-1">
      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</div>
      <div className={`font-mono text-base font-bold tabular-nums ${valCls}`}>{value}</div>
      <div className="text-[11px] font-mono text-slate-500 truncate">{sub}</div>
    </div>
  );
}

function NumField({
  label,
  value,
  step,
  onChange,
}: {
  label: string;
  value: number;
  step: string;
  onChange: (val: string) => void;
}) {
  return (
    <label className="block space-y-1 text-xs">
      <span className="font-medium text-slate-700 dark:text-slate-300">{label}</span>
      <input
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-500"
      />
    </label>
  );
}

function TextField({
  label,
  value,
  placeholder,
  type = 'text',
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  type?: 'text' | 'password';
  onChange: (val: string) => void;
}) {
  return (
    <label className="block space-y-1 text-xs">
      <span className="font-medium text-slate-700 dark:text-slate-300">{label}</span>
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-teal-500"
      />
    </label>
  );
}

function BoolField({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-xs cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="rounded border-slate-300 text-teal-600 focus:ring-teal-500"
      />
      <span className="font-medium text-slate-700 dark:text-slate-200">{label}</span>
    </label>
  );
}
