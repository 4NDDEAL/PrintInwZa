#!/usr/bin/env python3
"""
Smart Fridge Guard — Phase 2 AI Model Training & ESP32 C99 Exporter
===================================================================
Trains two compact scikit-learn Random Forest models from episodes.csv:
  1) RecoveryRegressor : predicts recovery_s from 7 features
     [t_air, t_food, room_t, room_h, door_open_s, comp_on, fan_dur_s]
     (fan_dur_s = how long the fan runs after the door closes, 0 = off)
  2) FanPolicyClassifier: predicts P(should_fan_on == 1) from 6 features
     [t_air, t_food, room_t, room_h, door_open_s, comp_on]

Exports a self-contained, zero-dependency C99 header to:
  firmware/gateway/ai_models.h
so both PlatformIO and Arduino IDE compile with no extra C libraries.

Fan duration decision (ai_recommend_fan in the header):
  The Gateway asks the recovery model "how long until cold again?" for
  fan_dur_s = 0, 15, 20, ..., 60 s and picks the duration with the lowest
      predicted_recovery_s + FAN_COST_PER_S * fan_dur_s
  i.e. the fan runs only as long as it still buys enough faster cooling.
  recommend_fan_py() below is the exact Python mirror used for metrics/tests.
"""

from __future__ import annotations

import argparse
import json
import random
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier, RandomForestRegressor
from sklearn.metrics import (
    accuracy_score,
    f1_score,
    mean_absolute_error,
    precision_score,
    r2_score,
    recall_score,
    root_mean_squared_error,
)
from sklearn.model_selection import train_test_split

from prepare_dataset import DEFAULT_OUT_PATH as DEFAULT_DATASET_PATH
from prepare_dataset import (
    FAN_COST_PER_S,
    FAN_DUR_MAX_S,
    FAN_DUR_MIN_S,
    FAN_DUR_STEP_S,
    LEGACY_FAN_DUR_S,
    generate_bootstrap_episodes,
    optimal_fan_duration,
    sample_conditions,
)

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
DEFAULT_HEADER_OUT = REPO_ROOT / "firmware" / "gateway" / "ai_models.h"
DEFAULT_METRICS_OUT = Path(__file__).resolve().parent / "data" / "model_metrics.json"

REC_FEATURES = ["t_air", "t_food", "room_t", "room_h", "door_open_s", "comp", "fan_dur_s"]
AIR_GATE_C = 5.3       # below this the fridge is already cold enough: never run the fan
PROB_GATE = 0.50
REAL_SAMPLE_WEIGHT = 3.0  # real logged episodes count more than simulated ones
FAN_FEATURES = ["t_air", "t_food", "room_t", "room_h", "door_open_s", "comp"]


def _fmt_c_float(v: float) -> str:
    s = f"{float(v):.8g}"
    if "." not in s and "e" not in s and "E" not in s:
        s += ".0"
    return f"{s}f"


def _serialize_forest_to_c(
    estimators: list[Any],
    prefix: str,
    is_classifier: bool,
) -> tuple[str, list[int], list[int]]:
    """
    Convert a scikit-learn RandomForest (Regressor or binary Classifier) into
    flat flash-friendly C99 node arrays + tree offset/length tables.
    """
    nodes_lines: list[str] = []
    tree_offsets: list[int] = []
    node_cursor = 0

    for tree_idx, est in enumerate(estimators):
        tree = est.tree_
        n_nodes = int(tree.node_count)
        tree_offsets.append(node_cursor)

        for nid in range(n_nodes):
            left = int(tree.children_left[nid])
            right = int(tree.children_right[nid])
            if left == -1 and right == -1:
                feat = -1
                thresh = 0.0
                if is_classifier:
                    counts = tree.value[nid, 0]
                    total = float(np.sum(counts))
                    val = float(counts[1] / total) if (total > 0.0 and len(counts) > 1) else 0.0
                else:
                    val = float(tree.value[nid, 0, 0])
                l_idx = -1
                r_idx = -1
            else:
                feat = int(tree.feature[nid])
                thresh = float(np.float32(tree.threshold[nid]))
                val = 0.0
                l_idx = node_cursor + left
                r_idx = node_cursor + right

            nodes_lines.append(
                f"  {{ {feat:2d}, {l_idx:4d}, {r_idx:4d}, {_fmt_c_float(thresh)}, {_fmt_c_float(val)} }},"
                f" // T{tree_idx}#{nid}"
            )

        node_cursor += n_nodes

    c_array = (
        f"static const AiTreeNode {prefix}_NODES[{node_cursor}] = {{\n"
        + "\n".join(nodes_lines)
        + "\n};\n\n"
        f"static const uint16_t {prefix}_TREE_ROOTS[{len(estimators)}] = {{ "
        + ", ".join(str(o) for o in tree_offsets)
        + " };\n"
    )
    return c_array, tree_offsets, [node_cursor]


def render_c_header(
    rec_model: RandomForestRegressor,
    fan_model: RandomForestClassifier,
    metrics: dict[str, Any],
    min_gain_s: float = 6.0,
    min_dur_s: int = FAN_DUR_MIN_S,
    max_dur_s: int = FAN_DUR_MAX_S,
) -> str:
    rec_c, _, rec_total = _serialize_forest_to_c(
        list(rec_model.estimators_), "AI_REC", is_classifier=False
    )
    fan_c, _, fan_total = _serialize_forest_to_c(
        list(fan_model.estimators_), "AI_FAN", is_classifier=True
    )

    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    rec_n = len(rec_model.estimators_)
    fan_n = len(fan_model.estimators_)

    return f"""#pragma once
// =============================================================================
// Smart Fridge Guard — On-Device Phase 2 AI Models (AUTO-GENERATED)
// Generated by: tools/ai/train_model.py
// Generated at: {generated_at}
// Dataset rows: {metrics['dataset_rows']} | Test MAE: {metrics['recovery']['mae_s']:.2f} s | Fan Acc: {metrics['fan_policy']['accuracy']:.3f}
//
// Models embedded as compact flash-resident decision tree tables (emlearn-style):
//   1) AI_REC : {rec_n} trees ({rec_total[0]} nodes) -> predicts recovery_s
//   2) AI_FAN : {fan_n} trees ({fan_total[0]} nodes) -> predicts P(should_fan_on)
// =============================================================================

#include <stdint.h>
#include <math.h>

#define AI_MODEL_DEPLOYED        1
#define AI_REC_NUM_TREES         {rec_n}
#define AI_FAN_NUM_TREES         {fan_n}
#define AI_DEFAULT_MIN_GAIN_S    {min_gain_s:.2f}f
#define AI_DEFAULT_MIN_DUR_S     {min_dur_s}
#define AI_DEFAULT_MAX_DUR_S     {max_dur_s}
#define AI_DUR_STEP_S            {FAN_DUR_STEP_S}      // candidate duration step (s)
#define AI_FAN_COST_PER_S        {FAN_COST_PER_S:.3f}f  // recovery-seconds penalty per fan-second
#define AI_AIR_GATE_C            {AIR_GATE_C:.2f}f

typedef struct {{
  int8_t  feature;   // -1 for leaf node, else index into float features[]
  int16_t left;      // global index in node array
  int16_t right;     // global index in node array
  float   threshold;
  float   value;     // leaf prediction (seconds or class-1 probability)
}} AiTreeNode;

{rec_c}
{fan_c}
static inline float ai_eval_tree(const AiTreeNode *nodes, uint16_t root_idx, const float *x) {{
  int16_t idx = (int16_t)root_idx;
  // Iterative traversal keeps stack usage O(1) inside FreeRTOS tasks
  for (int guard = 0; guard < 64; guard++) {{
    const AiTreeNode node = nodes[idx];
    if (node.feature < 0) {{
      return node.value;
    }}
    idx = (x[node.feature] <= node.threshold) ? node.left : node.right;
  }}
  return nodes[idx].value;
}}

static inline float ai_predict_recovery_s(
    float t_air,
    float t_food,
    float room_t,
    float room_h,
    float door_open_s,
    uint8_t comp_on,
    float fan_dur_s   // seconds the fan runs after door close (0 = fan off)
) {{
  const float x[7] = {{
    t_air,
    t_food,
    room_t,
    room_h,
    door_open_s,
    comp_on ? 1.0f : 0.0f,
    fan_dur_s
  }};
  float sum = 0.0f;
  for (int i = 0; i < AI_REC_NUM_TREES; i++) {{
    sum += ai_eval_tree(AI_REC_NODES, AI_REC_TREE_ROOTS[i], x);
  }}
  float pred = sum / (float)AI_REC_NUM_TREES;
  return (pred < 0.0f) ? 0.0f : pred;
}}

static inline float ai_predict_fan_prob(
    float t_air,
    float t_food,
    float room_t,
    float room_h,
    float door_open_s,
    uint8_t comp_on
) {{
  const float x[6] = {{
    t_air,
    t_food,
    room_t,
    room_h,
    door_open_s,
    comp_on ? 1.0f : 0.0f
  }};
  float sum = 0.0f;
  for (int i = 0; i < AI_FAN_NUM_TREES; i++) {{
    sum += ai_eval_tree(AI_FAN_NODES, AI_FAN_TREE_ROOTS[i], x);
  }}
  return sum / (float)AI_FAN_NUM_TREES;
}}

// Decides whether the fan should run and FOR HOW LONG.
// Asks the recovery model for each candidate duration (0, min..max in AI_DUR_STEP_S
// steps) and keeps the one with the lowest predicted recovery + AI_FAN_COST_PER_S * duration.
// The fan runs if that best duration is > 0, the air is warm (>= AI_AIR_GATE_C) and
// either the saving is >= min_gain_s or the policy classifier agrees (prob >= 0.5).
// out_pred_on_s is the predicted recovery at the chosen duration (at max_dur_s if off).
static inline uint8_t ai_recommend_fan(
    float t_air,
    float t_food,
    float room_t,
    float room_h,
    float door_open_s,
    uint8_t comp_on,
    float min_gain_s,
    uint16_t min_dur_s,
    uint16_t max_dur_s,
    float *out_pred_off_s,
    float *out_pred_on_s,
    float *out_prob,
    uint16_t *out_duration_s
) {{
  float pred_off  = ai_predict_recovery_s(t_air, t_food, room_t, room_h, door_open_s, comp_on, 0.0f);
  float prob      = ai_predict_fan_prob(t_air, t_food, room_t, room_h, door_open_s, comp_on);

  uint16_t best_dur  = 0;
  float    best_pred = pred_off;
  float    best_cost = pred_off;
  float    pred_max  = pred_off;
  for (uint16_t d = min_dur_s; d <= max_dur_s; d += AI_DUR_STEP_S) {{
    float p    = ai_predict_recovery_s(t_air, t_food, room_t, room_h, door_open_s, comp_on, (float)d);
    float cost = p + AI_FAN_COST_PER_S * (float)d;
    if (cost < best_cost - 0.001f) {{
      best_cost = cost;
      best_pred = p;
      best_dur  = d;
    }}
    pred_max = p;
  }}
  float gain_s = pred_off - best_pred;

  uint8_t should_on = (t_air >= AI_AIR_GATE_C && best_dur > 0 &&
                       (gain_s >= min_gain_s || prob >= 0.50f)) ? 1 : 0;

  if (out_pred_off_s) *out_pred_off_s = pred_off;
  if (out_pred_on_s)  *out_pred_on_s  = should_on ? best_pred : pred_max;
  if (out_prob)       *out_prob       = prob;
  if (out_duration_s) *out_duration_s = should_on ? best_dur : 0;
  return should_on;
}}
"""


def recommend_fan_py(
    rec_model: RandomForestRegressor,
    fan_model: RandomForestClassifier,
    cond: dict[str, Any],
    min_gain_s: float = 6.0,
    min_dur_s: int = FAN_DUR_MIN_S,
    max_dur_s: int = FAN_DUR_MAX_S,
) -> tuple[int, float, float, float]:
    """Python mirror of ai_recommend_fan(). Returns (duration_s, pred_off, pred_chosen, prob)."""
    base = [cond["t_air"], cond["t_food"], cond["room_t"], cond["room_h"], cond["door_open_s"], cond["comp"]]
    durs = [0] + list(range(min_dur_s, max_dur_s + 1, FAN_DUR_STEP_S))
    X = np.array([base + [d] for d in durs], dtype=np.float32)
    preds = [max(0.0, float(v)) for v in rec_model.predict(X)]
    prob = float(fan_model.predict_proba(np.array([base], dtype=np.float32))[0][1]) if len(fan_model.classes_) > 1 else float(fan_model.classes_[0])
    pred_off = preds[0]
    best_d, best_pred, best_cost = 0, pred_off, pred_off
    for d, pr in zip(durs[1:], preds[1:]):
        cost = pr + FAN_COST_PER_S * d
        if cost < best_cost - 0.001:
            best_d, best_pred, best_cost = d, pr, cost
    gain = pred_off - best_pred
    on = cond["t_air"] >= AIR_GATE_C and best_d > 0 and (gain >= min_gain_s or prob >= PROB_GATE)
    return (best_d if on else 0), pred_off, (best_pred if on else preds[-1]), prob


def evaluate_duration_policy(
    rec_model: RandomForestRegressor,
    fan_model: RandomForestClassifier,
    n_cases: int = 400,
    seed: int = 2026,
    min_gain_s: float = 6.0,
) -> dict[str, Any]:
    """
    Compare the AI's chosen fan duration with the noise-free simulator oracle on
    fresh situations it never saw, and measure the recovery time actually saved.
    """
    rng = random.Random(seed)
    from prepare_dataset import simulate_episode_physics

    abs_err: list[float] = []
    agree_on = 0
    saved_ai: list[float] = []
    saved_oracle: list[float] = []
    saved_fixed30: list[float] = []
    fan_s_ai = 0
    fan_s_oracle = 0
    for _ in range(n_cases):
        c = sample_conditions(rng)
        o_dur, o_off, o_best = optimal_fan_duration(**c)
        if not (o_dur > 0 and (o_off - o_best) >= min_gain_s and c["t_air"] >= AIR_GATE_C):
            o_dur = 0
        a_dur, _, _, _ = recommend_fan_py(rec_model, fan_model, c, min_gain_s=min_gain_s)
        abs_err.append(abs(a_dur - o_dur))
        agree_on += int((a_dur > 0) == (o_dur > 0))
        true_off = simulate_episode_physics(**c, fan=0, rng=None, fan_dur_s=0)
        true_ai = simulate_episode_physics(**c, fan=int(a_dur > 0), rng=None, fan_dur_s=a_dur)
        true_or = simulate_episode_physics(**c, fan=int(o_dur > 0), rng=None, fan_dur_s=o_dur)
        true_30 = simulate_episode_physics(**c, fan=1, rng=None, fan_dur_s=30)
        saved_ai.append(true_off - true_ai)
        saved_oracle.append(true_off - true_or)
        saved_fixed30.append(true_off - true_30)
        fan_s_ai += a_dur
        fan_s_oracle += o_dur
    return {
        "cases": n_cases,
        "duration_mae_s": float(np.mean(abs_err)),
        "on_off_agreement": agree_on / n_cases,
        "mean_recovery_saved_s": {
            "ai": float(np.mean(saved_ai)),
            "oracle": float(np.mean(saved_oracle)),
            "fixed_30s_rule": float(np.mean(saved_fixed30)),
        },
        "mean_fan_run_s": {
            "ai": fan_s_ai / n_cases,
            "oracle": fan_s_oracle / n_cases,
            "fixed_30s_rule": 30.0,
        },
    }


def _normalize_dataset(df: pd.DataFrame) -> pd.DataFrame:
    """Older episodes.csv files have only fan=0/1: assume the legacy 30 s run."""
    df = df.copy()
    if "fan_dur_s" not in df.columns:
        df["fan_dur_s"] = np.nan
    legacy = df["fan"].fillna(0).astype(int) * LEGACY_FAN_DUR_S
    df["fan_dur_s"] = pd.to_numeric(df["fan_dur_s"], errors="coerce").fillna(legacy)
    df.loc[df["fan"] == 0, "fan_dur_s"] = 0
    if "source" not in df.columns:
        df["source"] = "bootstrap"
    return df


def train_and_export(
    dataset_path: Path,
    header_out: Path,
    metrics_out: Path | None = None,
    n_trees: int = 12,
    rec_depth: int = 8,
    fan_depth: int = 5,
    seed: int = 42,
    auto_bootstrap: bool = True,
) -> dict[str, Any]:
    if not dataset_path.is_file():
        if not auto_bootstrap:
            raise FileNotFoundError(f"Dataset not found: {dataset_path}")
        df = generate_bootstrap_episodes(1800, seed=seed)
        dataset_path.parent.mkdir(parents=True, exist_ok=True)
        df.to_csv(dataset_path, index=False)
        print(f"[INFO] Generated bootstrap dataset ({len(df)} rows) at {dataset_path}")
    else:
        df = pd.read_csv(dataset_path)

    if len(df) < 12:
        raise ValueError(f"Need at least 12 episodes to train, got {len(df)}")
    df = _normalize_dataset(df)
    weights = np.where(df["source"].astype(str) == "bootstrap", 1.0, REAL_SAMPLE_WEIGHT)

    X_rec = df[REC_FEATURES].to_numpy(dtype=np.float32)
    y_rec = df["recovery_s"].to_numpy(dtype=np.float32)

    X_fan = df[FAN_FEATURES].to_numpy(dtype=np.float32)
    y_fan = df["should_fan_on"].to_numpy(dtype=int)

    # Train/test evaluation split
    Xr_tr, Xr_te, yr_tr, yr_te, wr_tr, _ = train_test_split(
        X_rec, y_rec, weights, test_size=0.2, random_state=seed
    )
    stratify = y_fan if len(np.unique(y_fan)) > 1 else None
    Xf_tr, Xf_te, yf_tr, yf_te = train_test_split(
        X_fan, y_fan, test_size=0.2, random_state=seed, stratify=stratify
    )

    rec_eval = RandomForestRegressor(
        n_estimators=n_trees, max_depth=rec_depth, min_samples_leaf=4, random_state=seed
    )
    rec_eval.fit(Xr_tr, yr_tr, sample_weight=wr_tr)
    yr_pred = rec_eval.predict(Xr_te)

    fan_eval = RandomForestClassifier(
        n_estimators=n_trees, max_depth=fan_depth, min_samples_leaf=4, random_state=seed
    )
    fan_eval.fit(Xf_tr, yf_tr)
    yf_pred = fan_eval.predict(Xf_te)

    metrics: dict[str, Any] = {
        "dataset_rows": int(len(df)),
        "n_trees": n_trees,
        "recovery": {
            "mae_s": float(mean_absolute_error(yr_te, yr_pred)),
            "rmse_s": float(root_mean_squared_error(yr_te, yr_pred)),
            "r2": float(r2_score(yr_te, yr_pred)),
        },
        "fan_policy": {
            "accuracy": float(accuracy_score(yf_te, yf_pred)),
            "precision": float(precision_score(yf_te, yf_pred, zero_division=0)),
            "recall": float(recall_score(yf_te, yf_pred, zero_division=0)),
            "f1": float(f1_score(yf_te, yf_pred, zero_division=0)),
        },
    }

    # Refit final models on full dataset for deployment
    rec_final = RandomForestRegressor(
        n_estimators=n_trees, max_depth=rec_depth, min_samples_leaf=4, random_state=seed
    )
    rec_final.fit(X_rec, y_rec, sample_weight=weights)

    fan_final = RandomForestClassifier(
        n_estimators=n_trees, max_depth=fan_depth, min_samples_leaf=4, random_state=seed
    )
    fan_final.fit(X_fan, y_fan)

    # How good are the chosen fan durations? (fresh simulated situations)
    metrics["fan_duration"] = evaluate_duration_policy(rec_final, fan_final)
    metrics["real_episodes"] = int((df["source"].astype(str) != "bootstrap").sum())

    header_code = render_c_header(rec_final, fan_final, metrics)
    header_out.parent.mkdir(parents=True, exist_ok=True)
    header_out.write_text(header_code, encoding="utf-8")

    if metrics_out is not None:
        metrics_out.parent.mkdir(parents=True, exist_ok=True)
        metrics_out.write_text(json.dumps(metrics, indent=2), encoding="utf-8")

    return metrics


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Train Recovery & Fan Policy models and export firmware/gateway/ai_models.h"
    )
    parser.add_argument("--data", type=Path, default=DEFAULT_DATASET_PATH, help="Episodes CSV path")
    parser.add_argument("--out-header", type=Path, default=DEFAULT_HEADER_OUT, help="C99 header output path")
    parser.add_argument("--out-metrics", type=Path, default=DEFAULT_METRICS_OUT, help="Metrics JSON path")
    parser.add_argument("--trees", type=int, default=12, help="Number of trees per forest")
    parser.add_argument("--rec-depth", type=int, default=8, help="Max depth for recovery regressor")
    parser.add_argument("--fan-depth", type=int, default=5, help="Max depth for fan policy classifier")
    parser.add_argument("--seed", type=int, default=42, help="Random seed")
    args = parser.parse_args()

    metrics = train_and_export(
        dataset_path=args.data,
        header_out=args.out_header,
        metrics_out=args.out_metrics,
        n_trees=args.trees,
        rec_depth=args.rec_depth,
        fan_depth=args.fan_depth,
        seed=args.seed,
    )

    print("=== Phase 2 AI Training Complete ===")
    print(f"Dataset rows : {metrics['dataset_rows']}")
    print(
        f"Recovery RF  : MAE={metrics['recovery']['mae_s']:.2f} s | "
        f"RMSE={metrics['recovery']['rmse_s']:.2f} s | "
        f"R2={metrics['recovery']['r2']:.3f}"
    )
    print(
        f"Fan Policy RF: Acc={metrics['fan_policy']['accuracy']:.3f} | "
        f"Prec={metrics['fan_policy']['precision']:.3f} | "
        f"Rec={metrics['fan_policy']['recall']:.3f} | "
        f"F1={metrics['fan_policy']['f1']:.3f}"
    )
    fd = metrics["fan_duration"]
    print(
        f"Fan Duration : MAE vs oracle={fd['duration_mae_s']:.1f} s | "
        f"on/off agree={fd['on_off_agreement']:.3f} | "
        f"saved AI={fd['mean_recovery_saved_s']['ai']:.1f} s "
        f"(oracle {fd['mean_recovery_saved_s']['oracle']:.1f}, fixed-30s {fd['mean_recovery_saved_s']['fixed_30s_rule']:.1f}) | "
        f"fan run AI={fd['mean_fan_run_s']['ai']:.1f} s"
    )
    print(f"Exported C99 : {args.out_header}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
