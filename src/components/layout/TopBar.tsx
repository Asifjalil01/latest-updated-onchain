import React, { useState } from 'react';
import {
  Command,
  Eye,
  Menu,
  Moon,
  OctagonAlert,
  Play,
  Square,
  Sun,
} from 'lucide-react';
import { useBotStore } from '../../store/useBotStore';
import { HoverTip, formatSol, formatUsd } from '../ui/Primitives';

const MODE_DESCRIPTIONS: Record<'paper' | 'dry_run' | 'live', string> = {
  paper:
    'Simulated trading using live Solana market prices, slippage simulation, and rug screens. No real funds are spent.',
  dry_run:
    'Dry-run execution mode: exercises full safety checks, quotes, wallet clustering, and transaction simulation without broadcast or fund spends.',
  live:
    'Real mainnet-beta execution using your encrypted server signer. Real SOL and fees are spent autonomously.',
};

export function TopBar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const {
    sniperStatus,
    status,
    walletDiagnostics,
    theme,
    colorBlindSafe,
    toggleTheme,
    toggleColorBlindSafe,
    setCommandPaletteOpen,
    setKillModalOpen,
    apiFetch,
    refreshSniperStatus,
    pushToast,
  } = useBotStore();

  const [busyAction, setBusyAction] = useState(false);
  const mode: 'paper' | 'dry_run' | 'live' = sniperStatus?.mode ?? (status?.mode === 'live' ? 'live' : 'paper');
  const isRunning = Boolean(sniperStatus?.running);
  const effectiveSolPrice = sniperStatus?.solPriceUsd ?? status?.solPriceUsd ?? null;
  const paperSol =
    effectiveSolPrice && effectiveSolPrice > 0 && sniperStatus
      ? sniperStatus.cashUsd / effectiveSolPrice
      : status?.paperBalanceSol ?? null;
  const liveSol = sniperStatus?.walletSol ?? walletDiagnostics?.balanceSol ?? null;
  const maskedLiveWallet =
    sniperStatus?.liveUnlocked
      ? sniperStatus.maskedWallet
      : walletDiagnostics?.maskedAddress ?? 'No signer';

  const handleModeSwitch = async (nextMode: 'paper' | 'dry_run' | 'live') => {
    if (nextMode === mode) return;
    try {
      setBusyAction(true);
      const res = await apiFetch<{ ok?: boolean; mode?: string; message?: string }>('/api/sniper/mode', {
        method: 'POST',
        body: JSON.stringify({ mode: nextMode }),
      });
      await refreshSniperStatus();
      pushToast({
        kind: nextMode === 'live' ? 'info' : 'success',
        title: res?.message || `Switched to ${nextMode.toUpperCase()} mode`,
      });
    } catch (err) {
      pushToast({
        kind: 'error',
        title: 'Cannot switch mode',
        body: err instanceof Error ? err.message : 'Mode switch failed',
      });
    } finally {
      setBusyAction(false);
    }
  };

  const handleStartStop = async () => {
    try {
      setBusyAction(true);
      const action = isRunning ? 'stop' : 'start';
      const res = await apiFetch<{ ok?: boolean; message?: string }>('/api/sniper/control', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await refreshSniperStatus();
      if (res?.ok === false) {
        pushToast({
          kind: 'error',
          title: isRunning ? 'Stop failed' : 'Start blocked',
          body: res.message || 'Control request rejected',
        });
      } else {
        pushToast({
          kind: isRunning ? 'info' : 'success',
          title: res?.message || (isRunning ? 'Bot stopped' : `Bot started (${mode.toUpperCase()})`),
        });
      }
    } catch (err) {
      pushToast({
        kind: 'error',
        title: isRunning ? 'Stop failed' : 'Start blocked',
        body: err instanceof Error ? err.message : 'Action failed',
      });
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <header className="sticky top-0 z-30 min-h-16 py-2 sm:py-0 sm:h-16 px-3 sm:px-4 lg:px-6 border-b border-slate-200 dark:border-slate-800/80 bg-white/90 dark:bg-[#070B12]/90 backdrop-blur-md flex flex-wrap items-center justify-between gap-2 sm:gap-4">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open navigation menu"
          className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 shrink-0"
        >
          <Menu className="w-4 h-4" />
        </button>

        {/* Paper / Live Mode Segmented Switch */}
        <div
          role="group"
          aria-label="Execution Mode"
          className="flex items-center p-0.5 sm:p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shrink-0"
        >
          {(['paper', 'dry_run', 'live'] as const).map((m) => {
            const active = mode === m;
            return (
              <HoverTip key={m} text={MODE_DESCRIPTIONS[m]}>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleModeSwitch(m)}
                  className={`px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold uppercase tracking-wide transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 disabled:opacity-50 ${
                    active
                      ? m === 'live'
                        ? 'bg-rose-600 text-white'
                        : m === 'dry_run'
                          ? 'bg-amber-600 text-white'
                          : 'bg-teal-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {m === 'live' && active && (
                    <span
                      className="w-2 h-2 rounded-full bg-white animate-pulse"
                      aria-hidden="true"
                    />
                  )}
                  <span>{m === 'dry_run' ? 'Dry Run' : m}</span>
                </button>
              </HoverTip>
            );
          })}
        </div>

        {/* Live SOL Price & Wallet Readout */}
        <div className="hidden md:flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300 pl-2">
          <HoverTip text="Live SOL/USD reference price fetched from Jupiter Price API and DexScreener.">
            <span className="font-mono tabular-nums whitespace-nowrap cursor-help">
              SOL:{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {effectiveSolPrice ? formatUsd(effectiveSolPrice) : 'Price unavailable'}
              </strong>
            </span>
          </HoverTip>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          <HoverTip
            text={
              mode === 'live'
                ? 'Active mainnet wallet address and verified SOL balance available for live trading.'
                : mode === 'dry_run'
                  ? 'Isolated Dry Run cash bankroll using live Jupiter quotes & pre-sign RPC transaction simulation (no real SOL spent).'
                  : 'Simulated Paper cash bankroll currently available for new trades.'
            }
          >
            <span className="font-mono tabular-nums whitespace-nowrap cursor-help">
              {mode === 'live' ? (
                <>
                  Live:{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {maskedLiveWallet}{' '}
                    {liveSol !== null ? `(${formatSol(liveSol, 3)})` : ''}
                  </strong>
                </>
              ) : (
                <>
                  {mode === 'dry_run' ? 'Dry Run Bal:' : 'Paper Bal:'}{' '}
                  <strong className="text-slate-900 dark:text-slate-100">
                    {sniperStatus ? formatUsd(sniperStatus.cashUsd) : '—'}
                    {paperSol !== null ? ` (${formatSol(paperSol, 3)})` : ''}
                  </strong>
                </>
              )}
            </span>
          </HoverTip>
        </div>
      </div>

      {/* Right Actions */}
      <div className="flex items-center gap-2 shrink-0">
        <HoverTip
          text={
            isRunning
              ? 'Stop the unified bot scanner and automated trade execution (open positions remain visible).'
              : 'Start the unified bot across Pulse Stage 2–3, Alpha Signals, Smart Money whales, and New Launches.'
          }
        >
          <button
            type="button"
            onClick={() => void handleStartStop()}
            disabled={busyAction}
            className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
              isRunning
                ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 hover:bg-slate-700'
                : 'bg-teal-600 hover:bg-teal-500 text-white'
            }`}
          >
            {isRunning ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isRunning ? 'Stop Bot' : 'Start Bot'}</span>
          </button>
        </HoverTip>

        <HoverTip text="Emergency halt: immediately stops the bot and sells all open positions.">
          <button
            type="button"
            onClick={() => setKillModalOpen(true)}
            aria-label="Emergency Kill Switch"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">KILL SWITCH</span>
          </button>
        </HoverTip>

        <HoverTip text="Open Quick Command Palette (Ctrl+K / Cmd+K) to jump to any tab or run actions rapidly.">
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            aria-label="Open command palette (Ctrl+K)"
            className="hidden md:inline-flex items-center gap-1 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            <Command className="w-3.5 h-3.5" />
            <span className="font-mono">K</span>
          </button>
        </HoverTip>

        <HoverTip
          text={`Color-blind safe indicators (${colorBlindSafe ? 'ON' : 'OFF'}): adds directional arrows and icons alongside profit/loss colors.`}
        >
          <button
            type="button"
            onClick={toggleColorBlindSafe}
            aria-label="Toggle color-blind safe indicators"
            className={`inline-flex items-center justify-center w-9 h-9 rounded-xl border transition-colors ${
              colorBlindSafe
                ? 'border-teal-500 text-teal-600 dark:text-teal-400 bg-teal-500/10'
                : 'border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Eye className="w-4 h-4" />
          </button>
        </HoverTip>

        <HoverTip text={`Switch between Dark and Light terminal appearance (currently ${theme}).`}>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </HoverTip>
      </div>
    </header>
  );
}
