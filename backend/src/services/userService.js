import { User, USER_ROLES } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { assertValidObjectId } from '../utils/validators.js';

export const listUsers = async ({ role, isActive } = {}) => {
  const filter = {};

  if (role !== undefined && role !== '') {
    if (!Object.values(USER_ROLES).includes(role)) {
      throw new ApiError(400, 'Role filter must be either analyst or admin.');
    }
    filter.role = role;
  }

  if (isActive !== undefined && isActive !== '') {
    if (isActive === 'true' || isActive === true) {
      filter.isActive = true;
    } else if (isActive === 'false' || isActive === false) {
      filter.isActive = false;
    } else {
      throw new ApiError(400, 'isActive filter must be true or false.');
    }
  }

  const users = await User.find(filter).sort({ createdAt: -1 });
  return users.map((user) => user.toSafeJSON());
};

export const getUserById = async (id) => {
  assertValidObjectId(id, 'user');
  const user = await User.findById(id);
  if (!user) {
    throw new ApiError(404, 'User not found.');
  }
  return user.toSafeJSON();
};

export const updateUserStatus = async ({ targetUserId, isActive, actingAdminId }) => {
  assertValidObjectId(targetUserId, 'user');

  if (typeof isActive !== 'boolean') {
    throw new ApiError(400, 'isActive must be a boolean value.');
  }

  if (targetUserId === actingAdminId && isActive === false) {
    throw new ApiError(400, 'Administrators cannot deactivate their own account.');
  }

  const user = await User.findById(targetUserId);
  if (!user) {
    throw new ApiError(404, 'User not found.');
  }

  user.isActive = isActive;
  await user.save();

  return user.toSafeJSON();
};
