import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowDownRight, ArrowUpRight, Info } from 'lucide-react';
import { ShapContributionChart } from '../components/assessments/ShapContributionChart';
import {
  ErrorState,
  LoadingState,
  PageHeader,
  RiskBadge,
} from '../components/common';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { formatApiError } from '../services/apiClient';
import { getAssessmentByIdRequest } from '../services/assessmentService';
import { formatDateTime } from '../utils/applicationConstants';

export function AssessmentDetailPage() {
  const { id } = useParams();

  const [assessment, setAssessment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useDocumentTitle(
    assessment ? `${assessment.applicationId} · Run #${assessment.assessmentNumber}` : 'Assessment Detail'
  );

  const loadAssessment = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await getAssessmentByIdRequest(id);
      setAssessment(data);
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadAssessment();
  }, [loadAssessment]);

  if (loading) {
    return (
      <LoadingState
        label="Loading assessment..."
        description="Retrieving persisted XGBoost score and TreeSHAP contributions."
      />
    );
  }

  if (error || !assessment) {
    return (
      <div>
        <Link
          to="/assessments"
          className="mb-4 inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Risk Assessments
        </Link>
        <ErrorState
          title="Could not load assessment"
          message={error || 'Assessment not found.'}
          onRetry={loadAssessment}
        />
      </div>
    );
  }

  const exp = assessment.explanation;
  const isHighRisk = assessment.riskLabel === 'high_risk';

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/assessments"
          className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Risk Assessments
        </Link>

        <PageHeader
          title={`${assessment.applicationId} — Assessment #${assessment.assessmentNumber}`}
          description={`Scored by ${assessment.modelName} ${assessment.modelVersion} on ${formatDateTime(
            assessment.assessedAt
          )}`}
          badge={
            <RiskBadge
              tier={isHighRisk ? 'high' : 'low'}
              label={isHighRisk ? 'High Risk' : 'Low Risk'}
            />
          }
          actions={
            <Link
              to={`/applications/${assessment.applicationRef}`}
              className="inline-flex h-9 items-center rounded-lg border border-line-strong bg-surface px-3.5 text-xs font-medium text-ink shadow-card hover:bg-subtle"
            >
              View Loan Application
            </Link>
          }
        />
      </div>

      {/* KPI Row */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div
          className={`rounded-2xl border border-line bg-surface p-5 shadow-card border-t-[3px] ${
            isHighRisk ? 'border-t-risk-high' : 'border-t-kpi-green'
          }`}
        >
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Calibrated Default Probability
          </p>
          <p className="mt-2 text-[28px] font-bold tabular-nums text-ink">
            {(assessment.defaultProbability * 100).toFixed(2)}%
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-card border-t-[3px] border-t-kpi-blue">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Decision Threshold
          </p>
          <p className="mt-2 text-[28px] font-bold tabular-nums text-ink">
            {(assessment.decisionThreshold * 100).toFixed(2)}%
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-card border-t-[3px] border-t-kpi-orange">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Uncalibrated Margin (Log-Odds)
          </p>
          <p className="mt-2 text-[24px] font-bold tabular-nums text-ink">
            {exp.uncalibratedMargin.toFixed(4)}
          </p>
          <p className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
            Base: {exp.baseValue.toFixed(4)} · Raw prob: {(exp.uncalibratedProbability * 100).toFixed(1)}%
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-card border-t-[3px] border-t-kpi-violet">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
            Model Version
          </p>
          <p className="mt-2 font-mono text-lg font-bold text-ink">{assessment.modelVersion}</p>
          <p className="mt-0.5 text-[11px] text-ink-muted">{assessment.modelName} · {exp.method}</p>
        </div>
      </section>

      {/* Calibration Honesty Notice */}
      <div className="flex items-start gap-2.5 rounded-xl border border-accent-border bg-accent-light/60 px-4 py-3 text-xs text-ink-secondary">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
        <p className="leading-relaxed">
          <strong className="text-ink">Explainability note:</strong> {exp.calibrationNote} Additivity check error:{' '}
          <span className="font-mono">{exp.additivityError}</span> (aggregated from {exp.rawEncodedFeatureCount} encoded features).
        </p>
      </div>

      {/* Diverging SHAP Chart */}
      <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-bold text-ink">SHAP Feature Contributions</h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Red bars push predicted default risk higher; green bars pull risk lower relative to the baseline.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs text-ink-secondary">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-risk-high" />
              Increases risk
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-kpi-green" />
              Decreases risk
            </span>
          </div>
        </div>
        <div className="mt-4">
          <ShapContributionChart contributions={exp.contributions} height={320} />
        </div>
      </section>

      {/* Increasing vs Decreasing Lists */}
      <section className="grid gap-5 lg:grid-cols-2">
        <div className="rounded-2xl border border-line bg-surface p-5 shadow-card">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-risk-high">
            <ArrowUpRight className="h-4 w-4" />
            Factors Increasing Default Risk
          </h3>
          {exp.topRiskIncreasing.length === 0 ? (
            <p className="mt-3 text-xs text-ink-muted">No features increased risk above baseline.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {exp.topRiskIncreasing.map((item) => (
                <li key={item.featureName} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div>
                    <p className="font-medium text-ink">{item.displayName}</p>
                    <p className="text-xs text-ink-muted tabular-nums">Value: {String(item.featureValue)}</p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-risk-high">
                    +{item.shapValue.toFixed(4)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-line bg-surface p-5 shadow-card">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-kpi-green">
            <ArrowDownRight className="h-4 w-4" />
            Factors Decreasing Default Risk
          </h3>
          {exp.topRiskDecreasing.length === 0 ? (
            <p className="mt-3 text-xs text-ink-muted">No features reduced risk below baseline.</p>
          ) : (
            <ul className="mt-3 divide-y divide-line">
              {exp.topRiskDecreasing.map((item) => (
                <li key={item.featureName} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div>
                    <p className="font-medium text-ink">{item.displayName}</p>
                    <p className="text-xs text-ink-muted tabular-nums">Value: {String(item.featureValue)}</p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-kpi-green">
                    {item.shapValue.toFixed(4)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Non-PII Feature Snapshot */}
      <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
        <h2 className="text-[15px] font-semibold text-ink">Feature Snapshot Used for Scoring</h2>
        <p className="mt-0.5 text-xs text-ink-muted">
          Exact non-PII borrower features transmitted to FastAPI during this assessment run.
        </p>
        <dl className="mt-4 grid gap-4 sm:grid-cols-3">
          {Object.entries(assessment.featureSnapshot || {}).map(([key, val]) => (
            <div key={key} className="rounded-xl border border-line bg-canvas p-3">
              <dt className="font-mono text-[11px] text-ink-muted">{key}</dt>
              <dd className="mt-1 text-sm font-semibold tabular-nums text-ink">{String(val)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
