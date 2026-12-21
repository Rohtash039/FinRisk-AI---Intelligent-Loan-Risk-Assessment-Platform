import {
  APPLICATION_STATUSES,
  APPLICATION_STATUS_LIST,
  EMPLOYMENT_TYPES,
  LOAN_PURPOSES,
} from '../models/LoanApplication.js';
import { ApiError } from './ApiError.js';
import { isValidEmail, normalizeEmail } from './validators.js';

const PHONE_REGEX = /^[+\d][\d\s\-()]{6,20}$/;

const SORT_FIELD_MAP = Object.freeze({
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  requestedLoanAmount: 'loan.requestedLoanAmount',
  status: 'status',
  fullName: 'applicant.fullName',
  applicationId: 'applicationId',
});

export const DASHBOARD_RANGES = Object.freeze(['all', '7d', '30d', '90d', '6m', '1y']);

export const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const parseFiniteNumber = (value, { field, min, max, integer = false, errors }) => {
  if (value === undefined || value === null || value === '') {
    errors[field] = `${field} is required.`;
    return undefined;
  }

  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) {
    errors[field] = `${field} must be a valid number.`;
    return undefined;
  }
  if (integer && !Number.isInteger(num)) {
    errors[field] = `${field} must be a whole number.`;
    return undefined;
  }
  if (min !== undefined && num < min) {
    errors[field] = `${field} must be at least ${min}.`;
    return undefined;
  }
  if (max !== undefined && num > max) {
    errors[field] = `${field} must not exceed ${max}.`;
    return undefined;
  }
  return num;
};

const asPlainObject = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const parseDateParam = (value, label) => {
  if (!value) return null;
  if (typeof value !== 'string') {
    throw new ApiError(400, `Invalid ${label} parameter.`);
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new ApiError(400, `Invalid ${label} date format.`);
  }
  return parsed;
};

/**
 * Strictly extracts and validates allow-listed fields for creating a LoanApplication.
 * Prevents mass assignment (never reads applicationId, createdBy, isDeleted, deletedAt).
 */
export const validateCreateApplicationPayload = (body = {}) => {
  const safeBody = asPlainObject(body);
  const errors = {};

  const applicantIn = asPlainObject(safeBody.applicant);
  const employmentIn = asPlainObject(safeBody.employment);
  const financialIn = asPlainObject(safeBody.financial);
  const loanIn = asPlainObject(safeBody.loan);
  const creditIn = asPlainObject(safeBody.credit);

  // Applicant
  const fullName = typeof applicantIn.fullName === 'string' ? applicantIn.fullName.trim() : '';
  const email = normalizeEmail(applicantIn.email);
  const phoneNumber =
    typeof applicantIn.phoneNumber === 'string' ? applicantIn.phoneNumber.trim() : '';

  if (fullName.length < 2) {
    errors['applicant.fullName'] = 'Applicant full name must be at least 2 characters.';
  } else if (fullName.length > 120) {
    errors['applicant.fullName'] = 'Applicant full name must not exceed 120 characters.';
  }
  if (!email || !isValidEmail(email)) {
    errors['applicant.email'] = 'Please provide a valid applicant email address.';
  }
  if (!phoneNumber || !PHONE_REGEX.test(phoneNumber)) {
    errors['applicant.phoneNumber'] = 'Please provide a valid phone number.';
  }

  // Employment
  const employmentType =
    typeof employmentIn.employmentType === 'string' ? employmentIn.employmentType.trim() : '';
  const employerName =
    typeof employmentIn.employerName === 'string' ? employmentIn.employerName.trim() : '';

  if (!EMPLOYMENT_TYPES.includes(employmentType)) {
    errors['employment.employmentType'] = `Employment type must be one of: ${EMPLOYMENT_TYPES.join(', ')}.`;
  }
  if (employerName.length > 140) {
    errors['employment.employerName'] = 'Employer name must not exceed 140 characters.';
  }
  const employmentYears = parseFiniteNumber(employmentIn.employmentYears, {
    field: 'employment.employmentYears',
    min: 0,
    max: 60,
    errors,
  });

  // Financial
  const annualIncome = parseFiniteNumber(financialIn.annualIncome, {
    field: 'financial.annualIncome',
    min: 0,
    max: 100000000,
    errors,
  });
  const monthlyIncome = parseFiniteNumber(financialIn.monthlyIncome, {
    field: 'financial.monthlyIncome',
    min: 0,
    max: 10000000,
    errors,
  });
  const existingDebt = parseFiniteNumber(financialIn.existingDebt, {
    field: 'financial.existingDebt',
    min: 0,
    max: 100000000,
    errors,
  });
  const monthlyDebtPayment = parseFiniteNumber(financialIn.monthlyDebtPayment, {
    field: 'financial.monthlyDebtPayment',
    min: 0,
    max: 10000000,
    errors,
  });

  // Loan
  const requestedLoanAmount = parseFiniteNumber(loanIn.requestedLoanAmount, {
    field: 'loan.requestedLoanAmount',
    min: 500,
    max: 50000000,
    errors,
  });
  const loanPurpose = typeof loanIn.loanPurpose === 'string' ? loanIn.loanPurpose.trim() : '';
  if (!LOAN_PURPOSES.includes(loanPurpose)) {
    errors['loan.loanPurpose'] = `Loan purpose must be one of: ${LOAN_PURPOSES.join(', ')}.`;
  }
  const loanTermMonths = parseFiniteNumber(loanIn.loanTermMonths, {
    field: 'loan.loanTermMonths',
    min: 6,
    max: 360,
    integer: true,
    errors,
  });

  // Credit
  const creditScore = parseFiniteNumber(creditIn.creditScore, {
    field: 'credit.creditScore',
    min: 300,
    max: 850,
    integer: true,
    errors,
  });
  const creditHistoryYears = parseFiniteNumber(creditIn.creditHistoryYears, {
    field: 'credit.creditHistoryYears',
    min: 0,
    max: 80,
    errors,
  });
  const previousDefaults = parseFiniteNumber(creditIn.previousDefaults, {
    field: 'credit.previousDefaults',
    min: 0,
    max: 50,
    integer: true,
    errors,
  });
  const latePayments = parseFiniteNumber(creditIn.latePayments, {
    field: 'credit.latePayments',
    min: 0,
    max: 200,
    integer: true,
    errors,
  });

  // Management fields allowed on create
  let status = APPLICATION_STATUSES.PENDING_REVIEW;
  if (safeBody.status !== undefined && safeBody.status !== '') {
    if (
      safeBody.status !== APPLICATION_STATUSES.DRAFT &&
      safeBody.status !== APPLICATION_STATUSES.PENDING_REVIEW
    ) {
      errors.status = 'New applications can only start as "draft" or "pending_review".';
    } else {
      status = safeBody.status;
    }
  }

  const analystNotes =
    typeof safeBody.analystNotes === 'string' ? safeBody.analystNotes.trim() : '';
  if (analystNotes.length > 2000) {
    errors.analystNotes = 'Analyst notes must not exceed 2000 characters.';
  }

  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, 'Loan application validation failed.', errors);
  }

  return {
    applicant: { fullName, email, phoneNumber },
    employment: { employmentType, employerName, employmentYears },
    financial: { annualIncome, monthlyIncome, existingDebt, monthlyDebtPayment },
    loan: { requestedLoanAmount, loanPurpose, loanTermMonths },
    credit: { creditScore, creditHistoryYears, previousDefaults, latePayments },
    status,
    analystNotes,
  };
};

/**
 * Strictly extracts and validates partial update fields for PATCH /applications/:id.
 * Never allows modification of applicationId, createdBy, isDeleted, or deletedAt.
 */
export const validateUpdateApplicationPayload = (body = {}) => {
  const safeBody = asPlainObject(body);
  const errors = {};
  const updates = {};
  const changedSections = [];

  if (safeBody.applicant !== undefined) {
    const src = asPlainObject(safeBody.applicant);
    const section = {};
    if (src.fullName !== undefined) {
      const fullName = typeof src.fullName === 'string' ? src.fullName.trim() : '';
      if (fullName.length < 2 || fullName.length > 120) {
        errors['applicant.fullName'] = 'Applicant full name must be 2 to 120 characters.';
      } else {
        section.fullName = fullName;
      }
    }
    if (src.email !== undefined) {
      const email = normalizeEmail(src.email);
      if (!email || !isValidEmail(email)) {
        errors['applicant.email'] = 'Please provide a valid applicant email address.';
      } else {
        section.email = email;
      }
    }
    if (src.phoneNumber !== undefined) {
      const phoneNumber = typeof src.phoneNumber === 'string' ? src.phoneNumber.trim() : '';
      if (!phoneNumber || !PHONE_REGEX.test(phoneNumber)) {
        errors['applicant.phoneNumber'] = 'Please provide a valid phone number.';
      } else {
        section.phoneNumber = phoneNumber;
      }
    }
    if (Object.keys(section).length > 0) {
      updates.applicant = section;
      changedSections.push('applicant');
    }
  }

  if (safeBody.employment !== undefined) {
    const src = asPlainObject(safeBody.employment);
    const section = {};
    if (src.employmentType !== undefined) {
      if (!EMPLOYMENT_TYPES.includes(src.employmentType)) {
        errors['employment.employmentType'] = `Employment type must be one of: ${EMPLOYMENT_TYPES.join(', ')}.`;
      } else {
        section.employmentType = src.employmentType;
      }
    }
    if (src.employerName !== undefined) {
      const employerName = typeof src.employerName === 'string' ? src.employerName.trim() : '';
      if (employerName.length > 140) {
        errors['employment.employerName'] = 'Employer name must not exceed 140 characters.';
      } else {
        section.employerName = employerName;
      }
    }
    if (src.employmentYears !== undefined) {
      const v = parseFiniteNumber(src.employmentYears, {
        field: 'employment.employmentYears',
        min: 0,
        max: 60,
        errors,
      });
      if (v !== undefined) section.employmentYears = v;
    }
    if (Object.keys(section).length > 0) {
      updates.employment = section;
      changedSections.push('employment');
    }
  }

  if (safeBody.financial !== undefined) {
    const src = asPlainObject(safeBody.financial);
    const section = {};
    const rules = [
      ['annualIncome', 0, 100000000],
      ['monthlyIncome', 0, 10000000],
      ['existingDebt', 0, 100000000],
      ['monthlyDebtPayment', 0, 10000000],
    ];
    for (const [key, min, max] of rules) {
      if (src[key] !== undefined) {
        const v = parseFiniteNumber(src[key], {
          field: `financial.${key}`,
          min,
          max,
          errors,
        });
        if (v !== undefined) section[key] = v;
      }
    }
    if (Object.keys(section).length > 0) {
      updates.financial = section;
      changedSections.push('financial');
    }
  }

  if (safeBody.loan !== undefined) {
    const src = asPlainObject(safeBody.loan);
    const section = {};
    if (src.requestedLoanAmount !== undefined) {
      const v = parseFiniteNumber(src.requestedLoanAmount, {
        field: 'loan.requestedLoanAmount',
        min: 500,
        max: 50000000,
        errors,
      });
      if (v !== undefined) section.requestedLoanAmount = v;
    }
    if (src.loanPurpose !== undefined) {
      if (!LOAN_PURPOSES.includes(src.loanPurpose)) {
        errors['loan.loanPurpose'] = `Loan purpose must be one of: ${LOAN_PURPOSES.join(', ')}.`;
      } else {
        section.loanPurpose = src.loanPurpose;
      }
    }
    if (src.loanTermMonths !== undefined) {
      const v = parseFiniteNumber(src.loanTermMonths, {
        field: 'loan.loanTermMonths',
        min: 6,
        max: 360,
        integer: true,
        errors,
      });
      if (v !== undefined) section.loanTermMonths = v;
    }
    if (Object.keys(section).length > 0) {
      updates.loan = section;
      changedSections.push('loan');
    }
  }

  if (safeBody.credit !== undefined) {
    const src = asPlainObject(safeBody.credit);
    const section = {};
    const rules = [
      ['creditScore', 300, 850],
      ['creditHistoryYears', 0, 80],
      ['previousDefaults', 0, 50],
      ['latePayments', 0, 200],
    ];
    for (const [key, min, max] of rules) {
      if (src[key] !== undefined) {
        const v = parseFiniteNumber(src[key], {
          field: `credit.${key}`,
          min,
          max,
          integer: key !== 'creditHistoryYears',
          errors,
        });
        if (v !== undefined) section[key] = v;
      }
    }
    if (Object.keys(section).length > 0) {
      updates.credit = section;
      changedSections.push('credit');
    }
  }

  if (safeBody.status !== undefined) {
    if (!APPLICATION_STATUS_LIST.includes(safeBody.status)) {
      errors.status = `Status must be one of: ${APPLICATION_STATUS_LIST.join(', ')}.`;
    } else {
      updates.status = safeBody.status;
    }
  }

  if (safeBody.analystNotes !== undefined) {
    const notes = typeof safeBody.analystNotes === 'string' ? safeBody.analystNotes.trim() : '';
    if (notes.length > 2000) {
      errors.analystNotes = 'Analyst notes must not exceed 2000 characters.';
    } else {
      updates.analystNotes = notes;
      changedSections.push('analystNotes');
    }
  }

  if (Object.keys(errors).length > 0) {
    throw new ApiError(400, 'Loan application validation failed.', errors);
  }

  if (changedSections.length === 0 && updates.status === undefined) {
    throw new ApiError(400, 'No valid editable fields were provided.');
  }

  return { updates, changedSections };
};

export const validateListQuery = (query = {}) => {
  const rawPage = Number.parseInt(String(query.page ?? '1'), 10);
  const rawLimit = Number.parseInt(String(query.limit ?? '10'), 10);

  const page = Number.isFinite(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit = Number.isFinite(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, 100) : 10;

  const search =
    typeof query.search === 'string' ? query.search.trim().slice(0, 80) : '';

  let status = null;
  if (query.status !== undefined && query.status !== '') {
    if (typeof query.status !== 'string' || !APPLICATION_STATUS_LIST.includes(query.status)) {
      throw new ApiError(400, `Invalid status filter. Allowed: ${APPLICATION_STATUS_LIST.join(', ')}.`);
    }
    status = query.status;
  }

  let loanPurpose = null;
  if (query.loanPurpose !== undefined && query.loanPurpose !== '') {
    if (typeof query.loanPurpose !== 'string' || !LOAN_PURPOSES.includes(query.loanPurpose)) {
      throw new ApiError(400, `Invalid loanPurpose filter. Allowed: ${LOAN_PURPOSES.join(', ')}.`);
    }
    loanPurpose = query.loanPurpose;
  }

  const fromDate = parseDateParam(query.fromDate, 'fromDate');
  const toDate = parseDateParam(query.toDate, 'toDate');
  if (fromDate && toDate && fromDate > toDate) {
    throw new ApiError(400, 'fromDate must be earlier than or equal to toDate.');
  }

  const sortByRaw = typeof query.sortBy === 'string' ? query.sortBy : 'createdAt';
  const sortField = SORT_FIELD_MAP[sortByRaw] || 'createdAt';
  const sortOrder = query.sortOrder === 'asc' ? 1 : -1;

  return {
    page,
    limit,
    search,
    status,
    loanPurpose,
    fromDate,
    toDate,
    sortField,
    sortBy: Object.keys(SORT_FIELD_MAP).find((k) => SORT_FIELD_MAP[k] === sortField) || 'createdAt',
    sortOrder,
  };
};

export const validateDashboardRange = (range = 'all') => {
  if (range === undefined || range === '') return 'all';
  const normalized = String(range).toLowerCase();
  if (!DASHBOARD_RANGES.includes(normalized)) {
    throw new ApiError(400, `Invalid range filter. Allowed: ${DASHBOARD_RANGES.join(', ')}.`);
  }
  return normalized;
};
