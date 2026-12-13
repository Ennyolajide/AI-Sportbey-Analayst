import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import crypto from 'crypto';

const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-env';
if (!process.env.JWT_SECRET) console.warn('⚠️ JWT_SECRET is not set in .env; using an insecure default. Set it before exposing the app.');

export interface TokenPayload { userId: string; email: string; isAdmin: boolean; }

export const hashPassword = (password: string): Promise<string> => bcrypt.hash(password, 10);
export const comparePassword = (password: string, hash: string): Promise<boolean> => bcrypt.compare(password, hash);

export const generateToken = (userId: string, email: string, isAdmin: boolean, days: number = 7): string =>
    jwt.sign({ userId, email, isAdmin }, JWT_SECRET, { expiresIn: `${days}d` });

export const verifyToken = (token: string): TokenPayload | null => {
    try { return jwt.verify(token, JWT_SECRET) as TokenPayload; } catch { return null; }
};

/** Pulls a bearer token out of an Authorization header, tolerating a missing "Bearer" prefix. */
export const tokenFromHeader = (header?: string): string | null => {
    if (!header) return null;
    const parts = header.trim().split(/\s+/);
    return parts.length === 2 ? parts[1] : parts[0] || null;
};

export const generateVerificationCode = (): string => String(crypto.randomInt(100000, 1000000));
export const generateId = (): string => crypto.randomUUID();

export const normalizeEmail = (email: unknown): string => String(email ?? '').trim().toLowerCase();
export const isValidEmail = (email: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 254;

export const validatePassword = (password: unknown, minLength: number): string | null => {
    const p = String(password ?? '');
    if (p.length < minLength) return `Password must be at least ${minLength} characters.`;
    if (p.length > 128) return 'Password is too long.';
    if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return 'Password must contain at least one letter and one number.';
    return null;
};

export const cleanName = (value: unknown): string => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
