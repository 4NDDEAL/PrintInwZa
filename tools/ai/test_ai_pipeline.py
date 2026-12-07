from __future__ import annotations

import re
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from prepare_dataset import (
    extract_episodes_from_serial_log,
    extract_episodes_from_telemetry_csv,
    generate_bootstrap_episodes,
    optimal_fan_duration,
    simulate_episode_physics,
)
from train_model import (
    AIR_GATE_C,
    FAN_FEATURES,
    REC_FEATURES,
    recommend_fan_py,
    render_c_header,
    train_and_export,
)
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor

NODE_RE = re.compile(
    r"\{\s*(-?\d+),\s*(-?\d+),\s*(-?\d+),\s*([-+0-9.eE]+)f,\s*([-+0-9.eE]+)f\s*\}"
)


def _parse_c_forest(header_text: str, prefix: str) -> tuple[list[tuple[int, int, int, float, float]], list[int]]:
    nodes_block = re.search(
        rf"static const AiTreeNode {prefix}_NODES\[\d+\]\s*=\s*\{{(.*?)\}};",
        header_text,
        re.DOTALL,
    )
    roots_block = re.search(
        rf"static const uint16_t {prefix}_TREE_ROOTS\[\d+\]\s*=\s*\{{(.*?)\}};",
        header_text,
        re.DOTALL,
    )
    assert nodes_block is not None
    assert roots_block is not None

    nodes = [
        (int(f), int(l), int(r), float(th), float(val))
        for f, l, r, th, val in NODE_RE.findall(nodes_block.group(1))
    ]
    roots = [int(x.strip()) for x in roots_block.group(1).split(",") if x.strip()]
    return nodes, roots


def _eval_c_forest(nodes: list[tuple[int, int, int, float, float]], roots: list[int], x: np.ndarray) -> float:
    total = 0.0
    for root in roots:
        idx = root
        while True:
            feat, left, right, thresh, val = nodes[idx]
            if feat < 0:
                total += val
                break
            idx = left if float(np.float32(x[feat])) <= float(np.float32(thresh)) else right
    return total / len(roots)


def test_bootstrap_and_c_header_parity(tmp_path: Path) -> None:
    df = generate_bootstrap_episodes(240, seed=123)
    assert len(df) == 240
    assert set(df["fan"].unique()) == {0, 1}
    assert (df.loc[df["fan"] == 0, "fan_dur_s"] == 0).all()
    assert df.loc[df["fan"] == 1, "fan_dur_s"].between(15, 60).all()
    assert set(df["should_fan_on"].unique()) == {0, 1}

    ds_path = tmp_path / "episodes.csv"
    header_path = tmp_path / "ai_models.h"
    metrics_path = tmp_path / "metrics.json"
    df.to_csv(ds_path, index=False)

    metrics = train_and_export(
        dataset_path=ds_path,
        header_out=header_path,
        metrics_out=metrics_path,
        n_trees=6,
        rec_depth=5,
        fan_depth=4,
        seed=7,
    )
    assert metrics["recovery"]["r2"] > 0.85
    assert metrics["fan_policy"]["accuracy"] > 0.85
    assert header_path.is_file()

    # Train identical full-data sklearn models to verify exact C array parity
    X_rec = df[REC_FEATURES].to_numpy(dtype=np.float32)
    y_rec = df["recovery_s"].to_numpy(dtype=np.float32)
    X_fan = df[FAN_FEATURES].to_numpy(dtype=np.float32)
    y_fan = df["should_fan_on"].to_numpy(dtype=int)

    rec_rf = RandomForestRegressor(n_estimators=6, max_depth=5, min_samples_leaf=4, random_state=7).fit(X_rec, y_rec)
    fan_rf = RandomForestClassifier(n_estimators=6, max_depth=4, min_samples_leaf=4, random_state=7).fit(X_fan, y_fan)

    header_text = render_c_header(rec_rf, fan_rf, metrics)
    rec_nodes, rec_roots = _parse_c_forest(header_text, "AI_REC")
    fan_nodes, fan_roots = _parse_c_forest(header_text, "AI_FAN")

    py_rec = rec_rf.predict(X_rec[:30])
    py_fan = fan_rf.predict_proba(X_fan[:30])[:, 1]

    for i in range(30):
        c_rec = _eval_c_forest(rec_nodes, rec_roots, X_rec[i])
        c_fan = _eval_c_forest(fan_nodes, fan_roots, X_fan[i])
        assert c_rec == pytest.approx(float(py_rec[i]), abs=1e-3)
        assert c_fan == pytest.approx(float(py_fan[i]), abs=1e-4)


def test_extract_from_telemetry_csv_and_serial_log(tmp_path: Path) -> None:
    # 1) Raw telemetry CSV with one door open -> close -> cool down episode
    rows = [
        {"ts": 1_763_280_000_000, "t_air": 4.8, "t_food": 4.7, "door": 0, "door_open_s": 0, "comp": 1, "fan": 0, "room_t": 29.0, "room_h": 60.0},
        {"ts": 1_763_280_010_000, "t_air": 7.4, "t_food": 5.1, "door": 1, "door_open_s": 10, "comp": 1, "fan": 0, "room_t": 29.0, "room_h": 60.0},
        {"ts": 1_763_280_012_000, "t_air": 7.6, "t_food": 5.2, "door": 0, "door_open_s": 0, "comp": 1, "fan": 1, "room_t": 29.0, "room_h": 60.0},
        {"ts": 1_763_280_030_000, "t_air": 6.1, "t_food": 5.1, "door": 0, "door_open_s": 0, "comp": 1, "fan": 1, "room_t": 29.0, "room_h": 60.0},
        {"ts": 1_763_280_052_000, "t_air": 5.1, "t_food": 4.9, "door": 0, "door_open_s": 0, "comp": 1, "fan": 0, "room_t": 29.0, "room_h": 60.0},
    ]
    csv_path = tmp_path / "telemetry.csv"
    pd.DataFrame(rows).to_csv(csv_path, index=False)

    ep_csv = extract_episodes_from_telemetry_csv(csv_path)
    assert len(ep_csv) == 1
    assert ep_csv.loc[0, "fan"] == 1
    assert ep_csv.loc[0, "door_open_s"] == 10
    assert ep_csv.loc[0, "recovery_s"] == pytest.approx(40.0, abs=0.1)
    assert ep_csv.loc[0, "fan_dur_s"] == 40  # fan=1 from t=12 s until fan=0 at t=52 s

    # 2) Gateway serial log parsing
    log_path = tmp_path / "gateway.log"
    log_path.write_text(
        "[GW 12000] RX A seq=10 t_air=7.20\n"
        "[GW 55000] RECOVERY_LOG t_air=7.50 t_food=5.20 room_t=29.50 room_h=62.00 door_open_s=12 comp=1 fan=1 fan_dur_s=28 mode=2 recovery_s=34.5\n"
        "[GW 99000] RECOVERY_LOG t_air=6.80 t_food=5.00 room_t=29.40 room_h=61.00 door_open_s=8 comp=1 fan=0 fan_dur_s=0 mode=3 recovery_s=58.0\n",
        encoding="utf-8",
    )
    ep_log = extract_episodes_from_serial_log(log_path)
    assert len(ep_log) == 2
    assert list(ep_log["fan"]) == [1, 0]
    assert list(ep_log["recovery_s"]) == [34.5, 58.0]
    assert list(ep_log["fan_dur_s"]) == [28, 0]


def test_fan_duration_physics_is_monotonic_and_saturates() -> None:
    cond = dict(t_air=9.0, t_food=6.0, room_t=30.0, room_h=65.0, door_open_s=20, comp=1)
    recs = [simulate_episode_physics(**cond, fan=int(d > 0), rng=None, fan_dur_s=d) for d in (0, 15, 30, 45, 60, 120)]
    assert all(a >= b for a, b in zip(recs, recs[1:]))  # longer fan never slows cooling
    best_d, rec_off, rec_best = optimal_fan_duration(**cond)
    assert 15 <= best_d <= 60 and rec_best < rec_off

    # Already cold: the oracle keeps the fan off
    cold = dict(cond, t_air=4.0, t_food=3.8)
    assert optimal_fan_duration(**cold)[0] == 0


def _eval_c_recommend(header_text: str, cond: dict, min_gain_s: float = 6.0) -> int:
    """Re-implement ai_recommend_fan() on the parsed C tables (float32 like the ESP32)."""
    rec_nodes, rec_roots = _parse_c_forest(header_text, "AI_REC")
    fan_nodes, fan_roots = _parse_c_forest(header_text, "AI_FAN")
    step = int(re.search(r"#define AI_DUR_STEP_S\s+(\d+)", header_text).group(1))
    cost = float(re.search(r"#define AI_FAN_COST_PER_S\s+([0-9.]+)f", header_text).group(1))
    lo = int(re.search(r"#define AI_DEFAULT_MIN_DUR_S\s+(\d+)", header_text).group(1))
    hi = int(re.search(r"#define AI_DEFAULT_MAX_DUR_S\s+(\d+)", header_text).group(1))
    base = [cond[k] for k in ("t_air", "t_food", "room_t", "room_h", "door_open_s", "comp")]
    pred = lambda d: max(0.0, _eval_c_forest(rec_nodes, rec_roots, np.array(base + [d], dtype=np.float32)))
    prob = _eval_c_forest(fan_nodes, fan_roots, np.array(base, dtype=np.float32))
    off = pred(0)
    best_d, best_p, best_c = 0, off, off
    for d in range(lo, hi + 1, step):
        p = pred(d)
        if p + cost * d < best_c - 0.001:
            best_d, best_p, best_c = d, p, p + cost * d
    on = cond["t_air"] >= AIR_GATE_C and best_d > 0 and (off - best_p >= min_gain_s or prob >= 0.5)
    return best_d if on else 0


def test_ai_chooses_fan_duration_close_to_oracle(tmp_path: Path) -> None:
    df = generate_bootstrap_episodes(1200, seed=5)
    ds_path = tmp_path / "episodes.csv"
    header_path = tmp_path / "ai_models.h"
    df.to_csv(ds_path, index=False)
    metrics = train_and_export(ds_path, header_path, None, n_trees=8, rec_depth=8, fan_depth=5, seed=3)

    fd = metrics["fan_duration"]
    assert fd["duration_mae_s"] < 10.0
    assert fd["on_off_agreement"] > 0.9
    # Smarter than a fixed 30 s pulse: saves more recovery time on average
    assert fd["mean_recovery_saved_s"]["ai"] > fd["mean_recovery_saved_s"]["fixed_30s_rule"]

    # The C header's ai_recommend_fan() and the Python mirror pick the same duration
    rec_rf = RandomForestRegressor(n_estimators=8, max_depth=8, min_samples_leaf=4, random_state=3)
    fan_rf = RandomForestClassifier(n_estimators=8, max_depth=5, min_samples_leaf=4, random_state=3)
    rec_rf.fit(df[REC_FEATURES].to_numpy(dtype=np.float32), df["recovery_s"].to_numpy(dtype=np.float32))
    fan_rf.fit(df[FAN_FEATURES].to_numpy(dtype=np.float32), df["should_fan_on"].to_numpy(dtype=int))
    header_text = render_c_header(rec_rf, fan_rf, metrics)
    warm = dict(t_air=10.0, t_food=6.5, room_t=31.0, room_h=70.0, door_open_s=40, comp=1)
    mild = dict(t_air=6.4, t_food=5.6, room_t=27.0, room_h=60.0, door_open_s=8, comp=1)
    cold = dict(t_air=4.2, t_food=4.0, room_t=26.0, room_h=55.0, door_open_s=3, comp=1)
    for cond in (warm, mild, cold):
        assert _eval_c_recommend(header_text, cond) == recommend_fan_py(rec_rf, fan_rf, cond)[0]
    assert recommend_fan_py(rec_rf, fan_rf, cold)[0] == 0
    assert recommend_fan_py(rec_rf, fan_rf, warm)[0] >= recommend_fan_py(rec_rf, fan_rf, mild)[0]
