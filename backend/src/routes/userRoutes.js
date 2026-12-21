import { Router } from 'express';
import { getUser, getUsers, setUserStatus } from '../controllers/userController.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { USER_ROLES } from '../models/User.js';

const router = Router();

router.use(authenticate, authorize(USER_ROLES.ADMIN));

router.get('/', getUsers);
router.get('/:id', getUser);
router.patch('/:id/status', setUserStatus);

export default router;
