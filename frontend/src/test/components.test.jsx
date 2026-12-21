import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { ShapContributionChart } from '../components/assessments/ShapContributionChart';
import { EmptyState, ErrorState, LoadingState, RiskBadge } from '../components/common';

describe('Common UI & Explainability Components (unit tests)', () => {
  it('renders LoadingState, EmptyState, ErrorState, and RiskBadge honestly', () => {
    const onRetry = vi.fn();
    render(
      <div>
        <LoadingState label="Fetching live metrics..." />
        <EmptyState title="No records found" description="Create your first loan application." />
        <ErrorState message="Backend unreachable" onRetry={onRetry} />
        <RiskBadge level="high" />
      </div>
    );

    expect(screen.getByText('Fetching live metrics...')).toBeInTheDocument();
    expect(screen.getByText('No records found')).toBeInTheDocument();
    expect(screen.getByText('Backend unreachable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  it('renders ShapContributionChart with explicit risk direction and empty guard', () => {
    const { rerender, container } = render(
      <MemoryRouter>
        <ShapContributionChart contributions={[]} />
      </MemoryRouter>
    );
    expect(screen.getByText(/no shap contribution data available/i)).toBeInTheDocument();

    rerender(
      <MemoryRouter>
        <ShapContributionChart
          contributions={[
            {
              featureName: 'debtToIncomeRatio',
              displayName: 'DTI Ratio',
              shapValue: 0.25,
              absShapValue: 0.25,
              direction: 'increases_risk',
            },
            {
              featureName: 'creditScore',
              displayName: 'Credit Score',
              shapValue: -0.18,
              absShapValue: 0.18,
              direction: 'decreases_risk',
            },
          ]}
        />
      </MemoryRouter>
    );

    expect(container.querySelector('.recharts-responsive-container')).toBeInTheDocument();
  });
});
