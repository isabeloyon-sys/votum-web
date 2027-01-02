#!/usr/bin/env python3
"""
Votum Automatic Hourly FX Updater (08:00-20:00 VET, Zero External Dependencies)
==============================================================================
Runs on GitHub Actions every hour from 08:00 AM to 08:00 PM Venezuela time (UTC-4)
and publishes a legally neutral JSON payload (`data/live_fx.json`) plus keeps
`data/pricing_config.json` synced on the GitHub Pages mirror.
"""

from __future__ import annotations

import gzip
import json
import statistics
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


REPO_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = REPO_ROOT / "data"
LIVE_FX_PATH = DATA_DIR / "live_fx.json"
PRICING_CONFIG_PATH = DATA_DIR / "pricing_config.json"

VET_TZ = timezone(timedelta(hours=-4))
CUSHION_PCT = 0.0
MIN_PM_PCT = 5
MAX_PM_PCT = 35

FORBIDDEN_PUBLIC_TERMS = (
    "binance",
    "usdt",
    "criptoya",
    "diferencial",
    "paralelo",
    "mercado negro",
)


def http_json(
    url: str,
    method: str = "GET",
    payload: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
    timeout: int = 15,
) -> Any:
    req_headers = {
        "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "Accept": "application/json, text/plain, */*",
        "Accept-Encoding": "gzip",
    }
    if headers:
        req_headers.update(headers)

    data_bytes = None
    if payload is not None:
        data_bytes = json.dumps(payload).encode("utf-8")
        req_headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data_bytes, headers=req_headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        if resp.headers.get("Content-Encoding", "").lower() == "gzip" or raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        return json.loads(raw.decode("utf-8"))


def fetch_euro_bcv(fallback_val: float) -> Tuple[float, str]:
    # Primary: DolarApi Official Euro BCV
    try:
        d = http_json("https://ve.dolarapi.com/v1/euros/oficial", timeout=12)
        for key in ("promedio", "venta", "compra"):
            val = float(d.get(key) or 0)
            if val > 10.0:
                return round(val, 4), "ve.dolarapi.com/v1/euros/oficial"
    except Exception as exc:
        print(f"[WARN] Primary Euro BCV endpoint failed: {exc}")

    # Fallback 1: PyDolarVe
    for url in (
        "https://pydolarve.org/api/v2/euro?page=bcv",
        "https://pydolarve.org/api/v1/euro?page=bcv",
    ):
        try:
            d = http_json(url, timeout=12)
            monitors = d.get("monitors", d) if isinstance(d, dict) else {}
            for candidate in (
                monitors.get("bcv", {}) if isinstance(monitors, dict) else {},
                monitors.get("eur", {}) if isinstance(monitors, dict) else {},
                d if isinstance(d, dict) else {},
            ):
                if isinstance(candidate, dict):
                    for key in ("price", "promedio", "price_old"):
                        val = float(candidate.get(key) or 0)
                        if val > 10.0:
                            return round(val, 4), url
        except Exception as exc:
            print(f"[WARN] Fallback Euro BCV ({url}) failed: {exc}")

    print(f"[WARN] Using existing fallback Euro BCV: {fallback_val}")
    return round(float(fallback_val), 4), "existing_fallback"


def fetch_p2p_direct_buy_median() -> Tuple[Optional[float], str]:
    url = "https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search"
    attempts = [
        ("p2p_pagomovil_merchants", {"fiat": "VES", "page": 1, "rows": 10, "tradeType": "BUY", "asset": "USDT", "payTypes": ["PagoMovil"], "publisherType": "merchant", "merchantCheck": True}),
        ("p2p_all_merchants", {"fiat": "VES", "page": 1, "rows": 10, "tradeType": "BUY", "asset": "USDT", "payTypes": [], "publisherType": "merchant", "merchantCheck": True}),
        ("p2p_all_buy", {"fiat": "VES", "page": 1, "rows": 10, "tradeType": "BUY", "asset": "USDT", "payTypes": []}),
    ]
    for label, body in attempts:
        try:
            res = http_json(
                url,
                method="POST",
                payload=body,
                headers={"Origin": "https://p2p.binance.com", "Referer": "https://p2p.binance.com/"},
                timeout=12,
            )
            ads = res.get("data") if isinstance(res, dict) else None
            prices: List[float] = []
            if isinstance(ads, list):
                for item in ads:
                    adv = item.get("adv", {}) if isinstance(item, dict) else {}
                    p = float(adv.get("price") or 0)
                    if p > 10.0:
                        prices.append(p)
                    if len(prices) >= 5:
                        break
            if len(prices) >= 3:
                med = round(float(statistics.median(prices)), 4)
                return med, f"{label} (n={len(prices)}, prices={prices})"
        except Exception as exc:
            print(f"[DIAG] Source-1 ({label}) unavailable: {exc}")
    return None, "blocked_or_unavailable"


def fetch_criptoya_buy() -> Tuple[Optional[float], str]:
    url = "https://criptoya.com/api/binancep2p/usdt/ves/1"
    try:
        res = http_json(url, timeout=12)
        if isinstance(res, dict):
            for key in ("ask", "totalAsk", "bid", "totalBid"):
                val = float(res.get(key) or 0)
                if val > 10.0:
                    return round(val, 4), f"criptoya:{key}={val}"
    except Exception as exc:
        print(f"[DIAG] Source-2 (criptoya) unavailable: {exc}")
    return None, "unavailable"


def load_json_safe(path: Path) -> Dict[str, Any]:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {}


def compute_pm_pct_half_up(base_pct: float, min_floor: int = MIN_PM_PCT, max_cap: int = MAX_PM_PCT) -> int:
    """Standard half-up integer rounding (zero cushion), clamped to [min_floor, max_cap]."""
    rounded = int(Decimal(str(base_pct)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    return max(int(min_floor), min(int(max_cap), rounded))


def main() -> int:
    existing_live = load_json_safe(LIVE_FX_PATH)
    existing_pricing = load_json_safe(PRICING_CONFIG_PATH)

    fallback_euro = float(
        existing_live.get("euro_bcv")
        or existing_pricing.get("euro_bcv_rate")
        or 1012.83
    )
    raw_cop = existing_live.get("cop_rate")
    if raw_cop is None or float(raw_cop) <= 0:
        raw_cop = existing_pricing.get("cop_rate", 3500)
    cop_val_f = float(raw_cop) if float(raw_cop) > 0 else 3500.0
    cop_rate: Any = int(cop_val_f) if cop_val_f.is_integer() else round(cop_val_f, 2)
    clarity_project_id = str(
        existing_live.get("clarity_project_id")
        if existing_live.get("clarity_project_id") is not None
        else existing_pricing.get("clarity_project_id", "")
    ).strip()
    telemetry_endpoint = str(
        existing_live.get("telemetry_endpoint")
        if existing_live.get("telemetry_endpoint") is not None
        else existing_pricing.get("telemetry_endpoint", "")
    ).strip()
    cushion_pct = 0.0
    min_floor = int(round(float(existing_pricing.get("pm_min_floor_pct", MIN_PM_PCT))))
    max_cap = int(round(float(existing_pricing.get("pm_max_cap_pct", MAX_PM_PCT))))

    # 1. Fetch official Euro BCV
    euro_bcv, euro_src = fetch_euro_bcv(fallback_euro)
    print(f"[FX] Euro BCV = {euro_bcv} (source: {euro_src})")

    # 2. Verify BOTH reference endpoints inside runner; prefer primary P2P median, fallback to CriptoYa
    p2p_val, p2p_note = fetch_p2p_direct_buy_median()
    cya_val, cya_note = fetch_criptoya_buy()
    print(f"[FX] Source-1 direct check: value={p2p_val} | {p2p_note}")
    print(f"[FX] Source-2 fallback check: value={cya_val} | {cya_note}")

    ref_buy = p2p_val if p2p_val is not None else cya_val
    if ref_buy is not None and euro_bcv > 0:
        base_pct = round(((ref_buy / euro_bcv) - 1.0) * 100.0, 2)
    else:
        base_pct = float(existing_live.get("base_pct", existing_pricing.get("pago_movil_factor_pct", 10.0)))
        print(f"[WARN] Both reference endpoints failed; retaining base_pct={base_pct}")

    pm_pct = compute_pm_pct_half_up(base_pct, min_floor=min_floor, max_cap=max_cap)

    now_utc = datetime.now(timezone.utc)
    now_vet = now_utc.astimezone(VET_TZ)

    # 3. Build strictly legally-neutral public payload (preserving manual cop_rate, clarity_project_id & telemetry_endpoint)
    live_payload: Dict[str, Any] = {
        "euro_bcv": round(euro_bcv, 2),
        "cop_rate": cop_rate,
        "pm_pct": pm_pct,
        "base_pct": base_pct,
        "cushion_pct": cushion_pct,
        "clarity_project_id": clarity_project_id,
        "telemetry_endpoint": telemetry_endpoint,
        "schedule_vet": "08:00-20:00 VET",
        "updated_vet": now_vet.strftime("%Y-%m-%d %H:%M VET"),
        "updated_iso": now_utc.replace(microsecond=0).isoformat(),
        "mode": "auto-hourly-vet",
    }

    serialized = json.dumps(live_payload, indent=2, ensure_ascii=False) + "\n"
    lower_check = serialized.lower()
    for term in FORBIDDEN_PUBLIC_TERMS:
        assert term not in lower_check, f"Legal neutrality check failed: found '{term}' in live_fx.json!"

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    LIVE_FX_PATH.write_text(serialized, encoding="utf-8")
    print(f"[FX] Wrote {LIVE_FX_PATH} -> euro_bcv={live_payload['euro_bcv']} | cop_rate={cop_rate} | base_pct={base_pct}% | pm_pct={pm_pct}% (half-up int, cushion=0.0)")

    # 4. Sync data/pricing_config.json mirror fields (preserving tarifario_fina & all other fields)
    if existing_pricing:
        existing_pricing["euro_bcv_rate"] = round(euro_bcv, 2)
        existing_pricing["cop_rate"] = cop_rate
        existing_pricing["pago_movil_factor_pct"] = pm_pct
        existing_pricing["pm_cushion_pct"] = 0.0
        existing_pricing["clarity_project_id"] = clarity_project_id
        existing_pricing["telemetry_endpoint"] = telemetry_endpoint
        existing_pricing["updated_at"] = now_vet.strftime("%Y-%m-%d")
        PRICING_CONFIG_PATH.write_text(
            json.dumps(existing_pricing, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        print(f"[FX] Synced {PRICING_CONFIG_PATH} (euro_bcv_rate={existing_pricing['euro_bcv_rate']}, cop_rate={cop_rate}, pago_movil_factor_pct={pm_pct}, pm_cushion_pct=0.0)")

    return 0


if __name__ == "__main__":
    sys.exit(main())
