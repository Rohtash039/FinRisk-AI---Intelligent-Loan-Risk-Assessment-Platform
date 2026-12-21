import { getUserById, listUsers, updateUserStatus } from '../services/userService.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getUsers = asyncHandler(async (req, res) => {
  const users = await listUsers({
    role: req.query.role,
    isActive: req.query.isActive,
  });

  res.status(200).json({
    success: true,
    data: {
      users,
      count: users.length,
    },
  });
});

export const getUser = asyncHandler(async (req, res) => {
  const user = await getUserById(req.params.id);
  res.status(200).json({
    success: true,
    data: { user },
  });
});

export const setUserStatus = asyncHandler(async (req, res) => {
  const user = await updateUserStatus({
    targetUserId: req.params.id,
    isActive: req.body?.isActive,
    actingAdminId: req.user._id.toString(),
  });

  res.status(200).json({
    success: true,
    message: `User account ${user.isActive ? 'activated' : 'deactivated'} successfully.`,
    data: { user },
  });
});
