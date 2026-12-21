/**
 * SAMPLE / DEMO DATA ONLY
 *
 * All figures, borrower names, risk tiers, and activity entries below are
 * static UI layout placeholders. They do NOT represent live
 * MongoDB records, credit bureau data, or real ML model predictions.
 */

export const DEMO_METRICS = [
  {
    id: 'total',
    label: 'Total Applications',
    value: '1,248',
    delta: '+4.2%',
    deltaDirection: 'up',
    caption: 'vs. prior 30 days (sample)',
  },
  {
    id: 'pending',
    label: 'Pending Applications',
    value: '86',
    delta: '-6.5%',
    deltaDirection: 'down',
    caption: 'awaiting analyst intake (sample)',
  },
  {
    id: 'assessed',
    label: 'Assessed Applications',
    value: '1,162',
    delta: '+5.1%',
    deltaDirection: 'up',
    caption: 'review completed (sample)',
  },
  {
    id: 'high-risk',
    label: 'High-Risk Applications',
    value: '142',
    delta: '+1.4%',
    deltaDirection: 'up',
    caption: 'flagged for escalation (sample)',
  },
];

export const DEMO_RISK_DISTRIBUTION = [
  {
    tier: 'Low Risk',
    key: 'low',
    count: 684,
    share: 54.8,
    color: '#0F766E',
  },
  {
    tier: 'Moderate Risk',
    key: 'moderate',
    count: 336,
    share: 26.9,
    color: '#B45309',
  },
  {
    tier: 'High Risk',
    key: 'high',
    count: 142,
    share: 11.4,
    color: '#B91C1C',
  },
  {
    tier: 'Pending Review',
    key: 'pending',
    count: 86,
    share: 6.9,
    color: '#64748B',
  },
];

export const DEMO_APPLICATIONS = [
  {
    id: 'APP-2026-0418',
    applicant: 'Harborview Logistics LLC',
    purpose: 'Working Capital',
    amount: 245000,
    termMonths: 36,
    dti: 28.4,
    status: 'Assessed',
    riskTier: 'low',
    submittedAt: '2026-12-18',
  },
  {
    id: 'APP-2026-0417',
    applicant: 'Northbridge Medical Group',
    purpose: 'Equipment Finance',
    amount: 420000,
    termMonths: 60,
    dti: 34.1,
    status: 'Assessed',
    riskTier: 'moderate',
    submittedAt: '2026-12-18',
  },
  {
    id: 'APP-2026-0416',
    applicant: 'Alder Creek Retail Corp',
    purpose: 'Inventory Expansion',
    amount: 165000,
    termMonths: 24,
    dti: 49.8,
    status: 'Assessed',
    riskTier: 'high',
    submittedAt: '2026-12-17',
  },
  {
    id: 'APP-2026-0415',
    applicant: 'Redwood Precision Tooling',
    purpose: 'Facility Refinance',
    amount: 680000,
    termMonths: 84,
    dti: 31.2,
    status: 'Pending',
    riskTier: 'pending',
    submittedAt: '2026-12-17',
  },
  {
    id: 'APP-2026-0414',
    applicant: 'Mercer Cold Storage Inc',
    purpose: 'Fleet Upgrade',
    amount: 310000,
    termMonths: 48,
    dti: 24.6,
    status: 'Assessed',
    riskTier: 'low',
    submittedAt: '2026-12-16',
  },
  {
    id: 'APP-2026-0413',
    applicant: 'Summit Hospitality Partners',
    purpose: 'Bridge Financing',
    amount: 515000,
    termMonths: 18,
    dti: 52.3,
    status: 'Assessed',
    riskTier: 'high',
    submittedAt: '2026-12-16',
  },
  {
    id: 'APP-2026-0412',
    applicant: 'Clearwater Foods Co.',
    purpose: 'Working Capital',
    amount: 120000,
    termMonths: 24,
    dti: 29.0,
    status: 'Pending',
    riskTier: 'pending',
    submittedAt: '2026-12-15',
  },
  {
    id: 'APP-2026-0411',
    applicant: 'Kestrel Packaging Systems',
    purpose: 'Equipment Finance',
    amount: 275000,
    termMonths: 48,
    dti: 38.7,
    status: 'Assessed',
    riskTier: 'moderate',
    submittedAt: '2026-12-15',
  },
];

export const DEMO_RECENT_ACTIVITY = [
  {
    id: 'act-1',
    title: 'Sample intake logged',
    description: 'APP-2026-0418 categorized under Low Risk tier (UI demo record).',
    time: '14 min ago',
    type: 'low',
  },
  {
    id: 'act-2',
    title: 'Escalation queue preview',
    description: 'APP-2026-0416 flagged for senior credit review (UI demo record).',
    time: '42 min ago',
    type: 'high',
  },
  {
    id: 'act-3',
    title: 'Debt-to-income threshold note',
    description: 'APP-2026-0417 exceeded 32% DTI reference band (UI demo record).',
    time: '2 hours ago',
    type: 'moderate',
  },
  {
    id: 'act-4',
    title: 'Pending documentation intake',
    description: 'APP-2026-0415 awaiting borrower financial statements (UI demo record).',
    time: '4 hours ago',
    type: 'pending',
  },
  {
    id: 'act-5',
    title: 'Portfolio snapshot generated',
    description: 'Static sample summary loaded for dashboard review.',
    time: 'Yesterday',
    type: 'neutral',
  },
];

export const formatCurrency = (amount) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount);
