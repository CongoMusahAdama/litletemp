// The API runs on the same Vercel domain as the app (src/pages/api), so requests
// are same-origin by default. NEXT_PUBLIC_API_URL can point at another server for
// local work; an old Render address is ignored so nothing talks to Render again.
const configuredApi = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
export const API_URL = configuredApi.includes("onrender.com") ? "" : configuredApi;

export type PublicUser = {
  id: string;
  name: string;
  username: string;
  avatarUrl: string;
  coupleId: string;
  notifications: boolean;
  language: string;
  theme: "light" | "dark";
  bubbleColor?: string;
  hasPin: boolean;
  pinLength?: number;
  hasPassword: boolean;
  mustChangePassword?: boolean;
  accessId?: string;
  favoriteTeam?: { id: string; name: string; logo: string; league: string } | null;
};

export type CoupleInfo = {
  id: string;
  inviteCode: string;
  status: "pending" | "active";
  expectedPartnerName: string;
  anniversary: string | null;
  currentStreak: number;
  bestStreak?: number;
  wallpaperUrl: string;
  partnerId: string | null;
  gatePassword?: string;
};

const TOKEN_KEY = "lt_token";

export function getToken() {
  if (typeof window === "undefined") return "";
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const isForm = options.body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      cache: "no-store",
      headers: {
        ...(isForm ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // A 404 without our JSON error means the server is running an older version.
    const fallback = response.status === 404
      ? "This feature isn't on the server yet. The backend needs to be redeployed."
      : `Something went wrong (error ${response.status}). Try again.`;
    throw new ApiError(response.status, data.error || fallback);
  }
  return data as T;
}

// Files go straight from the phone to Vercel Blob (no 4.5MB request limit).
// If Blob isn't set up (e.g. local development), small files use the old route.
// Phone photos are often 3–8 MB. Shrink them before upload (max 1600px, WebP)
// so they upload quickly and load fast for both of you. GIFs stay as they are
// (animation), and anything that fails to shrink is sent unchanged.
const MAX_EDGE = 1600;
async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif" || file.type === "image/svg+xml") return file;
  if (file.size < 300 * 1024 || typeof createImageBitmap !== "function") return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return file;
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const toBlob = (type: string, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
    // WebP keeps transparency (stickers) and is small; fall back to JPEG for opaque photos.
    let blob = await toBlob("image/webp", 0.82);
    let type = "image/webp";
    if (!blob || blob.type !== "image/webp") {
      if (file.type === "image/png") return file; // keep transparency rather than flatten it
      blob = await toBlob("image/jpeg", 0.85);
      type = "image/jpeg";
    }
    if (!blob || blob.size >= file.size) return file;
    const base = (file.name || "photo").replace(/\.[^.]+$/, "");
    return new File([blob], `${base}.${type === "image/webp" ? "webp" : "jpg"}`, { type });
  } catch {
    return file;
  }
}

export async function uploadFile(original: File): Promise<{ url: string }> {
  const file = await shrinkImage(original);
  try {
    const { upload } = await import("@vercel/blob/client");
    const name = (file.name || "file").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-60);
    const blob = await upload(`uploads/${name}`, file, {
      access: "public",
      handleUploadUrl: `${API_URL}/api/uploads/blob`,
      clientPayload: getToken(),
      contentType: file.type || undefined,
    });
    return { url: blob.url };
  } catch (error) {
    if (file.size > 4 * 1024 * 1024) throw error;
    const body = new FormData();
    body.append("file", file);
    return api<{ url: string }>("/api/uploads", { method: "POST", body });
  }
}

// A small, cached preview of a stored photo (resized and converted by Vercel).
// Only for our own photo storage; GIFs and videos are left alone.
const BLOB_PHOTO = /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//i;
export function thumbUrl(url: string | undefined | null, width: 128 | 256 | 384 | 640 | 828 = 640) {
  const value = url || "";
  if (!BLOB_PHOTO.test(value) || /\.(gif|mp4|mov|webm|m4v|webm|m4a|aac|wav)(\?|$)/i.test(value)) return value;
  return `/_next/image?url=${encodeURIComponent(value)}&w=${width}&q=75`;
}

export function shownName(person?: { name?: string; username?: string } | null, fallback = "") {
  return person?.name?.trim() || person?.username?.trim() || fallback;
}

export function mediaUrl(path: string) {
  if (!path) return "";
  if (path.startsWith("http") || path.startsWith("blob:")) return path;
  return `${API_URL}${path}`;
}
