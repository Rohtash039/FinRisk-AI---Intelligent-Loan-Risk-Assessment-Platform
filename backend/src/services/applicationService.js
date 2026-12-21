import { AUDIT_ACTIONS } from '../models/AuditLog.js';
import {
  ALLOWED_STATUS_TRANSITIONS,
  LoanApplication,
} from '../models/LoanApplication.js';
import { USER_ROLES } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { generateApplicationId } from '../utils/applicationId.js';
import {
  escapeRegex,
  validateCreateApplicationPayload,
  validateListQuery,
  validateUpdateApplicationPayload,
} from '../utils/applicationValidators.js';
import { assertValidObjectId } from '../utils/validators.js';
import { recordAuditEvent } from './auditService.js';

/**
 * Builds the MongoDB filter enforcing soft-delete exclusion and role-based ownership.
 * Analysts can only access applications they created; admins can access all records.
 */
export const buildAccessFilter = (user) => {
  const filter = { isDeleted: false };
  if (user.role !== USER_ROLES.ADMIN) {
    filter.createdBy = user._id;
  }
  return filter;
};

export const createApplication = async ({ payload, user }) => {
  const validated = validateCreateApplicationPayload(payload);
  const applicationId = await generateApplicationId();

  const application = await LoanApplication.create({
    applicationId,
    ...validated,
    createdBy: user._id,
    isDeleted: false,
    deletedAt: null,
  });

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.APPLICATION_CREATED,
    targetId: application._id,
    targetApplicationId: application.applicationId,
    metadata: {
      status: application.status,
      loanPurpose: application.loan.loanPurpose,
    },
  });

  return application.toSafeJSON();
};

export const listApplications = async ({ query, user }) => {
  const {
    page,
    limit,
    search,
    status,
    loanPurpose,
    fromDate,
    toDate,
    sortField,
    sortBy,
    sortOrder,
  } = validateListQuery(query);

  const filter = buildAccessFilter(user);

  if (status) {
    filter.status = status;
  }
  if (loanPurpose) {
    filter['loan.loanPurpose'] = loanPurpose;
  }
  if (fromDate || toDate) {
    filter.createdAt = {};
    if (fromDate) filter.createdAt.$gte = fromDate;
    if (toDate) {
      const endOfDay = new Date(toDate);
      if (
        endOfDay.getUTCHours() === 0 &&
        endOfDay.getUTCMinutes() === 0 &&
        endOfDay.getUTCSeconds() === 0
      ) {
        endOfDay.setUTCHours(23, 59, 59, 999);
      }
      filter.createdAt.$lte = endOfDay;
    }
  }

  if (search) {
    const safePattern = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ applicationId: safePattern }, { 'applicant.fullName': safePattern }];
  }

  const skip = (page - 1) * limit;
  const sort = { [sortField]: sortOrder, _id: -1 };

  const [items, totalRecords] = await Promise.all([
    LoanApplication.find(filter)
      .sort(sort)
      .skip(skip)
      .limit(limit)
      .populate('createdBy', 'fullName email'),
    LoanApplication.countDocuments(filter),
  ]);

  const totalPages = Math.max(1, Math.ceil(totalRecords / limit));

  return {
    applications: items.map((doc) => doc.toSafeJSON()),
    pagination: {
      totalRecords,
      currentPage: page,
      totalPages,
      limit,
      hasNextPage: page < totalPages,
      hasPrevPage: page > 1,
    },
    sort: {
      sortBy,
      sortOrder: sortOrder === 1 ? 'asc' : 'desc',
    },
  };
};

export const getApplicationById = async ({ id, user }) => {
  assertValidObjectId(id, 'application');

  const filter = {
    _id: id,
    ...buildAccessFilter(user),
  };

  const application = await LoanApplication.findOne(filter).populate(
    'createdBy',
    'fullName email'
  );

  if (!application) {
    throw new ApiError(404, 'Loan application not found.');
  }

  return application.toSafeJSON();
};

export const updateApplication = async ({ id, payload, user }) => {
  assertValidObjectId(id, 'application');

  const { updates, changedSections } = validateUpdateApplicationPayload(payload);

  const filter = {
    _id: id,
    ...buildAccessFilter(user),
  };

  const application = await LoanApplication.findOne(filter);
  if (!application) {
    throw new ApiError(404, 'Loan application not found.');
  }

  let statusTransition = null;
  if (updates.status !== undefined && updates.status !== application.status) {
    const allowedTargets = ALLOWED_STATUS_TRANSITIONS[application.status] || [];
    if (!allowedTargets.includes(updates.status)) {
      throw new ApiError(
        400,
        `Invalid status transition from "${application.status}" to "${updates.status}".`
      );
    }
    statusTransition = { from: application.status, to: updates.status };
    application.status = updates.status;
  }

  for (const section of ['applicant', 'employment', 'financial', 'loan', 'credit']) {
    if (updates[section]) {
      for (const [key, value] of Object.entries(updates[section])) {
        application[section][key] = value;
      }
      application.markModified(section);
    }
  }

  if (updates.analystNotes !== undefined) {
    application.analystNotes = updates.analystNotes;
  }

  await application.save();

  if (changedSections.length > 0) {
    await recordAuditEvent({
      actorId: user._id,
      action: AUDIT_ACTIONS.APPLICATION_UPDATED,
      targetId: application._id,
      targetApplicationId: application.applicationId,
      metadata: { changedSections },
    });
  }

  if (statusTransition) {
    await recordAuditEvent({
      actorId: user._id,
      action: AUDIT_ACTIONS.APPLICATION_STATUS_CHANGED,
      targetId: application._id,
      targetApplicationId: application.applicationId,
      metadata: {
        fromStatus: statusTransition.from,
        toStatus: statusTransition.to,
      },
    });
  }

  await application.populate('createdBy', 'fullName email');
  return application.toSafeJSON();
};

export const softDeleteApplication = async ({ id, user }) => {
  assertValidObjectId(id, 'application');

  const filter = {
    _id: id,
    ...buildAccessFilter(user),
  };

  const application = await LoanApplication.findOne(filter);
  if (!application) {
    throw new ApiError(404, 'Loan application not found.');
  }

  application.isDeleted = true;
  application.deletedAt = new Date();
  await application.save();

  await recordAuditEvent({
    actorId: user._id,
    action: AUDIT_ACTIONS.APPLICATION_DELETED,
    targetId: application._id,
    targetApplicationId: application.applicationId,
    metadata: {
      previousStatus: application.status,
    },
  });

  return {
    id: application._id.toString(),
    applicationId: application.applicationId,
    deletedAt: application.deletedAt,
  };
};
