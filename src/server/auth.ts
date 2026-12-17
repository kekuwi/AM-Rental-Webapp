import type { NextFunction, Request, Response } from 'express';
import { isVerifiedHouseAdmin } from '../utils/catalogEditor.ts';
import { getAdminEmails, getFirebaseWebApiKey } from './config.ts';

export interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  isAdmin: boolean;
}

export interface AuthenticatedRequest extends Request {
  authUser?: VerifiedAuthUser;
}

const IDENTITY_TOOLKIT_TIMEOUT_MS = 8_000;

export async function verifyFirebaseBearerToken(
  authHeader: string | undefined,
): Promise<VerifiedAuthUser | null> {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = /^Bearer\s+([^\s]+)$/i.exec(authHeader.trim());
  if (!match) return null;
  const idToken = match[1];
  if (idToken.length < 20 || idToken.length > 8192) return null;

  const apiKey = getFirebaseWebApiKey();
  if (!apiKey) return null;

  try {
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(IDENTITY_TOOLKIT_TIMEOUT_MS),
      },
    );
    if (!response.ok) return null;

    const data = (await response.json()) as {
      users?: Array<{
        localId?: unknown;
        email?: unknown;
        emailVerified?: unknown;
        disabled?: unknown;
      }>;
    };
    const account = Array.isArray(data.users) ? data.users[0] : undefined;
    if (!account || account.disabled === true) return null;
    const uid = typeof account.localId === 'string' ? account.localId.trim() : '';
    const email = typeof account.email === 'string' ? account.email.trim().toLowerCase() : '';
    const emailVerified = account.emailVerified === true;
    if (!uid || !email) return null;

    return {
      uid,
      email,
      emailVerified,
      isAdmin: isVerifiedHouseAdmin({ email, emailVerified }, getAdminEmails()),
    };
  } catch {
    return null;
  }
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const user = await verifyFirebaseBearerToken(req.header('authorization'));
  if (!user) {
    res.status(401).json({ error: 'Sesi masuk tidak valid atau kedaluwarsa. Silakan masuk kembali.' });
    return;
  }
  if (!user.emailVerified) {
    res.status(403).json({ error: 'Alamat email akun Google Anda belum terverifikasi.' });
    return;
  }
  req.authUser = user;
  next();
}

export async function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const user = await verifyFirebaseBearerToken(req.header('authorization'));
  if (!user) {
    res.status(401).json({ error: 'Sesi masuk tidak valid atau kedaluwarsa. Silakan masuk kembali.' });
    return;
  }
  if (!user.isAdmin) {
    res.status(403).json({ error: 'Akses ditolak. Hanya admin rumah sewa terverifikasi yang diizinkan.' });
    return;
  }
  req.authUser = user;
  next();
}
