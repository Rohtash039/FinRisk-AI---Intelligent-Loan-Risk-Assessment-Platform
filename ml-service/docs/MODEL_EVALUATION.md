# FinRisk AI — Model Evaluation Report (`v1.0.0`)

## 1. Experiment Setup

- **Dataset:** LendingClub Accepted Loans (`accepted_2007_to_2018Q4.csv`)
- **Total Resolved Records:** `1,345,310` (`Fully Paid = 0`, `Charged Off = 1`, `0` duplicates)
- **Feature Set:** 9 strictly origination-time features (`schema_version = 1.0.0`) — see [`FEATURE_MAPPING.md`](./FEATURE_MAPPING.md)
- **Splitting Strategy:** Strict chronological split by origination month (`issue_d`) so older loans train the model and newer loans test generalization.
- **Imbalance Handling:** Training-only class weighting (`class_weight="balanced"` / `"balanced_subsample"` and XGBoost `scale_pos_weight = 4.3603`). Zero oversampling before splitting.
- **Preprocessing Fit:** Median imputation, standard scaling (LR only), and One-Hot Encoding fit **strictly on the training split**.
- **Random Seed:** `42`

| Split | Date Range | Total Rows | Fully Paid (0) | Charged Off (1) | Default Rate |
| :--- | :---: | ---: | ---: | ---: | ---: |
| **Train** | `2007-06` .. `2016-03` | `938,537` | `763,445` | `175,092` | `18.66%` |
| **Validation** | `2016-04` .. `2017-01` | `197,556` | `148,385` | `49,171` | `24.89%` |
| **Test (held-out)** | `2017-02` .. `2018-12` | `209,217` | `164,921` | `44,296` | `21.17%` |

---

## 2. Candidate Model Comparison (Validation Set — Used for Selection)

Models were selected strictly by **Validation ROC-AUC** (tie-broken by **PR-AUC**). Thresholds shown below are validation F1-optimal thresholds prior to calibration.

| Model | Threshold | Accuracy | Precision | Recall | F1-Score | ROC-AUC | PR-AUC | Brier Score |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Logistic Regression** | `0.4236` | `0.5371` | `0.3162` | `0.7398` | `0.4431` | `0.6525` | `0.3753` | `0.2239` |
| **Random Forest** | `0.4320` | `0.5603` | `0.3258` | `0.7166` | `0.4479` | `0.6604` | `0.3814` | `0.2198` |
| **XGBoost (Selected)** | `0.4295` | `0.5630` | `0.3281` | `0.7214` | `0.4511` | **`0.6662`** | **`0.3885`** | `0.2199` |

### Selected Model Hyperparameters (`xgboost`)
- `n_estimators = 320`, `max_depth = 5`, `learning_rate = 0.05`
- `subsample = 0.8`, `colsample_bytree = 0.8`, `min_child_weight = 10`, `reg_lambda = 2.0`
- `scale_pos_weight = 4.3603`, `tree_method = "hist"`, `random_state = 42`

---

## 3. Probability Calibration & Threshold Selection (Validation Set)

Because `scale_pos_weight` intentionally shifts raw logits upward to balance default recall during training, raw probabilities are over-estimated relative to true empirical default rates.

Fitting **Isotonic Regression** on the validation set reduced validation Brier score substantially:

- **Raw Validation Brier Score:** `0.2199`
- **Isotonic-Calibrated Validation Brier Score:** **`0.1746`** *(kept)*
- **Final Classification Threshold (max F1 on calibrated validation probs):** **`0.2252`**

---

## 4. Final Unbiased Evaluation (Held-Out Test Set: `2017-02` .. `2018-12`)

The test set was never used for model selection, tuning, calibration, or threshold selection.

### Final Selected Model — `xgboost v1.0.0` (Isotonic-Calibrated, `thr = 0.2252`)

| Metric | Value |
| :--- | ---: |
| **ROC-AUC** | **`0.6738`** |
| **PR-AUC** | **`0.3349`** *(vs. 0.2117 base rate)* |
| **Brier Score** | **`0.1580`** |
| **Accuracy** | `0.5670` |
| **Precision** | `0.2905` |
| **Recall** | **`0.7247`** |
| **F1-Score** | `0.4148` |

**Confusion Matrix (`n = 209,217`):**

| | Predicted: Fully Paid (0) | Predicted: Default (1) |
| :--- | ---: | ---: |
| **Actual: Fully Paid (0)** | **TN = `86,527`** | **FP = `78,394`** |
| **Actual: Charged Off (1)** | **FN = `12,195`** | **TP = `32,101`** |

### Uncalibrated Candidate Reference Metrics (Test Set, `thr = 0.50`)

| Model | Accuracy | Precision | Recall | F1-Score | ROC-AUC | PR-AUC | Brier |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Logistic Regression | `0.6576` | `0.3135` | `0.5186` | `0.3907` | `0.6562` | `0.3230` | `0.2211` |
| Random Forest | `0.6621` | `0.3191` | `0.5255` | `0.3971` | `0.6662` | `0.3308` | `0.2173` |
| XGBoost | `0.6540` | `0.3199` | `0.5632` | `0.4080` | `0.6739` | `0.3379` | `0.2176` |

---

## 5. False Positive vs. False Negative Trade-Offs

- **False Negatives (`FN = 12,195`):** Defaulted loans misclassified as low risk. Financially, a single missed default typically costs **far more** (principal loss minus recovery) than lost interest margin on a declined good loan.
- **False Positives (`FP = 78,394`):** Good loans flagged as elevated risk. At the F1-optimal threshold (`0.2252`), recall reaches **72.47%**, meaning the model acts effectively as a **screening / analyst escalation flag** rather than an automated hard rejection rule.
- **Why ROC-AUC is ~0.67 (Honest Assessment):** We intentionally excluded LendingClub's proprietary underwriting signals (`int_rate`, `grade`, `sub_grade`, `installment`) and post-origination payment columns (`total_pymnt`, `recoveries`, `last_pymnt_amnt`). In real credit scoring, achieving 0.67–0.70 out-of-time ROC-AUC using only 9 basic applicant-intake features reflects genuine, leakage-free performance. Adding bureau utilization (`revol_util`), inquiries (`inq_last_6mths`), and mortgage/home-ownership attributes in future schema iterations is the highest-leverage path to higher AUC.

---

## 6. Generated Evaluation Charts (`ml-service/artifacts/evaluation/`)

- `model_comparison_roc_pr.png`
- `calibration_curves.png`
- `confusion_matrix.png`
- `threshold_tradeoff.png`
