import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LIST,
  LOAN_PURPOSES,
  LoanApplication,
} from '../models/LoanApplication.js';
import { RiskAssessment } from '../models/RiskAssessment.js';
import { validateDashboardRange } from '../utils/applicationValidators.js';
import { buildAccessFilter } from './applicationService.js';

const STATUS_LABELS = {
  [APPLICATION_STATUSES.DRAFT]: 'Draft',
  [APPLICATION_STATUSES.PENDING_REVIEW]: 'Pending Review',
  [APPLICATION_STATUSES.COMPLETED]: 'Completed',
  [APPLICATION_STATUSES.WITHDRAWN]: 'Withdrawn',
};

const getRangeStartDate = (range) => {
  if (range === 'all') return null;

  const now = new Date();
  const msDay = 24 * 60 * 60 * 1000;

  switch (range) {
    case '7d':
      return new Date(now.getTime() - 7 * msDay);
    case '30d':
      return new Date(now.getTime() - 30 * msDay);
    case '90d':
      return new Date(now.getTime() - 90 * msDay);
    case '6m':
      return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
    case '1y':
      return new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), 1));
    default:
      return null;
  }
};

const buildLastMonthsBuckets = (monthsCount = 6) => {
  const now = new Date();
  const buckets = [];

  for (let i = monthsCount - 1; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, '0');
    const key = `${year}-${month}`;
    const label = date.toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
    buckets.push({ month: key, label });
  }

  return buckets;
};

export const getDashboardOverview = async ({ range = 'all', user }) => {
  const validRange = validateDashboardRange(range);
  const startDate = getRangeStartDate(validRange);
  const baseMatch = buildAccessFilter(user);

  const scopedMatch = startDate
    ? { ...baseMatch, createdAt: { $gte: startDate } }
    : baseMatch;

  const trendMonthCount = validRange === '1y' ? 12 : 6;
  const monthBuckets = buildLastMonthsBuckets(trendMonthCount);
  const earliestBucketDate = new Date(`${monthBuckets[0].month}-01T00:00:00.000Z`);

  const [facetResult] = await LoanApplication.aggregate([
    { $match: scopedMatch },
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: null,
              totalApplications: { $sum: 1 },
              totalRequestedLoanAmount: { $sum: '$loan.requestedLoanAmount' },
              averageRequestedLoanAmount: { $avg: '$loan.requestedLoanAmount' },
            },
          },
        ],
        byStatus: [
          {
            $group: {
              _id: '$status',
              count: { $sum: 1 },
              totalAmount: { $sum: '$loan.requestedLoanAmount' },
            },
          },
        ],
        byPurpose: [
          {
            $group: {
              _id: '$loan.loanPurpose',
              count: { $sum: 1 },
              totalAmount: { $sum: '$loan.requestedLoanAmount' },
            },
          },
        ],
        recent: [
          { $sort: { createdAt: -1 } },
          { $limit: 6 },
          {
            $project: {
              id: { $toString: '$_id' },
              _id: 0,
              applicationId: 1,
              applicantName: '$applicant.fullName',
              requestedLoanAmount: '$loan.requestedLoanAmount',
              loanPurpose: '$loan.loanPurpose',
              employmentType: '$employment.employmentType',
              status: 1,
              createdAt: 1,
            },
          },
        ],
      },
    },
  ]);

  // Monthly trend aggregation always covers the full bucket window respecting ownership
  const trendRaw = await LoanApplication.aggregate([
    {
      $match: {
        ...baseMatch,
        createdAt: { $gte: earliestBucketDate },
      },
    },
    {
      $group: {
        _id: {
          $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: 'UTC' },
        },
        totalCount: { $sum: 1 },
        pendingCount: {
          $sum: { $cond: [{ $eq: ['$status', APPLICATION_STATUSES.PENDING_REVIEW] }, 1, 0] },
        },
        completedCount: {
          $sum: { $cond: [{ $eq: ['$status', APPLICATION_STATUSES.COMPLETED] }, 1, 0] },
        },
        draftCount: {
          $sum: { $cond: [{ $eq: ['$status', APPLICATION_STATUSES.DRAFT] }, 1, 0] },
        },
        withdrawnCount: {
          $sum: { $cond: [{ $eq: ['$status', APPLICATION_STATUSES.WITHDRAWN] }, 1, 0] },
        },
        totalAmount: { $sum: '$loan.requestedLoanAmount' },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  const totals = facetResult?.totals?.[0] || {
    totalApplications: 0,
    totalRequestedLoanAmount: 0,
    averageRequestedLoanAmount: 0,
  };

  const statusMap = new Map((facetResult?.byStatus || []).map((entry) => [entry._id, entry]));
  const totalCount = totals.totalApplications || 0;

  const applicationStatusDistribution = APPLICATION_STATUS_LIST.map((statusKey) => {
    const entry = statusMap.get(statusKey);
    const count = entry?.count || 0;
    return {
      status: statusKey,
      label: STATUS_LABELS[statusKey],
      count,
      totalAmount: entry?.totalAmount || 0,
      percentage: totalCount > 0 ? Number(((count / totalCount) * 100).toFixed(1)) : 0,
    };
  });

  const purposeMap = new Map((facetResult?.byPurpose || []).map((entry) => [entry._id, entry]));
  const loanPurposeDistribution = LOAN_PURPOSES.map((purposeKey) => {
    const entry = purposeMap.get(purposeKey);
    return {
      purpose: purposeKey,
      count: entry?.count || 0,
      totalAmount: entry?.totalAmount || 0,
    };
  });

  const trendMap = new Map(trendRaw.map((row) => [row._id, row]));
  const monthlyApplicationTrends = monthBuckets.map((bucket) => {
    const row = trendMap.get(bucket.month);
    return {
      month: bucket.month,
      label: bucket.label,
      totalCount: row?.totalCount || 0,
      pendingCount: row?.pendingCount || 0,
      completedCount: row?.completedCount || 0,
      draftCount: row?.draftCount || 0,
      withdrawnCount: row?.withdrawnCount || 0,
      totalAmount: row?.totalAmount || 0,
    };
  });

  const countFor = (key) => statusMap.get(key)?.count || 0;

  // Real high-risk count derived strictly from latest persisted assessment per active application
  const activeAppIds = await LoanApplication.find(scopedMatch).distinct('_id');
  let highRiskApplications = null;
  let highRiskState = {
    available: false,
    reason: 'No risk assessments have been generated yet.',
  };

  if (activeAppIds.length > 0) {
    const latestAssessments = await RiskAssessment.aggregate([
      { $match: { applicationRef: { $in: activeAppIds } } },
      { $sort: { assessmentNumber: -1 } },
      {
        $group: {
          _id: '$applicationRef',
          latestRiskLabel: { $first: '$riskLabel' },
        },
      },
    ]);

    if (latestAssessments.length > 0) {
      highRiskApplications = latestAssessments.filter(
        (item) => item.latestRiskLabel === 'high_risk'
      ).length;
      highRiskState = {
        available: true,
        assessedCount: latestAssessments.length,
        reason: `Calculated from latest XGBoost assessments across ${latestAssessments.length} application(s).`,
      };
    }
  }

  return {
    range: validRange,
    scope: user.role === 'admin' ? 'organization' : 'personal',
    totalApplications: totalCount,
    draftApplications: countFor(APPLICATION_STATUSES.DRAFT),
    pendingApplications: countFor(APPLICATION_STATUSES.PENDING_REVIEW),
    completedApplications: countFor(APPLICATION_STATUSES.COMPLETED),
    withdrawnApplications: countFor(APPLICATION_STATUSES.WITHDRAWN),
    highRiskApplications,
    highRiskState,
    totalRequestedLoanAmount: totals.totalRequestedLoanAmount || 0,
    averageRequestedLoanAmount: Math.round(totals.averageRequestedLoanAmount || 0),
    recentApplications: facetResult?.recent || [],
    applicationStatusDistribution,
    loanPurposeDistribution,
    monthlyApplicationTrends,
  };
};
