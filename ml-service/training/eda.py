"""Exploratory Data Analysis (EDA) for the LendingClub dataset.

Usage (from ml-service/):
    python -m training.eda
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from preprocessing.dataset import load_lendingclub_resolved, resolve_accepted_csv_path
from preprocessing.features import CATEGORICAL_FEATURES, NUMERIC_FEATURES


def _compute_iqr_outliers(series: pd.Series) -> dict[str, float | int]:
    clean = series.dropna()
    if clean.empty:
        return {"count": 0, "pct": 0.0, "lower_fence": 0.0, "upper_fence": 0.0}
    q1 = float(clean.quantile(0.25))
    q3 = float(clean.quantile(0.75))
    iqr = q3 - q1
    lower = q1 - 1.5 * iqr
    upper = q3 + 1.5 * iqr
    count = int(((clean < lower) | (clean > upper)).sum())
    return {
        "count": count,
        "pct": round(count / len(clean) * 100.0, 2),
        "lower_fence": round(lower, 3),
        "upper_fence": round(upper, 3),
    }


def run_eda(
    dataset_path: str | None = None,
    output_dir: Path | None = None,
    max_rows: int | None = None,
) -> dict[str, object]:
    ml_root = Path(__file__).resolve().parent.parent
    csv_path = resolve_accepted_csv_path(base_dir=ml_root, explicit_path=dataset_path)
    out_dir = output_dir or (ml_root / "artifacts" / "eda")
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"[EDA] Loading resolved records from: {csv_path}")
    X, y, issue_dates, load_summary = load_lendingclub_resolved(csv_path, max_rows=max_rows)

    missing_stats = {
        col: {
            "missing_count": int(X[col].isna().sum()),
            "missing_pct": round(float(X[col].isna().mean() * 100.0), 3),
        }
        for col in X.columns
    }

    numeric_stats: dict[str, dict[str, object]] = {}
    for col in NUMERIC_FEATURES:
        s = X[col].dropna()
        numeric_stats[col] = {
            "mean": round(float(s.mean()), 3),
            "std": round(float(s.std()), 3),
            "min": round(float(s.min()), 3),
            "p25": round(float(s.quantile(0.25)), 3),
            "median": round(float(s.median()), 3),
            "p75": round(float(s.quantile(0.75)), 3),
            "p99": round(float(s.quantile(0.99)), 3),
            "max": round(float(s.max()), 3),
            "iqr_outliers": _compute_iqr_outliers(s),
        }

    purpose_table = (
        pd.DataFrame({"loan_purpose": X["loan_purpose"], "target": y})
        .groupby("loan_purpose")
        .agg(count=("target", "count"), default_rate=("target", "mean"))
        .sort_values("count", ascending=False)
    )
    categorical_stats = {
        "loan_purpose": {
            idx: {
                "count": int(row["count"]),
                "pct": round(float(row["count"] / len(X) * 100.0), 2),
                "default_rate": round(float(row["default_rate"]), 4),
            }
            for idx, row in purpose_table.iterrows()
        }
    }

    corr_df = X[NUMERIC_FEATURES].copy()
    corr_df["target_default"] = y
    corr_matrix = corr_df.corr()
    target_correlations = {
        col: round(float(corr_matrix.loc[col, "target_default"]), 4)
        for col in NUMERIC_FEATURES
    }

    by_year = (
        pd.DataFrame({"year": issue_dates.dt.year, "target": y})
        .groupby("year")
        .agg(count=("target", "count"), default_rate=("target", "mean"))
    )
    yearly_distribution = {
        int(year): {
            "count": int(row["count"]),
            "default_rate": round(float(row["default_rate"]), 4),
        }
        for year, row in by_year.iterrows()
    }

    summary = {
        "dataset": load_summary,
        "feature_dimensions": {"rows": int(X.shape[0]), "columns": int(X.shape[1])},
        "dtypes": {col: str(dtype) for col, dtype in X.dtypes.items()},
        "numeric_features": NUMERIC_FEATURES,
        "categorical_features": CATEGORICAL_FEATURES,
        "missing_values": missing_stats,
        "numeric_summary": numeric_stats,
        "categorical_summary": categorical_stats,
        "target_correlations": target_correlations,
        "yearly_distribution": yearly_distribution,
    }

    with open(out_dir / "eda_summary.json", "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2)

    # 1. Target distribution plot
    fig, ax = plt.subplots(figsize=(6.5, 4.2))
    labels = ["Fully Paid (0)", "Charged Off (1)"]
    counts = [load_summary["fully_paid_count"], load_summary["charged_off_count"]]
    bars = ax.bar(labels, counts, color=["#16A34A", "#DC2626"], width=0.55)
    for bar, count in zip(bars, counts):
        pct = count / sum(counts) * 100
        ax.text(
            bar.get_x() + bar.get_width() / 2,
            bar.get_height(),
            f"{count:,}\n({pct:.1f}%)",
            ha="center",
            va="bottom",
            fontsize=9,
        )
    ax.set_title("Resolved Loan Outcome Distribution (Target Balance)")
    ax.set_ylabel("Number of Loans")
    ax.grid(axis="y", linestyle="--", alpha=0.35)
    plt.tight_layout()
    plt.savefig(out_dir / "target_distribution.png", dpi=140)
    plt.close(fig)

    # 2. Missing values plot
    miss_pct = pd.Series({k: v["missing_pct"] for k, v in missing_stats.items()}).sort_values()
    fig, ax = plt.subplots(figsize=(7.5, 4.5))
    ax.barh(miss_pct.index, miss_pct.values, color="#1A63F8")
    ax.set_xlabel("Missing Percentage (%)")
    ax.set_title("Missing Values by Canonical Feature")
    ax.grid(axis="x", linestyle="--", alpha=0.35)
    plt.tight_layout()
    plt.savefig(out_dir / "missing_values.png", dpi=140)
    plt.close(fig)

    # 3. Numeric feature distributions (clipped at 1st-99th percentile for readability)
    fig, axes = plt.subplots(2, 4, figsize=(14, 6.8))
    for ax, col in zip(axes.flat, NUMERIC_FEATURES):
        s = X[col].dropna()
        lo, hi = s.quantile(0.01), s.quantile(0.99)
        clipped = s.clip(lower=lo, upper=hi)
        ax.hist(clipped, bins=30, color="#1A63F8", alpha=0.82, edgecolor="white", linewidth=0.4)
        ax.set_title(col, fontsize=10)
        ax.grid(axis="y", linestyle="--", alpha=0.3)
    plt.suptitle("Numeric Feature Distributions (1st–99th Percentile Clipped)", fontsize=12)
    plt.tight_layout()
    plt.savefig(out_dir / "numeric_distributions.png", dpi=140)
    plt.close(fig)

    # 4. Correlation heatmap
    fig, ax = plt.subplots(figsize=(8.2, 6.8))
    im = ax.imshow(corr_matrix.values, cmap="RdBu_r", vmin=-1, vmax=1)
    ax.set_xticks(range(len(corr_matrix.columns)))
    ax.set_yticks(range(len(corr_matrix.columns)))
    ax.set_xticklabels(corr_matrix.columns, rotation=40, ha="right", fontsize=8.5)
    ax.set_yticklabels(corr_matrix.columns, fontsize=8.5)
    for i in range(len(corr_matrix.columns)):
        for j in range(len(corr_matrix.columns)):
            val = corr_matrix.values[i, j]
            ax.text(j, i, f"{val:.2f}", ha="center", va="center", fontsize=7.5, color="#0F172A")
    fig.colorbar(im, ax=ax, shrink=0.82)
    ax.set_title("Correlation Matrix (Numeric Features & Default Target)")
    plt.tight_layout()
    plt.savefig(out_dir / "correlation_heatmap.png", dpi=140)
    plt.close(fig)

    # 5. Default rate by mapped loan purpose
    fig, ax = plt.subplots(figsize=(7.5, 4.2))
    dr = purpose_table["default_rate"].sort_values(ascending=True) * 100
    ax.barh(dr.index, dr.values, color="#EA8A1A")
    ax.set_xlabel("Historical Default Rate (%)")
    ax.set_title("Default Rate by Mapped Loan Purpose")
    ax.grid(axis="x", linestyle="--", alpha=0.35)
    plt.tight_layout()
    plt.savefig(out_dir / "purpose_default_rate.png", dpi=140)
    plt.close(fig)

    print(f"[EDA] Saved summary and 5 charts to: {out_dir}")
    print(
        f"[EDA] Resolved rows: {load_summary['resolved_rows_final']:,} "
        f"| Default rate: {load_summary['default_rate']*100:.2f}% "
        f"| Dates: {load_summary['min_issue_date']} -> {load_summary['max_issue_date']}"
    )
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run EDA on LendingClub accepted loans CSV.")
    parser.add_argument("--dataset-path", type=str, default=None, help="Explicit path to accepted CSV.")
    parser.add_argument("--max-rows", type=int, default=None, help="Optional cap on resolved rows scanned.")
    args = parser.parse_args()
    run_eda(dataset_path=args.dataset_path, max_rows=args.max_rows)


if __name__ == "__main__":
    main()
