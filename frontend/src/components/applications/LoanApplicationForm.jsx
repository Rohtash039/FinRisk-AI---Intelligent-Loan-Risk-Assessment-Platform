import { useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import {
  ALLOWED_STATUS_TRANSITIONS,
  APPLICATION_STATUS_OPTIONS,
  EMPLOYMENT_TYPE_OPTIONS,
  LOAN_PURPOSE_OPTIONS,
} from '../../utils/applicationConstants';

const EMPTY_FORM = {
  applicant: {
    fullName: '',
    email: '',
    phoneNumber: '',
  },
  employment: {
    employmentType: 'salaried',
    employerName: '',
    employmentYears: '',
  },
  financial: {
    annualIncome: '',
    monthlyIncome: '',
    existingDebt: '',
    monthlyDebtPayment: '',
  },
  loan: {
    requestedLoanAmount: '',
    loanPurpose: 'business',
    loanTermMonths: '36',
  },
  credit: {
    creditScore: '',
    creditHistoryYears: '',
    previousDefaults: '0',
    latePayments: '0',
  },
  status: 'pending_review',
  analystNotes: '',
};

const toInitialState = (initialData) => {
  if (!initialData) return EMPTY_FORM;
  return {
    applicant: {
      fullName: initialData.applicant?.fullName ?? '',
      email: initialData.applicant?.email ?? '',
      phoneNumber: initialData.applicant?.phoneNumber ?? '',
    },
    employment: {
      employmentType: initialData.employment?.employmentType ?? 'salaried',
      employerName: initialData.employment?.employerName ?? '',
      employmentYears: String(initialData.employment?.employmentYears ?? ''),
    },
    financial: {
      annualIncome: String(initialData.financial?.annualIncome ?? ''),
      monthlyIncome: String(initialData.financial?.monthlyIncome ?? ''),
      existingDebt: String(initialData.financial?.existingDebt ?? ''),
      monthlyDebtPayment: String(initialData.financial?.monthlyDebtPayment ?? ''),
    },
    loan: {
      requestedLoanAmount: String(initialData.loan?.requestedLoanAmount ?? ''),
      loanPurpose: initialData.loan?.loanPurpose ?? 'business',
      loanTermMonths: String(initialData.loan?.loanTermMonths ?? '36'),
    },
    credit: {
      creditScore: String(initialData.credit?.creditScore ?? ''),
      creditHistoryYears: String(initialData.credit?.creditHistoryYears ?? ''),
      previousDefaults: String(initialData.credit?.previousDefaults ?? '0'),
      latePayments: String(initialData.credit?.latePayments ?? '0'),
    },
    status: initialData.status ?? 'pending_review',
    analystNotes: initialData.analystNotes ?? '',
  };
};

function Field({ id, label, required = false, error, hint, children }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-ink">
        {label}
        {required ? <span className="ml-0.5 text-risk-high">*</span> : null}
      </label>
      {children}
      {error ? (
        <p className="mt-1 text-xs text-risk-high">{error}</p>
      ) : hint ? (
        <p className="mt-1 text-[11px] text-ink-muted">{hint}</p>
      ) : null}
    </div>
  );
}

const inputClass = (hasError) =>
  `h-10 w-full rounded-lg border bg-surface px-3 text-sm text-ink placeholder:text-ink-muted transition-colors focus:outline-none ${
    hasError
      ? 'border-risk-high focus:border-risk-high'
      : 'border-line-strong focus:border-accent'
  }`;

export function LoanApplicationForm({
  mode = 'create',
  initialData = null,
  submitting = false,
  serverError = '',
  serverFieldErrors = {},
  onSubmit,
  onCancel,
}) {
  const [form, setForm] = useState(() => toInitialState(initialData));
  const [localErrors, setLocalErrors] = useState({});

  const errors = { ...serverFieldErrors, ...localErrors };

  const allowedStatusValues =
    mode === 'edit' && initialData?.status
      ? ALLOWED_STATUS_TRANSITIONS[initialData.status] || [initialData.status]
      : ['draft', 'pending_review'];

  const statusOptions = APPLICATION_STATUS_OPTIONS.filter((opt) =>
    allowedStatusValues.includes(opt.value)
  );

  const updateNested = (section, field, value) => {
    setForm((prev) => ({
      ...prev,
      [section]: {
        ...prev[section],
        [field]: value,
      },
    }));
    const errorKey = `${section}.${field}`;
    if (localErrors[errorKey]) {
      setLocalErrors((prev) => {
        const next = { ...prev };
        delete next[errorKey];
        return next;
      });
    }
  };

  const monthlyIncomeNum = Number(form.financial.monthlyIncome);
  const monthlyDebtNum = Number(form.financial.monthlyDebtPayment);
  const computedDti =
    Number.isFinite(monthlyIncomeNum) &&
    monthlyIncomeNum > 0 &&
    Number.isFinite(monthlyDebtNum) &&
    monthlyDebtNum >= 0
      ? ((monthlyDebtNum / monthlyIncomeNum) * 100).toFixed(1)
      : null;

  const validate = () => {
    const next = {};

    if (form.applicant.fullName.trim().length < 2) {
      next['applicant.fullName'] = 'Full name must be at least 2 characters.';
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.applicant.email.trim())) {
      next['applicant.email'] = 'Enter a valid email address.';
    }
    if (!/^[+\d][\d\s\-()]{6,20}$/.test(form.applicant.phoneNumber.trim())) {
      next['applicant.phoneNumber'] = 'Enter a valid phone number.';
    }

    const checkNum = (val, key, min, max, integer = false) => {
      if (val === '' || val === null || val === undefined) {
        next[key] = 'This field is required.';
        return;
      }
      const num = Number(val);
      if (!Number.isFinite(num)) {
        next[key] = 'Enter a valid number.';
      } else if (integer && !Number.isInteger(num)) {
        next[key] = 'Must be a whole number.';
      } else if (num < min || num > max) {
        next[key] = `Must be between ${min} and ${max}.`;
      }
    };

    checkNum(form.employment.employmentYears, 'employment.employmentYears', 0, 60);
    checkNum(form.financial.annualIncome, 'financial.annualIncome', 0, 100000000);
    checkNum(form.financial.monthlyIncome, 'financial.monthlyIncome', 0, 10000000);
    checkNum(form.financial.existingDebt, 'financial.existingDebt', 0, 100000000);
    checkNum(form.financial.monthlyDebtPayment, 'financial.monthlyDebtPayment', 0, 10000000);
    checkNum(form.loan.requestedLoanAmount, 'loan.requestedLoanAmount', 500, 50000000);
    checkNum(form.loan.loanTermMonths, 'loan.loanTermMonths', 6, 360, true);
    checkNum(form.credit.creditScore, 'credit.creditScore', 300, 850, true);
    checkNum(form.credit.creditHistoryYears, 'credit.creditHistoryYears', 0, 80);
    checkNum(form.credit.previousDefaults, 'credit.previousDefaults', 0, 50, true);
    checkNum(form.credit.latePayments, 'credit.latePayments', 0, 200, true);

    setLocalErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!validate()) return;

    onSubmit({
      applicant: {
        fullName: form.applicant.fullName.trim(),
        email: form.applicant.email.trim(),
        phoneNumber: form.applicant.phoneNumber.trim(),
      },
      employment: {
        employmentType: form.employment.employmentType,
        employerName: form.employment.employerName.trim(),
        employmentYears: Number(form.employment.employmentYears),
      },
      financial: {
        annualIncome: Number(form.financial.annualIncome),
        monthlyIncome: Number(form.financial.monthlyIncome),
        existingDebt: Number(form.financial.existingDebt),
        monthlyDebtPayment: Number(form.financial.monthlyDebtPayment),
      },
      loan: {
        requestedLoanAmount: Number(form.loan.requestedLoanAmount),
        loanPurpose: form.loan.loanPurpose,
        loanTermMonths: Number(form.loan.loanTermMonths),
      },
      credit: {
        creditScore: Number(form.credit.creditScore),
        creditHistoryYears: Number(form.credit.creditHistoryYears),
        previousDefaults: Number(form.credit.previousDefaults),
        latePayments: Number(form.credit.latePayments),
      },
      status: form.status,
      analystNotes: form.analystNotes.trim(),
    });
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      {serverError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-risk-high-border bg-risk-high-bg px-4 py-3 text-sm text-risk-high"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{serverError}</span>
        </div>
      ) : null}

      {/* Section 1: Applicant Details */}
      <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
        <div className="mb-5 flex items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent-light text-xs font-bold text-accent">
            1
          </span>
          <div>
            <h2 className="text-[15px] font-semibold text-ink">Applicant Details</h2>
            <p className="text-xs text-ink-muted">
              Contact information is stored separately from future ML scoring features.
            </p>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <Field
            id="app-fullName"
            label="Full Name"
            required
            error={errors['applicant.fullName']}
          >
            <input
              id="app-fullName"
              type="text"
              value={form.applicant.fullName}
              onChange={(e) => updateNested('applicant', 'fullName', e.target.value)}
              placeholder="Rahul Sharma"
              className={inputClass(Boolean(errors['applicant.fullName']))}
            />
          </Field>

          <Field id="app-email" label="Email Address" required error={errors['applicant.email']}>
            <input
              id="app-email"
              type="email"
              value={form.applicant.email}
              onChange={(e) => updateNested('applicant', 'email', e.target.value)}
              placeholder="rahul@example.com"
              className={inputClass(Boolean(errors['applicant.email']))}
            />
          </Field>

          <Field
            id="app-phone"
            label="Phone Number"
            required
            error={errors['applicant.phoneNumber']}
          >
            <input
              id="app-phone"
              type="tel"
              value={form.applicant.phoneNumber}
              onChange={(e) => updateNested('applicant', 'phoneNumber', e.target.value)}
              placeholder="+1 555-014-8920"
              className={inputClass(Boolean(errors['applicant.phoneNumber']))}
            />
          </Field>
        </div>
      </section>

      {/* Section 2: Employment Information */}
      <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
        <div className="mb-5 flex items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent-light text-xs font-bold text-accent">
            2
          </span>
          <h2 className="text-[15px] font-semibold text-ink">Employment Information</h2>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <Field
            id="emp-type"
            label="Employment Type"
            required
            error={errors['employment.employmentType']}
          >
            <select
              id="emp-type"
              value={form.employment.employmentType}
              onChange={(e) => updateNested('employment', 'employmentType', e.target.value)}
              className={inputClass(Boolean(errors['employment.employmentType']))}
            >
              {EMPLOYMENT_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </Field>

          <Field
            id="emp-name"
            label="Employer Name"
            error={errors['employment.employerName']}
            hint="Optional"
          >
            <input
              id="emp-name"
              type="text"
              value={form.employment.employerName}
              onChange={(e) => updateNested('employment', 'employerName', e.target.value)}
              placeholder="Acme Financial Corp"
              className={inputClass(Boolean(errors['employment.employerName']))}
            />
          </Field>

          <Field
            id="emp-years"
            label="Employment Duration (Years)"
            required
            error={errors['employment.employmentYears']}
          >
            <input
              id="emp-years"
              type="number"
              min="0"
              max="60"
              step="0.5"
              value={form.employment.employmentYears}
              onChange={(e) => updateNested('employment', 'employmentYears', e.target.value)}
              placeholder="4.5"
              className={inputClass(Boolean(errors['employment.employmentYears']))}
            />
          </Field>
        </div>
      </section>

      {/* Section 3: Financial Information */}
      <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent-light text-xs font-bold text-accent">
              3
            </span>
            <h2 className="text-[15px] font-semibold text-ink">Financial Information (USD)</h2>
          </div>
          {computedDti !== null ? (
            <span className="rounded-full border border-line bg-canvas px-3 py-1 text-xs font-medium tabular-nums text-ink-secondary">
              Calculated DTI: <strong className="text-ink">{computedDti}%</strong>
            </span>
          ) : null}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field
            id="fin-annual"
            label="Annual Income"
            required
            error={errors['financial.annualIncome']}
          >
            <input
              id="fin-annual"
              type="number"
              min="0"
              step="100"
              value={form.financial.annualIncome}
              onChange={(e) => updateNested('financial', 'annualIncome', e.target.value)}
              placeholder="96000"
              className={inputClass(Boolean(errors['financial.annualIncome']))}
            />
          </Field>

          <Field
            id="fin-monthly"
            label="Monthly Income"
            required
            error={errors['financial.monthlyIncome']}
          >
            <input
              id="fin-monthly"
              type="number"
              min="0"
              step="50"
              value={form.financial.monthlyIncome}
              onChange={(e) => updateNested('financial', 'monthlyIncome', e.target.value)}
              placeholder="8000"
              className={inputClass(Boolean(errors['financial.monthlyIncome']))}
            />
          </Field>

          <Field
            id="fin-debt"
            label="Existing Total Debt"
            required
            error={errors['financial.existingDebt']}
          >
            <input
              id="fin-debt"
              type="number"
              min="0"
              step="100"
              value={form.financial.existingDebt}
              onChange={(e) => updateNested('financial', 'existingDebt', e.target.value)}
              placeholder="18500"
              className={inputClass(Boolean(errors['financial.existingDebt']))}
            />
          </Field>

          <Field
            id="fin-monthly-debt"
            label="Monthly Debt Payment"
            required
            error={errors['financial.monthlyDebtPayment']}
          >
            <input
              id="fin-monthly-debt"
              type="number"
              min="0"
              step="50"
              value={form.financial.monthlyDebtPayment}
              onChange={(e) => updateNested('financial', 'monthlyDebtPayment', e.target.value)}
              placeholder="1600"
              className={inputClass(Boolean(errors['financial.monthlyDebtPayment']))}
            />
          </Field>
        </div>
      </section>

      {/* Section 4: Loan Information */}
      <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
        <div className="mb-5 flex items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent-light text-xs font-bold text-accent">
            4
          </span>
          <h2 className="text-[15px] font-semibold text-ink">Loan Information</h2>
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <Field
            id="loan-amount"
            label="Requested Loan Amount (USD)"
            required
            error={errors['loan.requestedLoanAmount']}
            hint="Minimum $500"
          >
            <input
              id="loan-amount"
              type="number"
              min="500"
              max="50000000"
              step="100"
              value={form.loan.requestedLoanAmount}
              onChange={(e) => updateNested('loan', 'requestedLoanAmount', e.target.value)}
              placeholder="50000"
              className={inputClass(Boolean(errors['loan.requestedLoanAmount']))}
            />
          </Field>

          <Field
            id="loan-purpose"
            label="Loan Purpose"
            required
            error={errors['loan.loanPurpose']}
          >
            <select
              id="loan-purpose"
              value={form.loan.loanPurpose}
              onChange={(e) => updateNested('loan', 'loanPurpose', e.target.value)}
              className={inputClass(Boolean(errors['loan.loanPurpose']))}
            >
              {LOAN_PURPOSE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </Field>

          <Field
            id="loan-term"
            label="Loan Term (Months)"
            required
            error={errors['loan.loanTermMonths']}
            hint="6 to 360 months"
          >
            <input
              id="loan-term"
              type="number"
              min="6"
              max="360"
              step="1"
              value={form.loan.loanTermMonths}
              onChange={(e) => updateNested('loan', 'loanTermMonths', e.target.value)}
              placeholder="36"
              className={inputClass(Boolean(errors['loan.loanTermMonths']))}
            />
          </Field>
        </div>
      </section>

      {/* Section 5: Credit History & Status */}
      <section className="rounded-2xl border border-line bg-surface p-6 shadow-card">
        <div className="mb-5 flex items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent-light text-xs font-bold text-accent">
            5
          </span>
          <h2 className="text-[15px] font-semibold text-ink">Credit History &amp; Review Notes</h2>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field
            id="credit-score"
            label="Credit Score"
            required
            error={errors['credit.creditScore']}
            hint="300 to 850"
          >
            <input
              id="credit-score"
              type="number"
              min="300"
              max="850"
              step="1"
              value={form.credit.creditScore}
              onChange={(e) => updateNested('credit', 'creditScore', e.target.value)}
              placeholder="720"
              className={inputClass(Boolean(errors['credit.creditScore']))}
            />
          </Field>

          <Field
            id="credit-years"
            label="Credit History (Years)"
            required
            error={errors['credit.creditHistoryYears']}
          >
            <input
              id="credit-years"
              type="number"
              min="0"
              max="80"
              step="0.5"
              value={form.credit.creditHistoryYears}
              onChange={(e) => updateNested('credit', 'creditHistoryYears', e.target.value)}
              placeholder="7"
              className={inputClass(Boolean(errors['credit.creditHistoryYears']))}
            />
          </Field>

          <Field
            id="credit-defaults"
            label="Previous Defaults"
            required
            error={errors['credit.previousDefaults']}
          >
            <input
              id="credit-defaults"
              type="number"
              min="0"
              max="50"
              step="1"
              value={form.credit.previousDefaults}
              onChange={(e) => updateNested('credit', 'previousDefaults', e.target.value)}
              className={inputClass(Boolean(errors['credit.previousDefaults']))}
            />
          </Field>

          <Field
            id="credit-late"
            label="Late Payments"
            required
            error={errors['credit.latePayments']}
          >
            <input
              id="credit-late"
              type="number"
              min="0"
              max="200"
              step="1"
              value={form.credit.latePayments}
              onChange={(e) => updateNested('credit', 'latePayments', e.target.value)}
              className={inputClass(Boolean(errors['credit.latePayments']))}
            />
          </Field>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-3">
          <Field id="app-status" label="Application Status" error={errors.status}>
            <select
              id="app-status"
              value={form.status}
              onChange={(e) => setForm((prev) => ({ ...prev, status: e.target.value }))}
              disabled={statusOptions.length <= 1}
              className={`${inputClass(Boolean(errors.status))} disabled:bg-canvas disabled:text-ink-muted`}
            >
              {statusOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </Field>

          <div className="md:col-span-2">
            <Field
              id="app-notes"
              label="Analyst Notes"
              error={errors.analystNotes}
              hint="Optional internal underwriting notes (max 2,000 characters)"
            >
              <textarea
                id="app-notes"
                rows={3}
                maxLength={2000}
                value={form.analystNotes}
                onChange={(e) => setForm((prev) => ({ ...prev, analystNotes: e.target.value }))}
                placeholder="Document intake observations or supporting context..."
                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
            </Field>
          </div>
        </div>
      </section>

      {/* Form Actions */}
      <div className="flex items-center justify-end gap-3">
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="h-10 rounded-lg border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-card transition-colors hover:bg-subtle disabled:opacity-60"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-accent px-5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-accent-hover disabled:opacity-60"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {mode === 'edit' ? 'Save Changes' : 'Create Application'}
        </button>
      </div>
    </form>
  );
}
