import { auth } from '../firebase/client';

export interface StorageConfig {
  databaseConfigured: boolean;
  databaseProvider: string;
  blobConfigured: boolean;
  blobProvider: 'Vercel Blob' | 'inline';
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function getAuthHeaders(): Promise<Record<string, string>> {
  const currentUser = auth.currentUser;
  if (!currentUser) return {};
  try {
    const token = await currentUser.getIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    requireAuth?: boolean;
  } = {},
): Promise<T> {
  const authHeaders = await getAuthHeaders();
  if (options.requireAuth && !authHeaders.Authorization) {
    throw new ApiError('Silakan masuk dengan akun Google terlebih dahulu.', 401);
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...authHeaders,
  };
  let bodyPayload: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyPayload = JSON.stringify(options.body);
  }

  const method = (options.method ?? 'GET').toUpperCase();
  const response = await fetch(path, {
    method,
    headers,
    body: bodyPayload,
    ...(method === 'GET' ? { cache: 'no-store' as const } : {}),
  });

  const text = await response.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = {};
    }
  }

  if (!response.ok) {
    const message =
      typeof data.error === 'string' && data.error.trim()
        ? data.error.trim()
        : `Permintaan gagal (HTTP ${response.status}).`;
    throw new ApiError(message, response.status);
  }

  return data as T;
}

function resolveUploadImageMime(file: File): string | null {
  const mime = file.type.trim().toLowerCase();
  if (mime === 'image/png') return 'image/png';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'image/jpeg';
  if (mime === 'image/webp') return 'image/webp';
  if (mime === 'image/gif') return 'image/gif';

  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.gif')) return 'image/gif';
  return null;
}

export async function uploadImageToBlob(
  file: File,
): Promise<{ url: string; size: number; contentType: string }> {
  const mime = resolveUploadImageMime(file);
  if (!mime) {
    throw new ApiError('Silakan unggah file gambar PNG, JPEG, WebP, atau GIF.', 400);
  }

  const authHeaders = await getAuthHeaders();
  if (!authHeaders.Authorization) {
    throw new ApiError('Silakan masuk dengan akun Google admin terlebih dahulu.', 401);
  }

  const response = await fetch('/api/uploads/image', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': mime,
      ...authHeaders,
    },
    body: file,
  });

  const data = (await response.json().catch(() => ({}))) as {
    url?: string;
    size?: number;
    contentType?: string;
    error?: string;
  };

  if (!response.ok || !data.url) {
    throw new ApiError(
      data.error || `Gagal mengunggah gambar (HTTP ${response.status}).`,
      response.status,
    );
  }

  return {
    url: data.url,
    size: typeof data.size === 'number' ? data.size : file.size,
    contentType: data.contentType ?? mime,
  };
}
