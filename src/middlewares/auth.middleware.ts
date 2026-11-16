import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { isValidObjectId } from 'mongoose';
import { User } from '../modules/auth/auth.model.js';
import { verifyAccessToken } from '../modules/auth/auth.jwt.js';
import { AppError, ErrorCode } from '../errors/AppError.js';

import type { UserRole } from '../modules/auth/auth.model.js';

export interface AuthRequest extends Request {
  user?: {
    userId: string;
    role: UserRole;
    sessionId?: string;
  };
}

// ─── protect ────────────────────────────────────────────────────────────────

export const protect = async (req: AuthRequest, _res: Response, next: NextFunction): Promise<void> => {
  try {
    // The dashboard explicitly sends a bearer token. Prefer it over a stale
    // cookie, while retaining cookie authentication for other clients.
    const authorization = req.headers.authorization;
    const bearer = authorization?.match(/^Bearer\s+(\S+)$/i);
    if (authorization && !bearer) {
      return next(new AppError('Invalid authorization header', 401, ErrorCode.TOKEN_INVALID));
    }
    const token = bearer?.[1] ?? req.cookies?.accessToken;

    if (typeof token !== 'string' || !token) {
      return next(new AppError('Authentication required', 401, ErrorCode.TOKEN_INVALID));
    }

    const decoded = verifyAccessToken(token);
    if (!decoded || typeof decoded.userId !== 'string' || !isValidObjectId(decoded.userId)) {
      return next(new AppError('Invalid token', 401, ErrorCode.TOKEN_INVALID));
    }
    // Roles can change while an access token is still valid. The database is
    // authoritative for both promotions and revocations; never trust client roles.
    const user = await User.findById(decoded.userId).select('role').lean();
    if (!user) {
      return next(new AppError('User no longer exists', 401, ErrorCode.USER_NOT_FOUND));
    }
    req.user = { userId: decoded.userId, role: user.role, sessionId: decoded.sessionId };
    next();
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      return next(
        new AppError('Session expired, please log in again', 401, ErrorCode.TOKEN_EXPIRED),
      );
    }
    if (err instanceof jwt.JsonWebTokenError) {
      return next(new AppError('Invalid token', 401, ErrorCode.TOKEN_INVALID));
    }
    // Database failures are server errors, not permission or credential failures.
    next(err);
  }
};

// ─── authorize ──────────────────────────────────────────────────────────────

export const authorize = (...roles: UserRole[]) => {
  return (req: AuthRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401, ErrorCode.TOKEN_INVALID));
    }
    if (!roles.includes(req.user.role)) {
      return next(new AppError(
        `This action requires the ${roles.join(' or ')} role. Your signed-in account has the ${req.user.role} role. Sign in with an authorized account.`,
        403,
        ErrorCode.FORBIDDEN,
      ));
    }
    next();
  };
};
