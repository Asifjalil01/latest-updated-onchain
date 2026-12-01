#!/usr/bin/env python3
"""
Standalone Spot-Only Solana Cross-DEX Arbitrage Bot (Python 3.11+ stdlib).
Strictly separated from the main Sniper Bot under /arbitrage/.

Responsibilities:
- Runs independently when started from the Spot Arbitrage tab.
- Enforces startup wallet reconciliation, stop.flag, single-process lifecycle,
  independent RiskManager, RouteProfitabilityCalculator, SecurityAuditor,
  DiscoveryTracker, and strict Atomic Single-Transaction gating.
- Uses Node Bridge HTTP endpoints (/api/arbitrage/bridge/*) for Solana v0
  VersionedTransaction assembly, ALT resolution, RPC failover, and encrypted
  ServerSignerManager signing (no private keys ever cross into logs or Python).
"""

from __future__ import annotations

import json
import os
import signal
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


DEFAULT_SETTINGS: Dict[str, Any] = {
    "mode": "paper",
    "tradingEnabled": True,
    "tradeSizeSol": 0.05,
    "maxSimultaneousPositions": 2,
    "maxConcurrentBuys": 1,
    "maxTotalInvestmentSol": 0.25,
    "maxPositionExposureSol": 0.1,
    "maxDailyExpenditureSol": 1.0,
    "maxDailyLossSol": 0.15,
    "minNetProfitSol": 0.0005,
    "minLiquidityUsd": 10000.0,
    "maxTokenAgeMinutes": 60.0,
    "maxSlippageBps": 150,
    "maxPriceImpactPct": 3.0,
    "maxTxFeeSol": 0.002,
    "priorityFeeSol": 0.0001,
    "maxPriorityFeeSol": 0.001,
    "maxFailedTransactions": 5,
    "requireAtomicExecution": True,
    "requireStrictSecurity": True,
    "maxRugCheckScore": 35,
    "minLpLockedPct": 80,
    "maxTop10HoldersPct": 35,
    "maxSingleHolderPct": 12,
    "maxDevHoldPct": 5,
    "maxCreatorRuggedCoins": 0,
    "blockActiveAuthorities": True,
    "blockToken2022Disallowed": True,
    "maxTransferFeeBps": 100,
    "quoteMaxAgeMs": 4000,
    "scanIntervalSec": 3,
    "monitorWalletAddress": "",
}


def utc_today_key() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


class ArbLogger:
    """Structured logger emitting JSON lines for ArbManager + file persistence."""

    def __init__(self, logs_dir: Path, emit_stdout: bool = True) -> None:
        self.logs_dir = logs_dir
        self.emit_stdout = emit_stdout
        self.logs_dir.mkdir(parents=True, exist_ok=True)

    def log(self, category: str, level: str, message: str) -> None:
        clean_cat = category if category in {
            "application",
            "scanner",
            "security",
            "opportunity",
            "transaction",
            "trade",
            "error",
            "reconciliation",
        } else "application"
        clean_lvl = level if level in {"INFO", "WARN", "ERROR"} else "INFO"

        if self.emit_stdout:
            payload = {
                "category": clean_cat,
                "level": clean_lvl,
                "message": message,
            }
            print(json.dumps(payload), flush=True)
        else:
            ts = datetime.now(timezone.utc).isoformat()
            log_file = self.logs_dir / f"{clean_cat}.log"
            with log_file.open("a", encoding="utf-8") as fh:
                fh.write(f"[{ts}] [{clean_lvl}] {message}\n")


@dataclass
class ArbConfig:
    base_dir: Path
    bridge_url: str
    api_token: str

    @classmethod
    def from_env(cls) -> "ArbConfig":
        base_dir = Path(os.environ.get("ARB_BASE_DIR") or Path(__file__).resolve().parent).resolve()
        bridge_url = os.environ.get("ARB_BRIDGE_URL", "http://127.0.0.1:3000").rstrip("/")
        api_token = os.environ.get("ARB_API_TOKEN", "").strip()
        return cls(base_dir=base_dir, bridge_url=bridge_url, api_token=api_token)

    def load_settings(self) -> Dict[str, Any]:
        settings_path = self.base_dir / "settings.json"
        merged = dict(DEFAULT_SETTINGS)
        if settings_path.exists():
            try:
                raw = json.loads(settings_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    merged.update(raw)
            except Exception:
                pass
        return merged

    def load_mode_state(self, mode: str) -> Dict[str, Any]:
        fname = "live_state.json" if mode == "live" else "paper_state.json"
        fp = self.base_dir / fname
        default_cap = 2.0 if mode == "paper" else 0.0
        state: Dict[str, Any] = {
            "mode": "live" if mode == "live" else "paper",
            "startingCapitalSol": default_cap,
            "availableSol": default_cap,
            "realizedPnlSol": 0.0,
            "totalTxFeesSol": 0.0,
            "dailyPnlSol": 0.0,
            "dailyExpenditureSol": 0.0,
            "dayKey": utc_today_key(),
            "opportunitiesDetected": 0,
            "opportunitiesRejected": 0,
            "executedTrades": 0,
            "failedTransactions": 0,
            "positions": [],
            "trades": [],
        }
        if fp.exists():
            try:
                raw = json.loads(fp.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    state.update(raw)
            except Exception:
                pass
        if state.get("dayKey") != utc_today_key():
            state["dayKey"] = utc_today_key()
            state["dailyPnlSol"] = 0.0
            state["dailyExpenditureSol"] = 0.0
        return state

    def stop_requested(self) -> bool:
        return (self.base_dir / "stop.flag").exists()


class DiscoveryTracker:
    """Tracks newly launched multi-pool tokens and recent discovery snapshots."""

    def __init__(self) -> None:
        self.seen_mints: Dict[str, float] = {}
        self.last_liquidity_by_mint: Dict[str, float] = {}

    def record_tokens(self, tokens: List[Dict[str, Any]]) -> Dict[str, Any]:
        now = time.time()
        multi_pool = 0
        passed_sec = 0
        for tok in tokens:
            mint = str(tok.get("mint") or "")
            if not mint:
                continue
            if mint not in self.seen_mints:
                self.seen_mints[mint] = now
            liq = float(tok.get("liquidityUsd") or 0.0)
            self.last_liquidity_by_mint[mint] = liq
            if int(tok.get("poolsCount") or 0) >= 2:
                multi_pool += 1
            if str(tok.get("securityStatus") or "") == "PASS":
                passed_sec += 1
        return {
            "total": len(tokens),
            "multiPool": multi_pool,
            "securityPassed": passed_sec,
        }


class SecurityAuditor:
    """Python-side fail-closed verification of token audit statuses."""

    @staticmethod
    def validate_token_audit(token: Dict[str, Any], settings: Dict[str, Any]) -> Tuple[bool, str]:
        sec_status = str(token.get("securityStatus") or "PENDING").upper()
        if sec_status != "PASS":
            failed = token.get("failedChecks") or []
            missing = token.get("missingChecks") or []
            reason = failed[0] if failed else (f"Missing: {missing[0]}" if missing else f"Security={sec_status}")
            return False, str(reason)

        min_liq = float(settings.get("minLiquidityUsd", 10000.0))
        liq = float(token.get("liquidityUsd") or 0.0)
        if liq < min_liq:
            return False, f"Total liquidity ${liq:.0f} < ${min_liq:.0f} minimum"

        max_age = float(settings.get("maxTokenAgeMinutes", 60.0))
        age = float(token.get("ageMinutes") or 0.0)
        if age > max_age:
            return False, f"Token age {age:.1f}m > {max_age:.1f}m window"

        risk_score = token.get("riskScore")
        max_risk = float(settings.get("maxRugCheckScore", 35))
        if bool(settings.get("requireStrictSecurity", True)):
            if risk_score is None:
                return False, "Missing mandatory RugCheck score in strict security mode"
            if float(risk_score) > max_risk:
                return False, f"RugCheck score {risk_score} > {max_risk} limit"

        if bool(token.get("missingChecks")):
            if bool(settings.get("requireStrictSecurity", True)):
                return False, f"Incomplete security audit: {', '.join(token['missingChecks'])}"

        return True, "Security audit verified PASS"


class RouteProfitabilityCalculator:
    """
    Independent Python verification of executable arbitrage quotes and cost bounds.
    Rejects unprofitable, high-impact, excessive-fee, or non-atomic routes.
    """

    @staticmethod
    def validate_opportunity(opp: Dict[str, Any], settings: Dict[str, Any], now_ms: Optional[int] = None) -> Tuple[bool, str]:
        now = int(now_ms if now_ms is not None else time.time() * 1000)

        status = str(opp.get("status") or "")
        if status != "EXECUTABLE":
            return False, str(opp.get("rejectionReason") or f"Status={status}")

        quote_ts = int(opp.get("quoteTimestampMs") or 0)
        max_age_ms = int(settings.get("quoteMaxAgeMs", 4000))
        if quote_ts <= 0 or (now - quote_ts) > max_age_ms:
            return False, f"Stale quote age ({now - quote_ts}ms > {max_age_ms}ms)"

        buy_tokens = float(opp.get("buyQuoteTokensOut") or 0.0)
        sell_sol = float(opp.get("sellQuoteSolOut") or 0.0)
        size_sol = float(opp.get("tradeSizeSol") or 0.0)
        if size_sol <= 0 or buy_tokens <= 0 or sell_sol <= 0:
            return False, "Missing executable Leg 1 or Leg 2 swap amounts"

        base_fee = float(opp.get("baseTxFeeSol") or 0.0)
        prio_fee = float(opp.get("priorityFeeSol") or 0.0)
        tx_costs = float(opp.get("estimatedTxCostsSol") or (base_fee + prio_fee))
        max_tx_fee = float(settings.get("maxTxFeeSol", 0.002))
        if tx_costs > max_tx_fee:
            return False, f"Tx fee {tx_costs:.6f} SOL > {max_tx_fee:.6f} SOL limit"

        max_prio = float(settings.get("maxPriorityFeeSol", 0.001))
        if prio_fee > max_prio:
            return False, f"Priority fee {prio_fee:.6f} SOL > {max_prio:.6f} SOL limit"

        impact_buy = abs(float(opp.get("priceImpactBuyPct") or 0.0))
        impact_sell = abs(float(opp.get("priceImpactSellPct") or 0.0))
        max_impact = float(settings.get("maxPriceImpactPct", 3.0))
        if impact_buy > max_impact or impact_sell > max_impact:
            return False, f"Price impact ({impact_buy:.2f}% / {impact_sell:.2f}%) exceeds {max_impact:.2f}%"

        recomputed_gross = sell_sol - size_sol
        recomputed_net = recomputed_gross - tx_costs
        min_net = float(settings.get("minNetProfitSol", 0.0005))
        if recomputed_net < min_net:
            return False, f"Recomputed net profit {recomputed_net:.6f} SOL < {min_net:.6f} SOL min"

        if bool(settings.get("requireAtomicExecution", True)):
            if not bool(opp.get("atomicSupported")) or not bool(opp.get("simulatedOk")):
                return False, "Atomic single-transaction execution/simulation required but unavailable"

        return True, f"Executable +{recomputed_net:.6f} SOL"


class RiskManager:
    """
    Python-side risk & spot-only enforcement:
    - No leverage/borrowing/shorting (trade size must fit available SOL).
    - Cooldown & duplicate route suppression.
    - Daily expenditure, daily loss, open slots, and failed-tx circuit breaker.
    """

    def __init__(self, cooldown_sec: float = 15.0) -> None:
        self.cooldown_sec = cooldown_sec
        self.recent_mint_attempts: Dict[str, float] = {}

    def can_execute(
        self,
        opp: Dict[str, Any],
        settings: Dict[str, Any],
        state: Dict[str, Any],
        wallet: Dict[str, Any],
        now_sec: Optional[float] = None,
    ) -> Tuple[bool, str]:
        now = now_sec if now_sec is not None else time.time()

        if not bool(settings.get("tradingEnabled", True)):
            return False, "Trading disabled in Arbitrage settings"

        mode = str(settings.get("mode") or "paper").lower()
        mint = str(opp.get("mint") or "")
        last_try = self.recent_mint_attempts.get(mint, 0.0)
        if now - last_try < self.cooldown_sec:
            return False, f"Mint cooldown active ({self.cooldown_sec:.0f}s)"

        if mode == "live":
            if not bool(wallet.get("tradingWalletUnlocked")):
                return False, "Trading wallet locked; refusing LIVE execution"
            if bool(wallet.get("sameAddressConflict")):
                return False, "Monitoring wallet cannot match trading wallet"

        positions = [p for p in (state.get("positions") or []) if p.get("status") == "OPEN"]
        max_pos = int(settings.get("maxSimultaneousPositions", 2))
        if len(positions) >= max_pos:
            return False, f"Max simultaneous open positions ({max_pos}) reached"

        size_sol = float(opp.get("tradeSizeSol") or 0.0)
        max_pos_exp = float(settings.get("maxPositionExposureSol", 0.1))
        if size_sol > max_pos_exp:
            return False, f"Trade size {size_sol:.4f} SOL > max single exposure {max_pos_exp:.4f} SOL"

        invested = sum(float(p.get("positionSizeSol") or 0.0) for p in positions)
        max_total = float(settings.get("maxTotalInvestmentSol", 0.25))
        if invested + size_sol > max_total:
            return False, f"Total exposure {invested + size_sol:.4f} > {max_total:.4f} SOL cap"

        daily_exp = float(state.get("dailyExpenditureSol") or 0.0)
        max_daily_exp = float(settings.get("maxDailyExpenditureSol", 1.0))
        if daily_exp + size_sol > max_daily_exp:
            return False, f"Daily expenditure cap ({max_daily_exp:.4f} SOL) reached"

        daily_pnl = float(state.get("dailyPnlSol") or 0.0)
        max_daily_loss = float(settings.get("maxDailyLossSol", 0.15))
        if daily_pnl <= -max_daily_loss:
            return False, f"Daily loss limit (-{max_daily_loss:.4f} SOL) breached"

        failed_txs = int(state.get("failedTransactions") or 0)
        max_failed = int(settings.get("maxFailedTransactions", 5))
        if failed_txs >= max_failed:
            return False, f"Failed tx circuit breaker active ({failed_txs}/{max_failed})"

        tx_costs = float(opp.get("estimatedTxCostsSol") or 0.0)
        available_sol = (
            float(wallet["tradingWalletBalanceSol"])
            if mode == "live" and wallet.get("tradingWalletBalanceSol") is not None
            else float(state.get("availableSol") or 0.0)
        )
        if available_sol < size_sol + tx_costs:
            return False, f"Spot balance insufficient ({available_sol:.4f} SOL < {size_sol + tx_costs:.4f} SOL)"

        return True, "Risk limits cleared"

    def mark_attempted(self, mint: str, now_sec: Optional[float] = None) -> None:
        self.recent_mint_attempts[mint] = now_sec if now_sec is not None else time.time()


class PaperAccount:
    """In-memory shadow check for PAPER balances and realized PnL accounting."""

    def __init__(self, initial_sol: float = 2.0) -> None:
        self.available_sol = initial_sol
        self.realized_pnl_sol = 0.0
        self.total_fees_sol = 0.0
        self.trades_count = 0

    def sync_from_state(self, state: Dict[str, Any]) -> None:
        self.available_sol = float(state.get("availableSol") or 2.0)
        self.realized_pnl_sol = float(state.get("realizedPnlSol") or 0.0)
        self.total_fees_sol = float(state.get("totalTxFeesSol") or 0.0)
        self.trades_count = int(state.get("executedTrades") or 0)


class BridgeClient:
    """Stdlib urllib client communicating with authenticated localhost TS bridge."""

    def __init__(self, base_url: str, api_token: str, timeout_sec: float = 25.0) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_token = api_token
        self.timeout_sec = timeout_sec

    def _post(self, path: str, body: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        data = json.dumps(body or {}).encode("utf-8")
        headers = {
            "Content-Type": "application/json",
            "x-api-token": self.api_token,
        }
        req = urllib.request.Request(url, data=data, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=self.timeout_sec) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}

    def reconcile(self) -> Dict[str, Any]:
        return self._post("/api/arbitrage/reconcile", {})

    def scan_cycle(self) -> Dict[str, Any]:
        return self._post("/api/arbitrage/bridge/scan", {})

    def execute_opportunity(self, opportunity_id: str) -> Dict[str, Any]:
        return self._post("/api/arbitrage/bridge/execute", {"opportunityId": opportunity_id})


class ArbitrageEngine:
    """Main autonomous loop combining discovery, auditing, profitability checks, risk, and execution."""

    def __init__(self, config: ArbConfig, logger: ArbLogger, client: BridgeClient) -> None:
        self.config = config
        self.logger = logger
        self.client = client
        self.discovery = DiscoveryTracker()
        self.risk = RiskManager()
        self.paper_shadow = PaperAccount()
        self._stop_signal = False
        self._backoff_sec = 0.0

    def request_stop(self) -> None:
        self._stop_signal = True

    def startup_reconcile(self) -> None:
        try:
            res = self.client.reconcile()
            wallet = res.get("wallet") or {}
            t_mask = wallet.get("tradingWalletMasked") or "Not connected"
            t_bal = wallet.get("tradingWalletBalanceSol")
            m_bal = wallet.get("monitorWalletBalanceSol")
            self.logger.log(
                "reconciliation",
                "INFO",
                f"Startup wallet check complete: trading={t_mask} ({t_bal if t_bal is not None else '—'} SOL) | monitor={m_bal if m_bal is not None else '—'} SOL",
            )
        except Exception as exc:
            self.logger.log("reconciliation", "WARN", f"Startup reconcile deferred: {exc}")

    def run_cycle(self) -> None:
        settings = self.config.load_settings()
        mode = str(settings.get("mode") or "paper").lower()
        state = self.config.load_mode_state(mode)
        if mode == "paper":
            self.paper_shadow.sync_from_state(state)

        scan_res = self.client.scan_cycle()
        if not scan_res.get("ok"):
            self.logger.log("error", "WARN", f"Bridge scan returned error: {scan_res.get('error')}")
            return

        tokens = scan_res.get("tokens") or []
        opportunities = scan_res.get("opportunities") or []
        wallet = scan_res.get("wallet") or {}
        metrics = scan_res.get("metrics") or {}

        stats = self.discovery.record_tokens(tokens)
        self.logger.log(
            "scanner",
            "INFO",
            f"Python cycle scanned {stats['total']} tokens ({stats['multiPool']} multi-pool, {stats['securityPassed']} security-passed), {len(opportunities)} evaluated.",
        )

        # Map tokens by mint for independent Python security validation
        token_by_mint = {str(t.get("mint")): t for t in tokens if t.get("mint")}

        for opp in opportunities:
            mint = str(opp.get("mint") or "")
            symbol = str(opp.get("symbol") or "?")
            tok = token_by_mint.get(mint)
            if tok:
                sec_ok, sec_msg = SecurityAuditor.validate_token_audit(tok, settings)
                if not sec_ok:
                    self.logger.log("security", "WARN", f"Python auditor blocked {symbol}: {sec_msg}")
                    continue

            prof_ok, prof_msg = RouteProfitabilityCalculator.validate_opportunity(opp, settings)
            if not prof_ok:
                if opp.get("status") == "EXECUTABLE":
                    self.logger.log("opportunity", "WARN", f"Python profitability filter rejected {symbol}: {prof_msg}")
                continue

            # Refresh state snapshot before executing
            state = self.config.load_mode_state(mode)
            risk_ok, risk_msg = self.risk.can_execute(opp, settings, state, wallet)
            if not risk_ok:
                self.logger.log("opportunity", "WARN", f"Python RiskManager blocked {symbol}: {risk_msg}")
                continue

            self.risk.mark_attempted(mint)
            self.logger.log(
                "transaction",
                "INFO",
                f"Dispatching atomic spot arbitrage for {symbol} ({opp.get('dexA')} -> {opp.get('dexB')}): {prof_msg}",
            )
            exec_res = self.client.execute_opportunity(str(opp.get("id") or ""))
            if exec_res.get("ok"):
                trade = exec_res.get("trade") or {}
                pnl = float(trade.get("realizedPnlSol") or 0.0)
                self.logger.log(
                    "trade",
                    "INFO",
                    f"[{mode.upper()}] Executed {symbol} | status={trade.get('status')} | pnl={pnl:+.6f} SOL | tx={trade.get('txSignature')}",
                )
            else:
                self.logger.log(
                    "error",
                    "ERROR",
                    f"[{mode.upper()}] Execution failed for {symbol}: {exec_res.get('error')}",
                )

    def run_forever(self) -> None:
        self.logger.log("application", "INFO", "Python Arbitrage Engine initialized (SPOT ONLY, zero leverage).")
        self.startup_reconcile()

        while not self._stop_signal and not self.config.stop_requested():
            settings = self.config.load_settings()
            interval = max(1, min(60, int(settings.get("scanIntervalSec", 3))))
            try:
                self.run_cycle()
                self._backoff_sec = 0.0
            except urllib.error.HTTPError as http_err:
                self._backoff_sec = min(15.0, max(2.0, self._backoff_sec * 2 or 2.0))
                self.logger.log("error", "WARN", f"Bridge HTTP {http_err.code}; backing off {self._backoff_sec:.1f}s")
            except Exception as exc:
                self._backoff_sec = min(15.0, max(2.0, self._backoff_sec * 2 or 2.0))
                self.logger.log("error", "ERROR", f"Cycle error: {exc}; backing off {self._backoff_sec:.1f}s")

            sleep_for = max(float(interval), self._backoff_sec)
            deadline = time.time() + sleep_for
            while time.time() < deadline:
                if self._stop_signal or self.config.stop_requested():
                    break
                time.sleep(0.25)

        self.logger.log("application", "INFO", "Python Arbitrage Engine shutdown cleanly.")


def main() -> int:
    config = ArbConfig.from_env()
    logger = ArbLogger(config.base_dir / "logs", emit_stdout=True)
    client = BridgeClient(config.bridge_url, config.api_token)
    engine = ArbitrageEngine(config, logger, client)

    def _handle_sig(_signum: int, _frame: Any) -> None:
        engine.request_stop()

    signal.signal(signal.SIGINT, _handle_sig)
    signal.signal(signal.SIGTERM, _handle_sig)

    engine.run_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
