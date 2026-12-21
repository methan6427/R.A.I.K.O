import jwt from "jsonwebtoken";

export interface JwtPayload {
  userId: string;
  email: string;
  isAdmin: boolean;
}

/** 30 days in seconds. The apps trade a sign-in for a new one long before (POST /auth/refresh). */
const JWT_EXPIRY = 30 * 24 * 60 * 60;

function getSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET environment variable is not set");
  return secret;
}

export function generateJWT(userId: string, email: string, isAdmin: boolean): string {
  return jwt.sign({ sub: userId, email, isAdmin }, getSecret(), { algorithm: "HS256", expiresIn: JWT_EXPIRY });
}

export function verifyJWT(token: string): JwtPayload | null {
  try {
    const decoded = jwt.verify(token, getSecret(), { algorithms: ["HS256"] }) as jwt.JwtPayload;
    if (typeof decoded["sub"] !== "string" || decoded["sub"].length === 0) return null;
    return {
      userId: decoded["sub"],
      email: decoded["email"] as string,
      isAdmin: Boolean(decoded["isAdmin"]),
    };
  } catch {
    return null;
  }
}
