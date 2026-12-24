import "server-only";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

const COOKIE = "brew_staff";
const DAYS = 14;

function secrets() {
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.SESSION_SECRET;
  if (!password || !secret || secret.length < 32) {
    throw new Error("Set ADMIN_PASSWORD and SESSION_SECRET (at least 32 characters)");
  }
  return { password, secret };
}

// The password is part of the key, so changing it ends every session.
function key() {
  const { password, secret } = secrets();
  return createHmac("sha256", secret).update(`staff:${password}`).digest();
}

export function passwordMatches(input: string) {
  const hash = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(input), hash(secrets().password));
}

const DEVICE_COOKIE = "brew_known";
// Without the password in the key: a known tablet stays known after a password change.
const deviceKey = () => createHmac("sha256", secrets().secret).update("known-device").digest();

/** Id of a device that has signed in before, or null. */
export async function knownDevice() {
  const token = (await cookies()).get(DEVICE_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, deviceKey(), { algorithms: ["HS256"] });
    return payload.sub ?? null;
  } catch {
    return null;
  }
}

async function rememberDevice() {
  const token = await new SignJWT()
    .setProtectedHeader({ alg: "HS256" })
    .setSubject((await knownDevice()) ?? randomUUID())
    .setExpirationTime("365d")
    .sign(deviceKey());
  (await cookies()).set(DEVICE_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/login",
    maxAge: 365 * 24 * 60 * 60,
  });
}

export async function startStaffSession() {
  await rememberDevice();
  const token = await new SignJWT({ role: "staff" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${DAYS}d`)
    .sign(key());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: DAYS * 24 * 60 * 60,
  });
}

export async function endStaffSession() {
  (await cookies()).delete(COOKIE);
}

export async function isStaff() {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return false;
  const secret = key();
  try {
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    return payload.role === "staff";
  } catch {
    return false;
  }
}

/** Call at the top of every staff page. Layout checks alone are not enough. */
export async function requireStaff(returnTo: string) {
  if (!(await isStaff())) redirect(`/login?next=${encodeURIComponent(returnTo)}`);
}
