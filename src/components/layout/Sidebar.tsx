import React from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  History,
  LayoutDashboard,
  Radio,
  ShieldCheck,
  Terminal,
  Wallet,
} from 'lucide-react';
import { useBotStore } from '../../store/useBotStore';
import { HoverTip } from '../ui/Primitives';
import type { AppTab } from '../../types';

const NAV_ITEMS: Array<{
  id: AppTab;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    description: 'Overview of wallet balance, P&L KPIs, active slots, and live 1s position exits.',
    icon: LayoutDashboard,
  },
  {
    id: 'signals',
    label: 'Signals Hub',
    description: 'Unified strategy feeds: Pulse Stage 2–3, Alpha Signals, Smart Money whales, and New Launches.',
    icon: Radio,
  },
  {
    id: 'history',
    label: 'Trade History',
    description: 'Complete trade ledger with entry/exit prices, PnL in USD & SOL, exit reasons, and CSV export.',
    icon: History,
  },
  {
    id: 'settings',
    label: 'Settings & Shield',
    description: 'Unified sizing, exits, curve & momentum filters, Anti-Rug Shield, launchpads, and Perfect Defaults.',
    icon: ShieldCheck,
  },
  {
    id: 'logs',
    label: 'Scan Logs',
    description: 'Real-time scan, rug rejection, whale copy, and execution stream console.',
    icon: Terminal,
  },
  {
    id: 'wallets',
    label: 'Wallets & Tools',
    description: 'Server wallet signer unlock, ATA rent reclaim, orphan sweep, DEX scorecard, and What-If backtester.',
    icon: Wallet,
  },
  {
    id: 'pro_shield',
    label: 'Pro Shield Bot',
    description: 'Testing bot with 5 loss-minimization strategies: Smart Money quorum, Jito bundle protection, 100% LP lock, dynamic partial selling, and Sybil cluster filtering.',
    icon: ShieldCheck,
  },
];

export function Sidebar({
  mobileOpen,
  onCloseMobile,
}: {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const { activeTab, setActiveTab, sidebarCollapsed, toggleSidebar, sniperStatus } =
    useBotStore();

  const navContent = (
    <div className="flex flex-col h-full justify-between py-4">
      <div>
        <div
          className={`flex items-center ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          } pb-4 mb-3 border-b border-slate-200 dark:border-slate-800/80`}
        >
          {!sidebarCollapsed && (
            <div className="flex items-center gap-2.5 min-w-0">
              <BarChart3 className="w-5 h-5 text-teal-500 shrink-0" aria-hidden="true" />
              <div className="min-w-0 leading-tight">
                <span className="font-display font-bold text-base tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap block">
                  Solana Spot Bot
                </span>
                <HoverTip text={`Running unified Solana Spot Bot build v${__APP_VERSION__}.`}>
                  <span className="font-mono text-[10px] font-semibold text-teal-600 dark:text-teal-400 cursor-help">
                    v{__APP_VERSION__}
                  </span>
                </HoverTip>
              </div>
            </div>
          )}
          <HoverTip text={sidebarCollapsed ? 'Expand navigation sidebar' : 'Collapse sidebar to icon-only mode'}>
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors focus-visible:outline-2 focus-visible:outline-teal-500"
            >
              {sidebarCollapsed ? (
                <ChevronRight className="w-4 h-4" />
              ) : (
                <ChevronLeft className="w-4 h-4" />
              )}
            </button>
          </HoverTip>
        </div>

        <nav aria-label="Primary Navigation" className="space-y-1 px-2">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const badgeCount =
              item.id === 'dashboard' && (sniperStatus?.openCount ?? 0) > 0
                ? sniperStatus!.openCount
                : null;
            return (
              <HoverTip key={item.id} block text={item.description} className="w-full">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    onCloseMobile();
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full flex items-center ${
                    sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'
                  } py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-teal-500 ${
                    active
                      ? 'bg-teal-500/12 text-teal-700 dark:text-teal-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </span>
                  {!sidebarCollapsed && badgeCount !== null && (
                    <span className="font-mono text-xs tabular-nums text-teal-600 dark:text-teal-400">
                      {badgeCount}
                    </span>
                  )}
                </button>
              </HoverTip>
            );
          })}
        </nav>
      </div>

      {!sidebarCollapsed && (
        <div className="px-4 pt-4 border-t border-slate-200 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
          <div className="flex items-center justify-between font-mono tabular-nums">
            <span>Version</span>
            <HoverTip text={`Current application version v${__APP_VERSION__}. See CHANGELOG.md for release notes.`}>
              <span className="font-semibold text-teal-600 dark:text-teal-400 cursor-help">
                v{__APP_VERSION__}
              </span>
            </HoverTip>
          </div>
          <div className="flex items-center justify-between font-mono tabular-nums">
            <span>Mode</span>
            <HoverTip text="Current isolated trading mode (PAPER, DRY_RUN, or LIVE). Switch modes in the top bar.">
              <span className="font-semibold text-slate-800 dark:text-slate-200 uppercase cursor-help">
                {sniperStatus?.mode ?? 'paper'}
              </span>
            </HoverTip>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-500">
            Trading can lose all of your money. Fail-closed safeguards active.
          </p>
        </div>
      )}
    </div>
  );

  return (
    <>
      <aside
        className={`hidden lg:flex flex-col shrink-0 border-r border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B101B] transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-16' : 'w-60'
        }`}
      >
        {navContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[80vw] bg-white dark:bg-[#0B101B] border-r border-slate-200 dark:border-slate-800 h-full">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
