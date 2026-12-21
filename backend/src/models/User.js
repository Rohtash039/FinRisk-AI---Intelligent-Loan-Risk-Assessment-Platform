import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import { env } from '../config/env.js';

export const USER_ROLES = Object.freeze({
  ANALYST: 'analyst',
  ADMIN: 'admin',
});

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const toSafeUserObject = (_doc, ret) => {
  const safe = {
    id: ret._id?.toString(),
    fullName: ret.fullName,
    email: ret.email,
    role: ret.role,
    authProvider: ret.authProvider || 'local',
    isActive: ret.isActive,
    createdAt: ret.createdAt,
    updatedAt: ret.updatedAt,
  };
  return safe;
};

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, 'Full name is required.'],
      trim: true,
      minlength: [2, 'Full name must be at least 2 characters.'],
      maxlength: [100, 'Full name must not exceed 100 characters.'],
    },
    email: {
      type: String,
      required: [true, 'Email address is required.'],
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: [254, 'Email address must not exceed 254 characters.'],
      validate: {
        validator: (value) => EMAIL_REGEX.test(value),
        message: 'Please provide a valid email address.',
      },
    },
    password: {
      type: String,
      required: function passwordRequired() {
        return this.authProvider !== 'google';
      },
      minlength: [8, 'Password must be at least 8 characters.'],
      maxlength: [128, 'Password must not exceed 128 characters.'],
      select: false,
    },
    authProvider: {
      type: String,
      enum: ['local', 'google'],
      default: 'local',
      required: true,
    },
    googleSub: {
      type: String,
      unique: true,
      sparse: true,
      default: undefined,
      select: false,
    },
    role: {
      type: String,
      enum: {
        values: Object.values(USER_ROLES),
        message: 'Role must be either analyst or admin.',
      },
      default: USER_ROLES.ANALYST,
      required: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true,
    },
  },
  {
    collection: 'users',
    timestamps: true,
    toJSON: { transform: toSafeUserObject },
    toObject: { transform: toSafeUserObject },
  }
);

userSchema.pre('save', async function hashPasswordIfModified(next) {
  if (!this.isModified('password') || !this.password) {
    return next();
  }

  try {
    this.password = await bcrypt.hash(this.password, env.bcryptSaltRounds);
    return next();
  } catch (error) {
    return next(error);
  }
});

userSchema.methods.comparePassword = async function comparePassword(candidatePassword) {
  if (typeof candidatePassword !== 'string' || !this.password) {
    return false;
  }
  return bcrypt.compare(candidatePassword, this.password);
};

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id.toString(),
    fullName: this.fullName,
    email: this.email,
    role: this.role,
    authProvider: this.authProvider || 'local',
    isActive: this.isActive,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const User = mongoose.model('User', userSchema);
export default User;
