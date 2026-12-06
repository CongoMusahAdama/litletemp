// Face ID / fingerprint for the app lock, using the phone's built-in
// biometrics (WebAuthn platform authenticator). It is set up per device: the
// credential id is kept on this phone only. The PIN always works as a backup.

const BIO_KEY = "lt_lock_bio";

function toBase64(bytes: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}
function fromBase64(value: string) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}
function randomBytes(length = 32) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export async function biometricsAvailable() {
  try {
    return typeof window !== "undefined"
      && !!window.PublicKeyCredential
      && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export function biometricsEnabled() {
  try {
    return Boolean(localStorage.getItem(BIO_KEY));
  } catch {
    return false;
  }
}

export async function enableBiometrics(user: { id: string; name: string }) {
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: randomBytes(),
      rp: { name: "Little Temptation" },
      user: { id: new TextEncoder().encode(user.id).slice(0, 64), name: user.name || "me", displayName: user.name || "me" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" },
      timeout: 60000,
    },
  }) as PublicKeyCredential | null;
  if (!credential) throw new Error("Face ID was not set up");
  localStorage.setItem(BIO_KEY, toBase64(credential.rawId));
}

export function disableBiometrics() {
  try { localStorage.removeItem(BIO_KEY); } catch { /* ignore */ }
}

/** Ask for Face ID / fingerprint. Resolves true when the phone confirms it's you. */
export async function unlockWithBiometrics() {
  const id = (() => { try { return localStorage.getItem(BIO_KEY); } catch { return null; } })();
  if (!id) return false;
  try {
    const result = await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(),
        allowCredentials: [{ type: "public-key", id: fromBase64(id) }],
        userVerification: "required",
        timeout: 60000,
      },
    });
    return Boolean(result);
  } catch {
    return false;
  }
}
