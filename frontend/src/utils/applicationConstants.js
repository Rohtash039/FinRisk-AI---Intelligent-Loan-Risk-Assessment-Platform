export const EMPLOYMENT_TYPE_OPTIONS = [
  { value: 'salaried', label: 'Salaried' },
  { value: 'self_employed', label: 'Self-Employed' },
  { value: 'business_owner', label: 'Business Owner' },
  { value: 'unemployed', label: 'Unemployed' },
];

export const LOAN_PURPOSE_OPTIONS = [
  { value: 'personal', label: 'Personal' },
  { value: 'home', label: 'Home' },
  { value: 'vehicle', label: 'Vehicle' },
  { value: 'education', label: 'Education' },
  { value: 'business', label: 'Business' },
  { value: 'other', label: 'Other' },
];

export const APPLICATION_STATUS_OPTIONS = [
  { value: 'draft', label: 'Draft' },
  { value: 'pending_review', label: 'Pending Review' },
  { value: 'completed', label: 'Completed' },
  { value: 'withdrawn', label: 'Withdrawn' },
];

export const ALLOWED_STATUS_TRANSITIONS = {
  draft: ['draft', 'pending_review', 'withdrawn'],
  pending_review: ['pending_review', 'draft', 'completed', 'withdrawn'],
  completed: ['completed'],
  withdrawn: ['withdrawn'],
};

export const STATUS_LABELS = {
  draft: 'Draft',
  pending_review: 'Pending Review',
  completed: 'Completed',
  withdrawn: 'Withdrawn',
};

export const EMPLOYMENT_LABELS = {
  salaried: 'Salaried',
  self_employed: 'Self-Employed',
  business_owner: 'Business Owner',
  unemployed: 'Unemployed',
};

export const PURPOSE_LABELS = {
  personal: 'Personal',
  home: 'Home',
  vehicle: 'Vehicle',
  education: 'Education',
  business: 'Business',
  other: 'Other',
};

export const formatCurrency = (value) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);

export const formatCompactCurrency = (value) => {
  const num = Number(value) || 0;
  if (num >= 1_000_000) return `$${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `$${(num / 1_000).toFixed(1)}K`;
  return formatCurrency(num);
};

export const formatDate = (value) => {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

export const formatDateTime = (value) => {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};
