/**
 * Secure Admin Bootstrap Script
 *
 * Usage (PowerShell):
 *   $env:ADMIN_FULL_NAME="FinRisk Admin"
 *   $env:ADMIN_EMAIL="admin@example.com"
 *   $env:ADMIN_PASSWORD="<strong-password>"
 *   npm run seed:admin
 *
 * Notes:
 * - Reads credentials strictly from environment variables (never hardcoded).
 * - Never prints passwords to stdout or stderr.
 * - Will NOT silently escalate an existing analyst account unless ADMIN_PROMOTE_EXISTING=true.
 */

import { connectDatabase, disconnectDatabase } from '../config/database.js';
import { User, USER_ROLES } from '../models/User.js';
import {
  getPasswordPolicyError,
  isValidEmail,
  normalizeEmail,
} from '../utils/validators.js';

const bootstrapAdmin = async () => {
  const fullName = typeof process.env.ADMIN_FULL_NAME === 'string' ? process.env.ADMIN_FULL_NAME.trim() : '';
  const email = normalizeEmail(process.env.ADMIN_EMAIL);
  const password = typeof process.env.ADMIN_PASSWORD === 'string' ? process.env.ADMIN_PASSWORD : '';
  const allowPromote = process.env.ADMIN_PROMOTE_EXISTING === 'true';

  if (fullName.length < 2) {
    throw new Error('ADMIN_FULL_NAME must be set (at least 2 characters).');
  }
  if (!isValidEmail(email)) {
    throw new Error('ADMIN_EMAIL must be set to a valid email address.');
  }

  const passwordError = getPasswordPolicyError(password);
  if (passwordError) {
    throw new Error(`ADMIN_PASSWORD policy check failed: ${passwordError}`);
  }

  await connectDatabase();

  try {
    const existing = await User.findOne({ email });

    if (existing) {
      if (existing.role === USER_ROLES.ADMIN) {
        console.log(`[bootstrapAdmin] Admin account already exists for ${email}. No changes made.`);
        return;
      }

      if (!allowPromote) {
        throw new Error(
          `Account ${email} already exists with role "${existing.role}". Re-run with ADMIN_PROMOTE_EXISTING=true only if intentional.`
        );
      }

      existing.role = USER_ROLES.ADMIN;
      existing.isActive = true;
      await existing.save();
      console.log(`[bootstrapAdmin] Existing account promoted to admin: ${email}`);
      return;
    }

    await User.create({
      fullName,
      email,
      password,
      role: USER_ROLES.ADMIN,
      isActive: true,
    });

    console.log(`[bootstrapAdmin] Admin account created successfully: ${email}`);
  } finally {
    await disconnectDatabase();
  }
};

bootstrapAdmin().catch((error) => {
  console.error(`[bootstrapAdmin] Failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
