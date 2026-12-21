"""Real LendingClub dataset loading, target mapping, and chronological splitting."""

from __future__ import annotations

from pathlib import Path
import pandas as pd
from preprocessing.features import (
    REQUIRED_RAW_COLUMNS,
    map_lendingclub_features,
    parse_lendingclub_date,
)

# Strictly completed, unambiguous loan outcomes only
TARGET_MAP: dict[str, int] = {
    "Fully Paid": 0,
    "Charged Off": 1,
}

DEFAULT_ACCEPTED_RELATIVE_PATHS = [
    Path("data/accepted_2007_to_2018q4.csv/accepted_2007_to_2018Q4.csv"),
    Path("data/raw/accepted_2007_to_2018Q4.csv"),
    Path("data/accepted_2007_to_2018Q4.csv"),
]


def resolve_accepted_csv_path(base_dir: Path | None = None, explicit_path: str | Path | None = None) -> Path:
    """Locate the downloaded LendingClub accepted CSV without fabricating data."""
    if explicit_path:
        path = Path(explicit_path)
        if not path.is_file():
            raise FileNotFoundError(f"Configured LendingClub dataset not found at: {path}")
        return path

    root = base_dir or Path(__file__).resolve().parent.parent
    for candidate in DEFAULT_ACCEPTED_RELATIVE_PATHS:
        full_path = root / candidate
        if full_path.is_file():
            return full_path

    raise FileNotFoundError(
        "LendingClub accepted CSV not found. Expected one of: "
        + ", ".join(str(root / c) for c in DEFAULT_ACCEPTED_RELATIVE_PATHS)
    )


def map_target(loan_status: pd.Series) -> pd.Series:
    """Map resolved LendingClub loan_status values to binary target (1=default, 0=paid).

    Returns NaN for ongoing, late, default-pending, or ambiguous statuses so callers
    exclude them explicitly.
    """
    normalized = loan_status.astype(str).str.strip()
    return normalized.map(TARGET_MAP)


def load_lendingclub_resolved(
    csv_path: Path,
    max_rows: int | None = None,
    chunksize: int = 200_000,
) -> tuple[pd.DataFrame, pd.Series, pd.Series, dict[str, object]]:
    """Stream the large LendingClub CSV and return clean resolved records only.

    Returns:
        (features_df, target_series, issue_date_series, summary_stats)
    """
    total_raw_rows = 0
    status_counts: dict[str, int] = {}
    chunks_features: list[pd.DataFrame] = []
    chunks_target: list[pd.Series] = []
    chunks_dates: list[pd.Series] = []
    collected_rows = 0

    reader = pd.read_csv(
        csv_path,
        usecols=REQUIRED_RAW_COLUMNS,
        chunksize=chunksize,
        low_memory=False,
    )

    for chunk in reader:
        total_raw_rows += len(chunk)

        raw_status = chunk["loan_status"].fillna("<MISSING>").astype(str).str.strip()
        for k, v in raw_status.value_counts().items():
            status_counts[k] = status_counts.get(k, 0) + int(v)

        target = map_target(chunk["loan_status"])
        valid_mask = target.notna()
        if not valid_mask.any():
            continue

        resolved = chunk.loc[valid_mask].copy()
        issue_dates = parse_lendingclub_date(resolved["issue_d"])
        date_mask = issue_dates.notna()
        if not date_mask.any():
            continue

        resolved = resolved.loc[date_mask]
        issue_dates = issue_dates.loc[date_mask]
        y = target.loc[valid_mask].loc[date_mask].astype(int)

        X = map_lendingclub_features(resolved)

        chunks_features.append(X)
        chunks_target.append(y)
        chunks_dates.append(issue_dates)
        collected_rows += len(X)

        if max_rows is not None and collected_rows >= max_rows:
            break

    if not chunks_features:
        raise ValueError("No resolved Fully Paid / Charged Off records found in dataset.")

    features_df = pd.concat(chunks_features, ignore_index=True)
    target_series = pd.concat(chunks_target, ignore_index=True)
    issue_date_series = pd.concat(chunks_dates, ignore_index=True)

    # Drop exact duplicate feature+date+target rows after combining
    combined_for_dedup = features_df.copy()
    combined_for_dedup["__issue_d"] = issue_date_series
    combined_for_dedup["__target"] = target_series
    before_dedup = len(combined_for_dedup)
    dedup_mask = ~combined_for_dedup.duplicated(keep="first")
    duplicates_removed = int(before_dedup - dedup_mask.sum())

    features_df = features_df.loc[dedup_mask].reset_index(drop=True)
    target_series = target_series.loc[dedup_mask].reset_index(drop=True)
    issue_date_series = issue_date_series.loc[dedup_mask].reset_index(drop=True)

    # Drop rows with missing loan_amount or target-corrupt NaN essentials is handled by imputer;
    # keep track of raw stats accurately.
    summary = {
        "source_file": str(csv_path.name),
        "total_raw_rows_scanned": total_raw_rows,
        "status_counts_raw": dict(sorted(status_counts.items(), key=lambda item: -item[1])),
        "resolved_rows_before_dedup": before_dedup,
        "duplicates_removed": duplicates_removed,
        "resolved_rows_final": int(len(features_df)),
        "fully_paid_count": int((target_series == 0).sum()),
        "charged_off_count": int((target_series == 1).sum()),
        "default_rate": round(float(target_series.mean()), 6),
        "min_issue_date": issue_date_series.min().strftime("%Y-%m"),
        "max_issue_date": issue_date_series.max().strftime("%Y-%m"),
    }

    return features_df, target_series, issue_date_series, summary


def chronological_split(
    features: pd.DataFrame,
    target: pd.Series,
    issue_dates: pd.Series,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
) -> dict[str, object]:
    """Perform a strict chronological train / validation / test split.

    Guarantees:
    - All training rows have origination date <= validation rows <= test rows
      (splitting cleanly on origination month boundaries where possible so no
      single month leaks across splits, while falling back safely if a tiny test
      fixture contains a single month).
    """
    if not (0.0 < train_ratio < 1.0 and 0.0 < val_ratio < 1.0 and train_ratio + val_ratio < 1.0):
        raise ValueError("train_ratio and val_ratio must be positive and sum to less than 1.0.")

    order = issue_dates.sort_values(kind="mergesort").index
    X_sorted = features.loc[order].reset_index(drop=True)
    y_sorted = target.loc[order].reset_index(drop=True)
    d_sorted = issue_dates.loc[order].reset_index(drop=True)

    n = len(X_sorted)
    train_end_idx = int(n * train_ratio)
    val_end_idx = int(n * (train_ratio + val_ratio))

    unique_dates = d_sorted.nunique()
    if unique_dates >= 3:
        train_cutoff_date = d_sorted.iloc[train_end_idx]
        val_cutoff_date = d_sorted.iloc[val_end_idx]

        train_mask = d_sorted < train_cutoff_date
        val_mask = (d_sorted >= train_cutoff_date) & (d_sorted < val_cutoff_date)
        test_mask = d_sorted >= val_cutoff_date

        # Fallback to index boundaries if month concentration produced an empty split
        if not (train_mask.any() and val_mask.any() and test_mask.any()):
            train_mask = pd.Series(range(n)) < train_end_idx
            val_mask = (pd.Series(range(n)) >= train_end_idx) & (pd.Series(range(n)) < val_end_idx)
            test_mask = pd.Series(range(n)) >= val_end_idx
    else:
        idx = pd.Series(range(n))
        train_mask = idx < train_end_idx
        val_mask = (idx >= train_end_idx) & (idx < val_end_idx)
        test_mask = idx >= val_end_idx

    def _split_info(mask: pd.Series) -> dict[str, object]:
        y_sub = y_sorted.loc[mask]
        d_sub = d_sorted.loc[mask]
        return {
            "count": int(mask.sum()),
            "fully_paid": int((y_sub == 0).sum()),
            "charged_off": int((y_sub == 1).sum()),
            "default_rate": round(float(y_sub.mean()), 6) if len(y_sub) > 0 else 0.0,
            "start_date": d_sub.min().strftime("%Y-%m"),
            "end_date": d_sub.max().strftime("%Y-%m"),
        }

    return {
        "X_train": X_sorted.loc[train_mask].reset_index(drop=True),
        "y_train": y_sorted.loc[train_mask].reset_index(drop=True),
        "d_train": d_sorted.loc[train_mask].reset_index(drop=True),
        "X_val": X_sorted.loc[val_mask].reset_index(drop=True),
        "y_val": y_sorted.loc[val_mask].reset_index(drop=True),
        "d_val": d_sorted.loc[val_mask].reset_index(drop=True),
        "X_test": X_sorted.loc[test_mask].reset_index(drop=True),
        "y_test": y_sorted.loc[test_mask].reset_index(drop=True),
        "d_test": d_sorted.loc[test_mask].reset_index(drop=True),
        "metadata": {
            "strategy": "chronological_by_issue_d",
            "train": _split_info(train_mask),
            "validation": _split_info(val_mask),
            "test": _split_info(test_mask),
        },
    }
