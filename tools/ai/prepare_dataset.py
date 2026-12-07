#!/usr/bin/env python3
"""
Smart Fridge Guard — Phase 2 AI Dataset Preparation
===================================================
Extracts labeled door-close cooling recovery episodes from:
  1) Telemetry CSV logs (from tools/mqtt_monitor.py --csv or Web Dashboard export)
  2) Gateway Serial logs containing "[GW ...] RECOVERY_LOG ..." lines
  3) Physics-calibrated bootstrap simulator (--bootstrap N) for initial training

Outputs standardized episodes CSV with columns:
  t_air,t_food,room_t,room_h,door_open_s,comp,fan,fan_dur_s,recovery_s,should_fan_on,source

`fan_dur_s` is how long the fan ran after the door closed (0 = fan off). The
recovery model learns recovery_s as a function of it, so the Gateway can try
several durations and pick the best one (see optimal_fan_duration()).
"""

from __future__ import annotations

import argparse
import math
import random
import re
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

DEFAULT_OUT_PATH = Path(__file__).resolve().parent / "data" / "episodes.csv"

RECOVERY_LOG_RE = re.compile(
    r"RECOVERY_LOG\s+"
    r"t_air=(?P<t_air>-?\d+(?:\.\d+)?)\s+"
    r"t_food=(?P<t_food>-?\d+(?:\.\d+)?)\s+"
    r"room_t=(?P<room_t>-?\d+(?:\.\d+)?)\s+"
    r"room_h=(?P<room_h>-?\d+(?:\.\d+)?)\s+"
    r"door_open_s=(?P<door_open_s>\d+)\s+"
    r"comp=(?P<comp>[01])\s+"
    r"fan=(?P<fan>[01])\s+"
    r"fan_dur_s=(?P<fan_dur_s>\d+)\s+"
    r"mode=(?P<mode>\d+)\s+"
    r"recovery_s=(?P<recovery_s>-?\d+(?:\.\d+)?)"
)

OUTPUT_COLUMNS = [
    "t_air",
    "t_food",
    "room_t",
    "room_h",
    "door_open_s",
    "comp",
    "fan",
    "fan_dur_s",
    "recovery_s",
    "should_fan_on",
    "source",
]


# Candidate fan durations the Gateway evaluates (must match AI_DUR_* in ai_models.h)
FAN_DUR_MIN_S = 15
FAN_DUR_MAX_S = 60
FAN_DUR_STEP_S = 5
# Penalty in "seconds of recovery" per second of fan run (energy / noise / wear).
# Must stay below the per-second saving of the fan (~0.40 s/s) or the fan is never worth it.
FAN_COST_PER_S = 0.20
LEGACY_FAN_DUR_S = 30  # Assumed duration for old logs that only recorded fan=1


def fan_duration_candidates() -> list[int]:
    return [0] + list(range(FAN_DUR_MIN_S, FAN_DUR_MAX_S + 1, FAN_DUR_STEP_S))


def simulate_episode_physics(
    t_air: float,
    t_food: float,
    room_t: float,
    room_h: float,
    door_open_s: float,
    comp: int,
    fan: int,
    rng: random.Random | None,
    fan_dur_s: float | None = None,
) -> float:
    """
    Physics-grounded thermal recovery model (Newton cooling + forced convection).
    Returns simulated seconds for t_air to cool back down to <= 5.5 C.

    The fan only speeds up cooling while it runs: for the first `fan_dur_s`
    seconds the cooling rate is multiplied, after that it falls back to the
    natural rate. `fan_dur_s=None` keeps the legacy meaning (fan=1 for the whole
    episode). Pass rng=None for a noise-free (expected) value.
    """
    if fan_dur_s is None:
        fan_dur_s = 600.0 if fan else 0.0
    fan_dur_s = max(0.0, float(fan_dur_s))

    target_c = 5.5
    if t_air <= target_c:
        # Already at or below target; minor settling time if door was just opened
        base = 3.0 if door_open_s > 2 else 0.5
        if rng is None:
            return base
        return max(0.0, round(rng.gauss(base, 1.0), 1))

    # Cooling rate per second (deg C / s) depends on compressor and ambient load
    comp_power = 0.042 if comp == 1 else 0.011
    # Higher room temperature & humidity increase thermal infiltration / latent load
    ambient_load = 1.0 + max(0.0, (room_t - 25.0) * 0.022) + max(0.0, (room_h - 55.0) * 0.004)
    # Food proxy acts as thermal inertia buffer
    food_offset = max(0.0, (t_food - 5.0) * 0.05)

    base_rate = max(0.004, comp_power / ambient_load)
    # Fan improves evaporator-to-air heat transfer (~1.68x). Without the compressor
    # circulating air also equalizes cold pockets, so the relative help is larger.
    fan_rate = base_rate * (1.68 if comp == 1 else 1.98)

    delta_t = (t_air - target_c) + food_offset + min(1.5, door_open_s * 0.012)
    need = delta_t * (1.0 + 0.06 * math.log1p(delta_t))  # "degree-seconds" of work left

    fan_capacity = fan_rate * fan_dur_s
    if fan_capacity >= need:
        base_s = need / fan_rate
    else:
        base_s = fan_dur_s + (need - fan_capacity) / base_rate

    if rng is None:
        return float(max(2.0, min(600.0, base_s)))
    noisy_s = base_s * rng.gauss(1.0, 0.06) + rng.gauss(0.0, 2.5)
    return float(max(2.0, min(600.0, round(noisy_s, 1))))


def optimal_fan_duration(
    t_air: float,
    t_food: float,
    room_t: float,
    room_h: float,
    door_open_s: float,
    comp: int,
    cost_per_s: float = FAN_COST_PER_S,
) -> tuple[int, float, float]:
    """
    Oracle answer from the noise-free simulator: the candidate duration with the
    lowest recovery_s + cost_per_s * fan_dur_s. Returns (duration, rec_off, rec_best).
    Same search the Gateway runs on the learned model in ai_recommend_fan().
    """
    rec_off = simulate_episode_physics(t_air, t_food, room_t, room_h, door_open_s, comp, 0, None, 0)
    best_d, best_rec, best_cost = 0, rec_off, rec_off
    for d in fan_duration_candidates()[1:]:
        rec = simulate_episode_physics(t_air, t_food, room_t, room_h, door_open_s, comp, 1, None, d)
        cost = rec + cost_per_s * d
        if cost < best_cost - 1e-6:
            best_d, best_rec, best_cost = d, rec, cost
    return best_d, rec_off, best_rec


def sample_conditions(rng: random.Random) -> dict[str, Any]:
    """Draw one realistic door-close situation."""
    room_t = round(rng.uniform(22.0, 35.0), 1)
    room_h = round(rng.uniform(42.0, 82.0), 1)
    t_food = round(rng.uniform(3.2, 7.8), 2)

    # Mix short checks, normal openings, and long door-left-open cases
    bucket = rng.random()
    if bucket < 0.25:
        door_open_s = rng.randint(1, 5)
        t_air = round(t_food + rng.uniform(-0.2, 1.1), 2)
    elif bucket < 0.75:
        door_open_s = rng.randint(6, 25)
        t_air = round(t_food + rng.uniform(0.8, 3.8), 2)
    else:
        door_open_s = rng.randint(26, 90)
        t_air = round(t_food + rng.uniform(2.5, 7.5), 2)

    t_air = max(2.5, min(18.0, t_air))
    comp = 1 if (t_air >= 5.5 or rng.random() < 0.65) else 0
    return {
        "t_air": t_air,
        "t_food": t_food,
        "room_t": room_t,
        "room_h": room_h,
        "door_open_s": door_open_s,
        "comp": comp,
    }


def generate_bootstrap_episodes(n_samples: int, seed: int = 42, min_gain_s: float = 6.0) -> pd.DataFrame:
    """
    Generate grouped bootstrap episodes: each sampled situation is simulated with
    the fan off and with several fan durations, so the recovery regressor learns
    how recovery_s changes with fan_dur_s and the policy classifier learns when
    any fan run is worth it.
    """
    rng = random.Random(seed)
    rows: list[dict[str, Any]] = []

    per_cond = 6  # fan off, 15/30/45/60 s, and one random duration
    n_cond = max(1, n_samples // per_cond)
    remaining = n_samples
    for _ in range(n_cond):
        c = sample_conditions(rng)
        best_d, rec_off, rec_best = optimal_fan_duration(**c)
        should_fan = 1 if (best_d > 0 and (rec_off - rec_best) >= min_gain_s) else 0

        durs = [0, 15, 30, 45, 60, rng.randint(FAN_DUR_MIN_S, FAN_DUR_MAX_S)]
        take = per_cond if remaining >= per_cond else remaining
        for d in durs[:take]:
            rec = simulate_episode_physics(**c, fan=1 if d > 0 else 0, rng=rng, fan_dur_s=d)
            rows.append(
                {
                    **c,
                    "fan": 1 if d > 0 else 0,
                    "fan_dur_s": d,
                    "recovery_s": rec,
                    "should_fan_on": should_fan,
                    "source": "bootstrap",
                }
            )
        remaining -= take

    return pd.DataFrame(rows, columns=OUTPUT_COLUMNS)


def _parse_timestamps_sec(df: pd.DataFrame) -> np.ndarray:
    """Resolve monotonic timestamp in seconds from ts (epoch ms), rx_ms, or received_iso."""
    if "ts" in df.columns:
        ts_num = pd.to_numeric(df["ts"], errors="coerce")
        if ts_num.notna().sum() >= 2 and ts_num.max() > 1_000_000_000_000:
            return (ts_num.ffill().bfill() / 1000.0).to_numpy(dtype=float)

    if "rx_ms" in df.columns:
        rx_num = pd.to_numeric(df["rx_ms"], errors="coerce")
        if rx_num.notna().sum() >= 2:
            return (rx_num.ffill().bfill() / 1000.0).to_numpy(dtype=float)

    for iso_col in ("received_iso", "rx_iso"):
        if iso_col in df.columns:
            dt = pd.to_datetime(df[iso_col], errors="coerce")
            if dt.notna().sum() >= 2:
                return (dt.astype("int64") / 1e9).to_numpy(dtype=float)

    # Fallback: 2s spacing
    return np.arange(len(df), dtype=float) * 2.0


def extract_episodes_from_telemetry_csv(
    csv_path: Path,
    target_air_c: float = 5.5,
    max_recovery_s: float = 600.0,
) -> pd.DataFrame:
    """
    Extract door-close recovery episodes from mqtt_monitor.py or Web Dashboard CSV logs,
    or load pre-aggregated recovery_log episode CSVs directly.
    """
    df = pd.read_csv(csv_path)
    if df.empty or "t_air" not in df.columns:
        return pd.DataFrame(columns=OUTPUT_COLUMNS)

    # Direct recovery_log episode CSV (from mqtt_monitor.py --episodes-csv)
    if "recovery_s" in df.columns and "door" not in df.columns:
        ep = df.copy()
        for col, default in (
            ("t_food", np.nan),
            ("room_t", 28.0),
            ("room_h", 60.0),
            ("door_open_s", 5),
            ("comp", 0),
            ("fan", 0),
        ):
            if col not in ep.columns:
                ep[col] = default
        if "fan_dur_s" not in ep.columns:
            ep["fan_dur_s"] = np.nan
        ep["t_air"] = pd.to_numeric(ep["t_air"], errors="coerce")
        ep["t_food"] = pd.to_numeric(ep["t_food"], errors="coerce").fillna(ep["t_air"] + 0.3)
        ep["room_t"] = pd.to_numeric(ep["room_t"], errors="coerce").fillna(28.0)
        ep["room_h"] = pd.to_numeric(ep["room_h"], errors="coerce").fillna(60.0)
        ep["door_open_s"] = pd.to_numeric(ep["door_open_s"], errors="coerce").fillna(5).astype(int)
        ep["comp"] = pd.to_numeric(ep["comp"], errors="coerce").fillna(0).astype(int)
        ep["fan"] = pd.to_numeric(ep["fan"], errors="coerce").fillna(0).astype(int)
        legacy_dur = ep["fan"] * LEGACY_FAN_DUR_S
        ep["fan_dur_s"] = pd.to_numeric(ep["fan_dur_s"], errors="coerce").fillna(legacy_dur).astype(int)
        ep.loc[ep["fan"] == 0, "fan_dur_s"] = 0
        ep["recovery_s"] = pd.to_numeric(ep["recovery_s"], errors="coerce")
        ep = ep.dropna(subset=["t_air", "recovery_s"]).copy()
        ep["should_fan_on"] = -1
        ep["source"] = csv_path.name
        return _label_real_episodes_policy(ep[OUTPUT_COLUMNS])

    if "door" not in df.columns:
        return pd.DataFrame(columns=OUTPUT_COLUMNS)

    df = df.copy()
    df["_t_sec"] = _parse_timestamps_sec(df)
    df = df.sort_values("_t_sec").reset_index(drop=True)

    for col, default in (
        ("t_air", np.nan),
        ("t_food", np.nan),
        ("room_t", 28.0),
        ("room_h", 60.0),
        ("door_open_s", 0.0),
        ("comp", 0),
        ("fan", 0),
        ("door", 0),
    ):
        if col not in df.columns:
            df[col] = default
        df[col] = pd.to_numeric(df[col], errors="coerce")

    df["door"] = df["door"].fillna(0).astype(int)
    df["comp"] = df["comp"].fillna(0).astype(int)
    df["fan"] = df["fan"].fillna(0).astype(int)

    rows: list[dict[str, Any]] = []
    n = len(df)
    pre_open_air = float(df.loc[0, "t_air"]) if not pd.isna(df.loc[0, "t_air"]) else target_air_c

    i = 1
    while i < n:
        prev_door = int(df.loc[i - 1, "door"])
        cur_door = int(df.loc[i, "door"])

        if prev_door == 0 and cur_door == 0 and not pd.isna(df.loc[i, "t_air"]):
            pre_open_air = float(df.loc[i, "t_air"])

        # Detect door close edge (1 -> 0)
        if prev_door == 1 and cur_door == 0:
            close_ts = float(df.loc[i, "_t_sec"])
            t_air = df.loc[i, "t_air"]
            if pd.isna(t_air):
                i += 1
                continue

            t_air = float(t_air)
            t_food = float(df.loc[i, "t_food"]) if not pd.isna(df.loc[i, "t_food"]) else round(t_air + 0.3, 2)
            room_t = float(df.loc[i, "room_t"]) if not pd.isna(df.loc[i, "room_t"]) else 28.0
            room_h = float(df.loc[i, "room_h"]) if not pd.isna(df.loc[i, "room_h"]) else 60.0
            door_open_s = float(df.loc[i - 1, "door_open_s"]) if not pd.isna(df.loc[i - 1, "door_open_s"]) else 5.0
            comp = int(df.loc[i, "comp"])

            # Check if fan was active at close or turned ON within 6 s after closing
            fan = int(df.loc[i, "fan"])
            k = i
            while k < n and (float(df.loc[k, "_t_sec"]) - close_ts) <= 6.0:
                if int(df.loc[k, "fan"]) == 1:
                    fan = 1
                    break
                k += 1

            # Measure how long that fan run lasted (first fan=1 sample -> first fan=0 after it)
            fan_dur_s = 0
            if fan == 1:
                fan_start = float(df.loc[k, "_t_sec"]) if k < n else close_ts
                fan_end = fan_start
                m = k
                while m < n and int(df.loc[m, "fan"]) == 1 and (float(df.loc[m, "_t_sec"]) - fan_start) <= 120.0:
                    m += 1
                fan_end = float(df.loc[m, "_t_sec"]) if m < n else float(df.loc[n - 1, "_t_sec"])
                fan_dur_s = int(round(max(1.0, fan_end - fan_start)))

            goal_c = min(target_air_c, pre_open_air + 0.4)
            recovery_s: float | None = None
            j = i
            while j < n:
                dt = float(df.loc[j, "_t_sec"]) - close_ts
                if dt > max_recovery_s:
                    recovery_s = max_recovery_s
                    break
                # Stop tracking if door re-opens before full recovery
                if j > i and int(df.loc[j, "door"]) == 1:
                    break
                cur_air = df.loc[j, "t_air"]
                if not pd.isna(cur_air) and float(cur_air) <= goal_c:
                    recovery_s = round(max(0.0, dt), 1)
                    break
                j += 1

            if recovery_s is not None:
                rows.append(
                    {
                        "t_air": round(t_air, 2),
                        "t_food": round(t_food, 2),
                        "room_t": round(room_t, 2),
                        "room_h": round(room_h, 2),
                        "door_open_s": int(max(0, round(door_open_s))),
                        "comp": comp,
                        "fan": fan,
                        "fan_dur_s": fan_dur_s,
                        "recovery_s": recovery_s,
                        "should_fan_on": -1,  # Labelled via counterfactual pairing below
                        "source": csv_path.name,
                    }
                )
        i += 1

    out_df = pd.DataFrame(rows, columns=OUTPUT_COLUMNS)
    return _label_real_episodes_policy(out_df)


def extract_episodes_from_serial_log(log_path: Path) -> pd.DataFrame:
    """Parse Gateway Serial RECOVERY_LOG lines into episodes."""
    rows: list[dict[str, Any]] = []
    text = log_path.read_text(encoding="utf-8", errors="replace")
    for line in text.splitlines():
        m = RECOVERY_LOG_RE.search(line)
        if not m:
            continue
        rec_s = float(m.group("recovery_s"))
        if rec_s < 0:
            continue
        rows.append(
            {
                "t_air": float(m.group("t_air")),
                "t_food": float(m.group("t_food")),
                "room_t": float(m.group("room_t")),
                "room_h": float(m.group("room_h")),
                "door_open_s": int(m.group("door_open_s")),
                "comp": int(m.group("comp")),
                "fan": int(m.group("fan")),
                "fan_dur_s": int(m.group("fan_dur_s")) if int(m.group("fan")) else 0,
                "recovery_s": rec_s,
                "should_fan_on": -1,
                "source": log_path.name,
            }
        )
    out_df = pd.DataFrame(rows, columns=OUTPUT_COLUMNS)
    return _label_real_episodes_policy(out_df)


def _label_real_episodes_policy(df: pd.DataFrame, min_gain_s: float = 6.0) -> pd.DataFrame:
    """
    Assign `should_fan_on` (0/1) to real logged episodes by comparing against
    the nearest opposite-fan episodes when available, else a thermal rule fallback.
    """
    if df.empty:
        return df
    df = df.copy()

    feat_cols = ["t_air", "t_food", "room_t", "room_h", "door_open_s", "comp"]
    scales = np.array([2.0, 2.0, 5.0, 15.0, 15.0, 1.0], dtype=float)

    fan0 = df[df["fan"] == 0]
    fan1 = df[df["fan"] == 1]

    labels: list[int] = []
    for idx, row in df.iterrows():
        x = row[feat_cols].to_numpy(dtype=float) / scales
        fan_val = int(row["fan"])
        rec_val = float(row["recovery_s"])

        opposite = fan1 if fan_val == 0 else fan0
        if not opposite.empty:
            opp_x = opposite[feat_cols].to_numpy(dtype=float) / scales
            dists = np.linalg.norm(opp_x - x, axis=1)
            nearest_idx = int(np.argmin(dists))
            if dists[nearest_idx] < 1.8:
                opp_rec = float(opposite.iloc[nearest_idx]["recovery_s"])
                gain = (rec_val - opp_rec) if fan_val == 0 else (opp_rec - rec_val)
                labels.append(1 if (gain >= min_gain_s and row["t_air"] >= 5.3) else 0)
                continue

        # Fallback heuristic when no nearby opposite-fan sample exists yet
        labels.append(1 if (row["t_air"] >= 6.0 or (row["door_open_s"] >= 5 and row["t_air"] >= 5.6)) else 0)

    df["should_fan_on"] = labels
    return df


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Prepare training dataset for Smart Fridge Guard Phase 2 AI"
    )
    parser.add_argument(
        "--csv",
        nargs="*",
        type=Path,
        default=[],
        help="Telemetry CSV file(s) from mqtt_monitor.py or Web Dashboard",
    )
    parser.add_argument(
        "--serial-log",
        nargs="*",
        type=Path,
        default=[],
        help="Gateway Serial log file(s) containing RECOVERY_LOG lines",
    )
    parser.add_argument(
        "--bootstrap",
        type=int,
        default=0,
        help="Generate N physics-calibrated bootstrap episodes (e.g. 1800)",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Random seed for bootstrap generator",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=DEFAULT_OUT_PATH,
        help=f"Output episodes CSV path (default: {DEFAULT_OUT_PATH})",
    )
    args = parser.parse_args()

    frames: list[pd.DataFrame] = []

    for csv_path in args.csv:
        if csv_path.is_file():
            ep = extract_episodes_from_telemetry_csv(csv_path)
            print(f"[CSV] {csv_path}: extracted {len(ep)} episode(s)")
            if not ep.empty:
                frames.append(ep)
        else:
            print(f"[WARN] CSV not found: {csv_path}")

    for log_path in args.serial_log:
        if log_path.is_file():
            ep = extract_episodes_from_serial_log(log_path)
            print(f"[LOG] {log_path}: extracted {len(ep)} episode(s)")
            if not ep.empty:
                frames.append(ep)
        else:
            print(f"[WARN] Serial log not found: {log_path}")

    if args.bootstrap > 0 or not frames:
        n_boot = args.bootstrap if args.bootstrap > 0 else 1800
        boot_df = generate_bootstrap_episodes(n_boot, seed=args.seed)
        print(f"[BOOTSTRAP] Generated {len(boot_df)} physics-calibrated episodes")
        frames.append(boot_df)

    combined = pd.concat(frames, ignore_index=True)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    combined.to_csv(args.out, index=False)
    print(f"[DONE] Saved {len(combined)} episodes -> {args.out}")
    print(
        f"       fan=1 share: {(combined['fan'] == 1).mean():.1%} | "
        f"should_fan_on=1 share: {(combined['should_fan_on'] == 1).mean():.1%} | "
        f"median recovery: {combined['recovery_s'].median():.1f}s"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
