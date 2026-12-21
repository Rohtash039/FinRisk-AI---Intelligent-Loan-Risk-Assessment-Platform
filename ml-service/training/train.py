"""Reproducible training, comparison, calibration, and evaluation pipeline.

Trains and compares:
  1. Logistic Regression (baseline linear model, class_weight="balanced")
  2. Random Forest Classifier (bagged trees, class_weight="balanced_subsample")
  3. XGBoost Classifier (gradient-boosted trees, scale_pos_weight=neg/pos)

Usage (from ml-service/):
    python -m training.train --version v1.0.0
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

import joblib
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.calibration import calibration_curve
from sklearn.isotonic import IsotonicRegression
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    precision_recall_curve,
    precision_score,
    recall_score,
    roc_auc_score,
    roc_curve,
)
from sklearn.pipeline import Pipeline
from xgboost import XGBClassifier

from preprocessing.dataset import (
    chronological_split,
    load_lendingclub_resolved,
    resolve_accepted_csv_path,
)
from preprocessing.features import (
    ALL_FEATURES,
    FEATURE_SCHEMA_VERSION,
    build_preprocessor,
    get_feature_schema_dict,
)

RANDOM_SEED = 42


def compute_metrics(y_true: np.ndarray, y_prob: np.ndarray, threshold: float = 0.5) -> dict[str, object]:
    """Compute full classification + probability quality metrics."""
    y_pred = (y_prob >= threshold).astype(int)
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    tn, fp, fn, tp = (int(v) for v in cm.ravel())

    return {
        "threshold": round(float(threshold), 4),
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4),
        "brier_score": round(float(brier_score_loss(y_true, y_prob)), 4),
        "confusion_matrix": {
            "tn": tn,
            "fp": fp,
            "fn": fn,
            "tp": tp,
            "matrix": [[tn, fp], [fn, tp]],
        },
    }


def select_best_f1_threshold(y_true: np.ndarray, y_prob: np.ndarray) -> float:
    """Choose classification threshold on VALIDATION data maximizing F1-score."""
    precision, recall, thresholds = precision_recall_curve(y_true, y_prob)
    if len(thresholds) == 0:
        return 0.5
    f1_values = (2 * precision[:-1] * recall[:-1]) / np.clip(precision[:-1] + recall[:-1], 1e-12, None)
    best_idx = int(np.argmax(f1_values))
    return float(np.clip(thresholds[best_idx], 0.05, 0.95))


def _fit_and_eval_candidates(
    X_train: pd.DataFrame,
    y_train: pd.Series,
    X_val: pd.DataFrame,
    y_val: pd.Series,
    random_seed: int = RANDOM_SEED,
) -> tuple[dict[str, Pipeline], dict[str, dict[str, object]], dict[str, np.ndarray]]:
    pos_count = int((y_train == 1).sum())
    neg_count = int((y_train == 0).sum())
    scale_pos_weight = float(neg_count / max(pos_count, 1))

    candidate_specs: dict[str, dict[str, object]] = {
        "logistic_regression": {
            "pipeline": Pipeline(
                steps=[
                    ("preprocessor", build_preprocessor(scale_numeric=True)),
                    (
                        "model",
                        LogisticRegression(
                            C=0.5,
                            max_iter=500,
                            class_weight="balanced",
                            random_state=random_seed,
                        ),
                    ),
                ]
            ),
            "hyperparameters": {
                "C": 0.5,
                "max_iter": 500,
                "class_weight": "balanced",
                "random_state": random_seed,
            },
        },
        "random_forest": {
            "pipeline": Pipeline(
                steps=[
                    ("preprocessor", build_preprocessor(scale_numeric=False)),
                    (
                        "model",
                        RandomForestClassifier(
                            n_estimators=160,
                            max_depth=12,
                            min_samples_leaf=50,
                            max_features="sqrt",
                            class_weight="balanced_subsample",
                            n_jobs=-1,
                            random_state=random_seed,
                        ),
                    ),
                ]
            ),
            "hyperparameters": {
                "n_estimators": 160,
                "max_depth": 12,
                "min_samples_leaf": 50,
                "max_features": "sqrt",
                "class_weight": "balanced_subsample",
                "random_state": random_seed,
            },
        },
        "xgboost": {
            "pipeline": Pipeline(
                steps=[
                    ("preprocessor", build_preprocessor(scale_numeric=False)),
                    (
                        "model",
                        XGBClassifier(
                            n_estimators=320,
                            max_depth=5,
                            learning_rate=0.05,
                            subsample=0.8,
                            colsample_bytree=0.8,
                            min_child_weight=10,
                            reg_lambda=2.0,
                            scale_pos_weight=round(scale_pos_weight, 4),
                            eval_metric="logloss",
                            tree_method="hist",
                            n_jobs=-1,
                            random_state=random_seed,
                        ),
                    ),
                ]
            ),
            "hyperparameters": {
                "n_estimators": 320,
                "max_depth": 5,
                "learning_rate": 0.05,
                "subsample": 0.8,
                "colsample_bytree": 0.8,
                "min_child_weight": 10,
                "reg_lambda": 2.0,
                "scale_pos_weight": round(scale_pos_weight, 4),
                "tree_method": "hist",
                "random_state": random_seed,
            },
        },
    }

    # For Random Forest on massive >300k train sets, cap training sample deterministically
    # with stratified subsample? Wait — keeping ALL rows with max_depth=12 & min_samples_leaf=50
    # runs fast in sklearn with n_jobs=-1 on modern CPUs! Let's train on full train split.
    fitted_pipelines: dict[str, Pipeline] = {}
    validation_results: dict[str, dict[str, object]] = {}
    val_probs: dict[str, np.ndarray] = {}

    y_val_arr = y_val.to_numpy()

    for name, spec in candidate_specs.items():
        print(f"[TRAIN] Fitting candidate model: {name} on {len(X_train):,} training rows...")
        pipe: Pipeline = spec["pipeline"]  # type: ignore[assignment]
        pipe.fit(X_train, y_train)

        probs = pipe.predict_proba(X_val)[:, 1]
        opt_threshold = select_best_f1_threshold(y_val_arr, probs)
        metrics_default = compute_metrics(y_val_arr, probs, threshold=0.5)
        metrics_opt = compute_metrics(y_val_arr, probs, threshold=opt_threshold)

        fitted_pipelines[name] = pipe
        val_probs[name] = probs
        validation_results[name] = {
            "hyperparameters": spec["hyperparameters"],
            "default_threshold_metrics": metrics_default,
            "tuned_threshold_metrics": metrics_opt,
            "selected_threshold": round(opt_threshold, 4),
        }

        print(
            f"[VAL]   {name}: ROC-AUC={metrics_opt['roc_auc']:.4f} "
            f"| PR-AUC={metrics_opt['pr_auc']:.4f} "
            f"| F1={metrics_opt['f1_score']:.4f} (thr={opt_threshold:.3f}) "
            f"| Brier={metrics_opt['brier_score']:.4f}"
        )

    return fitted_pipelines, validation_results, val_probs


def _save_evaluation_charts(
    out_dir: Path,
    y_test: np.ndarray,
    test_probs_by_model: dict[str, np.ndarray],
    selected_name: str,
    selected_test_prob: np.ndarray,
    selected_threshold: float,
) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)

    # 1. ROC & PR comparison curves across all 3 models (test set — reporting only!)
    fig, (ax_roc, ax_pr) = plt.subplots(1, 2, figsize=(12.2, 5.0))
    colors = {
        "logistic_regression": "#64748B",
        "random_forest": "#16A34A",
        "xgboost": "#1A63F8",
    }

    for name, probs in test_probs_by_model.items():
        fpr, tpr, _ = roc_curve(y_test, probs)
        auc_val = roc_auc_score(y_test, probs)
        ax_roc.plot(fpr, tpr, label=f"{name} (AUC={auc_val:.4f})", color=colors.get(name, "#111827"), lw=2)

        prec, rec, _ = precision_recall_curve(y_test, probs)
        ap_val = average_precision_score(y_test, probs)
        ax_pr.plot(rec, prec, label=f"{name} (AP={ap_val:.4f})", color=colors.get(name, "#111827"), lw=2)

    ax_roc.plot([0, 1], [0, 1], linestyle="--", color="#CBD5E1", lw=1)
    ax_roc.set_title("ROC Curves (Held-Out Test Set)")
    ax_roc.set_xlabel("False Positive Rate")
    ax_roc.set_ylabel("True Positive Rate")
    ax_roc.legend(loc="lower right", fontsize=8.5)
    ax_roc.grid(alpha=0.3)

    baseline = float(np.mean(y_test))
    ax_pr.axhline(baseline, linestyle="--", color="#CBD5E1", lw=1, label=f"Baseline ({baseline:.3f})")
    ax_pr.set_title("Precision–Recall Curves (Held-Out Test Set)")
    ax_pr.set_xlabel("Recall")
    ax_pr.set_ylabel("Precision")
    ax_pr.legend(loc="upper right", fontsize=8.5)
    ax_pr.grid(alpha=0.3)

    plt.tight_layout()
    plt.savefig(out_dir / "model_comparison_roc_pr.png", dpi=140)
    plt.close(fig)

    # 2. Calibration curves
    fig, ax = plt.subplots(figsize=(6.8, 5.2))
    ax.plot([0, 1], [0, 1], linestyle="--", color="#94A3B8", label="Perfect calibration")
    for name, probs in test_probs_by_model.items():
        frac_pos, mean_pred = calibration_curve(y_test, probs, n_bins=10, strategy="quantile")
        brier = brier_score_loss(y_test, probs)
        ax.plot(mean_pred, frac_pos, marker="o", lw=1.8, color=colors.get(name, "#111827"), label=f"{name} (Brier={brier:.4f})")

    frac_pos_sel, mean_pred_sel = calibration_curve(y_test, selected_test_prob, n_bins=10, strategy="quantile")
    brier_sel = brier_score_loss(y_test, selected_test_prob)
    ax.plot(
        mean_pred_sel,
        frac_pos_sel,
        marker="s",
        linestyle=":",
        lw=2.0,
        color="#EA8A1A",
        label=f"{selected_name} final/calibrated (Brier={brier_sel:.4f})",
    )
    ax.set_title("Calibration Curves (Held-Out Test Set)")
    ax.set_xlabel("Mean Predicted Probability")
    ax.set_ylabel("Observed Default Frequency")
    ax.legend(loc="upper left", fontsize=8)
    ax.grid(alpha=0.3)
    plt.tight_layout()
    plt.savefig(out_dir / "calibration_curves.png", dpi=140)
    plt.close(fig)

    # 3. Confusion matrix for selected final model
    y_pred = (selected_test_prob >= selected_threshold).astype(int)
    cm = confusion_matrix(y_test, y_pred, labels=[0, 1])
    fig, ax = plt.subplots(figsize=(5.5, 4.6))
    im = ax.imshow(cm, cmap="Blues")
    ax.set_xticks([0, 1])
    ax.set_yticks([0, 1])
    ax.set_xticklabels(["Pred: Paid (0)", "Pred: Default (1)"])
    ax.set_yticklabels(["Actual: Paid (0)", "Actual: Default (1)"])
    for i in range(2):
        for j in range(2):
            val = cm[i, j]
            pct = val / cm.sum() * 100
            ax.text(
                j,
                i,
                f"{val:,}\n({pct:.1f}%)",
                ha="center",
                va="center",
                fontsize=10,
                color="white" if val > cm.max() / 2 else "#0F172A",
            )
    ax.set_title(f"Confusion Matrix — {selected_name} (thr={selected_threshold:.3f})")
    fig.colorbar(im, ax=ax, shrink=0.8)
    plt.tight_layout()
    plt.savefig(out_dir / "confusion_matrix.png", dpi=140)
    plt.close(fig)

    # 4. Threshold trade-off chart
    thresholds = np.linspace(0.05, 0.90, 86)
    precs, recs, f1s = [], [], []
    for t in thresholds:
        pred_t = (selected_test_prob >= t).astype(int)
        precs.append(precision_score(y_test, pred_t, zero_division=0))
        recs.append(recall_score(y_test, pred_t, zero_division=0))
        f1s.append(f1_score(y_test, pred_t, zero_division=0))

    fig, ax = plt.subplots(figsize=(7.2, 4.4))
    ax.plot(thresholds, precs, label="Precision", color="#1A63F8", lw=2)
    ax.plot(thresholds, recs, label="Recall", color="#16A34A", lw=2)
    ax.plot(thresholds, f1s, label="F1-Score", color="#7C3AED", lw=2)
    ax.axvline(selected_threshold, color="#DC2626", linestyle="--", lw=1.5, label=f"Selected thr={selected_threshold:.3f}")
    ax.set_title(f"Precision / Recall / F1 vs. Threshold ({selected_name})")
    ax.set_xlabel("Classification Threshold")
    ax.set_ylabel("Score")
    ax.legend(fontsize=8.5)
    ax.grid(alpha=0.3)
    plt.tight_layout()
    plt.savefig(out_dir / "threshold_tradeoff.png", dpi=140)
    plt.close(fig)


def train_and_evaluate(
    dataset_path: str | None = None,
    version: str = "v1.0.0",
    max_rows: int | None = None,
    overwrite: bool = False,
    random_seed: int = RANDOM_SEED,
    output_models_dir: Path | None = None,
    output_eval_dir: Path | None = None,
) -> dict[str, object]:
    ml_root = Path(__file__).resolve().parent.parent
    models_root = output_models_dir or (ml_root / "models")
    version_dir = models_root / version

    if version_dir.exists() and not overwrite:
        raise FileExistsError(
            f"Model version directory already exists: {version_dir}. "
            "Use a new --version tag or pass --overwrite intentionally."
        )

    csv_path = resolve_accepted_csv_path(base_dir=ml_root, explicit_path=dataset_path)
    print(f"[TRAIN] Loading resolved LendingClub dataset from: {csv_path}")
    X, y, issue_dates, load_summary = load_lendingclub_resolved(csv_path, max_rows=max_rows)

    print("[TRAIN] Performing strict chronological train / validation / test split (70/15/15)...")
    split = chronological_split(X, y, issue_dates, train_ratio=0.70, val_ratio=0.15)
    X_train, y_train = split["X_train"], split["y_train"]
    X_val, y_val = split["X_val"], split["y_val"]
    X_test, y_test = split["X_test"], split["y_test"]

    print(
        f"[SPLIT] Train: {split['metadata']['train']['count']:,} "
        f"({split['metadata']['train']['start_date']}..{split['metadata']['train']['end_date']}) | "
        f"Val: {split['metadata']['validation']['count']:,} "
        f"({split['metadata']['validation']['start_date']}..{split['metadata']['validation']['end_date']}) | "
        f"Test: {split['metadata']['test']['count']:,} "
        f"({split['metadata']['test']['start_date']}..{split['metadata']['test']['end_date']})"
    )

    fitted_pipelines, val_results, val_probs = _fit_and_eval_candidates(
        X_train, y_train, X_val, y_val, random_seed=random_seed
    )

    # Select best model STRICTLY using validation ROC-AUC (tie-break: PR-AUC)
    selected_name = max(
        val_results.keys(),
        key=lambda k: (
            val_results[k]["tuned_threshold_metrics"]["roc_auc"],  # type: ignore[index]
            val_results[k]["tuned_threshold_metrics"]["pr_auc"],  # type: ignore[index]
        ),
    )
    selected_pipeline = fitted_pipelines[selected_name]
    raw_val_prob = val_probs[selected_name]
    y_val_arr = y_val.to_numpy()

    # Optional validation-fitted Isotonic calibration — keep ONLY if it improves Brier score!
    raw_val_brier = float(brier_score_loss(y_val_arr, raw_val_prob))
    calibrator = IsotonicRegression(out_of_bounds="clip", y_min=0.0, y_max=1.0)
    calibrator.fit(raw_val_prob, y_val_arr)
    cal_val_prob = calibrator.predict(raw_val_prob)
    cal_val_brier = float(brier_score_loss(y_val_arr, cal_val_prob))

    use_calibrator = cal_val_brier < raw_val_brier
    final_val_prob = cal_val_prob if use_calibrator else raw_val_prob
    selected_threshold = select_best_f1_threshold(y_val_arr, final_val_prob)

    print(
        f"[SELECT] Selected model: {selected_name} | "
        f"Calibration applied: {use_calibrator} (raw Brier={raw_val_brier:.4f}, cal Brier={cal_val_brier:.4f}) | "
        f"Validation F1-optimal threshold={selected_threshold:.4f}"
    )

    # Unbiased final evaluation on HELD-OUT TEST SET (never used for selection or tuning!)
    y_test_arr = y_test.to_numpy()
    test_probs_by_model: dict[str, np.ndarray] = {}
    test_results: dict[str, dict[str, object]] = {}

    for name, pipe in fitted_pipelines.items():
        probs = pipe.predict_proba(X_test)[:, 1]
        test_probs_by_model[name] = probs
        test_results[name] = {
            "default_threshold_metrics": compute_metrics(y_test_arr, probs, threshold=0.5),
            "val_selected_threshold_metrics": compute_metrics(
                y_test_arr, probs, threshold=val_results[name]["selected_threshold"]  # type: ignore[arg-type]
            ),
        }

    raw_selected_test_prob = test_probs_by_model[selected_name]
    final_selected_test_prob = (
        calibrator.predict(raw_selected_test_prob) if use_calibrator else raw_selected_test_prob
    )
    final_test_metrics = compute_metrics(y_test_arr, final_selected_test_prob, threshold=selected_threshold)

    print(
        f"[TEST]  FINAL {selected_name} ({version}): "
        f"ROC-AUC={final_test_metrics['roc_auc']:.4f} | "
        f"PR-AUC={final_test_metrics['pr_auc']:.4f} | "
        f"F1={final_test_metrics['f1_score']:.4f} | "
        f"Prec={final_test_metrics['precision']:.4f} | "
        f"Rec={final_test_metrics['recall']:.4f} | "
        f"Brier={final_test_metrics['brier_score']:.4f}"
    )

    # Persist versioned artifacts
    version_dir.mkdir(parents=True, exist_ok=True)
    joblib.dump(selected_pipeline, version_dir / "pipeline.joblib")
    if use_calibrator:
        joblib.dump(calibrator, version_dir / "calibrator.joblib")

    feature_schema = get_feature_schema_dict()
    with open(version_dir / "feature_schema.json", "w", encoding="utf-8") as f:
        json.dump(feature_schema, f, indent=2)

    training_config = {
        "model_version": version,
        "random_seed": random_seed,
        "split_strategy": "chronological_by_issue_d",
        "train_ratio": 0.70,
        "val_ratio": 0.15,
        "test_ratio": 0.15,
        "max_rows_cap": max_rows,
        "selection_criterion": "validation_roc_auc_then_pr_auc",
        "threshold_criterion": "validation_max_f1",
        "calibration_method": "isotonic_regression_if_val_brier_improves",
        "features": ALL_FEATURES,
        "candidate_hyperparameters": {
            name: info["hyperparameters"] for name, info in val_results.items()
        },
    }
    with open(version_dir / "training_config.json", "w", encoding="utf-8") as f:
        json.dump(training_config, f, indent=2)

    evaluation_metrics = {
        "selected_model": selected_name,
        "calibration_applied": use_calibrator,
        "calibration_validation_brier": {
            "raw": round(raw_val_brier, 4),
            "isotonic": round(cal_val_brier, 4),
        },
        "selected_threshold": round(selected_threshold, 4),
        "validation": val_results,
        "test_candidates_uncalibrated": test_results,
        "final_test_metrics": final_test_metrics,
    }
    with open(version_dir / "evaluation_metrics.json", "w", encoding="utf-8") as f:
        json.dump(evaluation_metrics, f, indent=2)

    metadata = {
        "model_version": version,
        "model_name": selected_name,
        "feature_schema_version": FEATURE_SCHEMA_VERSION,
        "features": ALL_FEATURES,
        "classification_threshold": round(selected_threshold, 4),
        "calibration_applied": use_calibrator,
        "calibration_method": "isotonic" if use_calibrator else None,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "dataset_summary": load_summary,
        "splits": split["metadata"],
        "validation_roc_auc": val_results[selected_name]["tuned_threshold_metrics"]["roc_auc"],  # type: ignore[index]
        "test_metrics": final_test_metrics,
    }
    with open(version_dir / "metadata.json", "w", encoding="utf-8") as f:
        json.dump(metadata, f, indent=2)

    eval_dir = output_eval_dir or (ml_root / "artifacts" / "evaluation")
    _save_evaluation_charts(
        out_dir=eval_dir,
        y_test=y_test_arr,
        test_probs_by_model=test_probs_by_model,
        selected_name=selected_name,
        selected_test_prob=final_selected_test_prob,
        selected_threshold=selected_threshold,
    )

    print(f"[DONE] Saved versioned model artifacts to: {version_dir}")
    print(f"[DONE] Saved evaluation charts to: {eval_dir}")
    return metadata


def main() -> None:
    parser = argparse.ArgumentParser(description="Train and evaluate FinRisk AI credit risk models.")
    parser.add_argument("--dataset-path", type=str, default=None, help="Explicit path to accepted CSV.")
    parser.add_argument("--version", type=str, default="v1.0.0", help="Semantic artifact version tag.")
    parser.add_argument("--max-rows", type=int, default=None, help="Optional cap on resolved rows scanned.")
    parser.add_argument("--overwrite", action="store_true", help="Allow overwriting an existing version directory.")
    parser.add_argument("--seed", type=int, default=RANDOM_SEED, help="Random seed.")
    args = parser.parse_args()

    train_and_evaluate(
        dataset_path=args.dataset_path,
        version=args.version,
        max_rows=args.max_rows,
        overwrite=args.overwrite,
        random_seed=args.seed,
    )


if __name__ == "__main__":
    main()
