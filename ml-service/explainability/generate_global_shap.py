"""Generate global TreeSHAP importance JSON for an existing trained model version.

Does NOT retrain or modify pipeline.joblib, calibrator.joblib, metadata.json,
or evaluation_metrics.json.

Usage (from ml-service/):
    python -m explainability.generate_global_shap --version v1.0.0 --sample-size 5000
"""

from __future__ import annotations

import argparse
from pathlib import Path

import joblib
import json

from explainability.shap_explainer import CreditRiskShapExplainer, save_global_shap_summary
from preprocessing.dataset import chronological_split, load_lendingclub_resolved, resolve_accepted_csv_path


def generate_global_shap(
    version: str = "v1.0.0",
    sample_size: int = 5000,
    random_seed: int = 42,
    dataset_path: str | None = None,
) -> dict[str, object]:
    ml_root = Path(__file__).resolve().parent.parent
    model_dir = ml_root / "models" / version

    pipeline = joblib.load(model_dir / "pipeline.joblib")
    with open(model_dir / "metadata.json", "r", encoding="utf-8") as f:
        metadata = json.load(f)

    csv_path = resolve_accepted_csv_path(base_dir=ml_root, explicit_path=dataset_path)
    X, y, issue_dates, _ = load_lendingclub_resolved(csv_path)
    split = chronological_split(X, y, issue_dates, train_ratio=0.70, val_ratio=0.15)

    X_test = split["X_test"]
    n_sample = min(sample_size, len(X_test))
    sampled = X_test.sample(n=n_sample, random_state=random_seed).reset_index(drop=True)

    explainer = CreditRiskShapExplainer(
        pipeline=pipeline,
        model_name=str(metadata["model_name"]),
        model_version=str(metadata["model_version"]),
    )

    description = (
        f"Random sample (seed={random_seed}) of {n_sample:,} held-out LendingClub test loans "
        f"({split['metadata']['test']['start_date']}..{split['metadata']['test']['end_date']})."
    )
    summary = explainer.compute_global_shap(sampled, sample_description=description)

    out_path = save_global_shap_summary(summary, model_dir / "global_shap.json")
    print(f"[SHAP] Saved global TreeSHAP summary ({n_sample:,} test loans) to: {out_path}")
    for row in summary["features"]:
        print(
            f"  - {row['featureName']:22s} mean|SHAP|={row['meanAbsShap']:.4f} "
            f"({row['importancePct']:.2f}%)"
        )
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Compute global TreeSHAP summary for an existing model version.")
    parser.add_argument("--version", type=str, default="v1.0.0")
    parser.add_argument("--sample-size", type=int, default=5000)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--dataset-path", type=str, default=None)
    args = parser.parse_args()
    generate_global_shap(
        version=args.version,
        sample_size=args.sample_size,
        random_seed=args.seed,
        dataset_path=args.dataset_path,
    )


if __name__ == "__main__":
    main()
