import { NextResponse, type NextRequest } from "next/server";

// HTTP basic auth over the whole site. The portal spends the GitHub token's quota on every
// load, so production refuses to serve anything until PORTAL_PASSWORD is set.
// Any user name is accepted; only the password is checked.

function same(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function password(header: string | null): string | null {
  if (!header?.startsWith("Basic ")) return null;
  try {
    const decoded = atob(header.slice(6));
    return decoded.slice(decoded.indexOf(":") + 1);
  } catch {
    return null;
  }
}

export function proxy(request: NextRequest) {
  const expected = process.env.PORTAL_PASSWORD;
  if (!expected) {
    if (process.env.NODE_ENV !== "production") return NextResponse.next();
    return new NextResponse("PORTAL_PASSWORD is not set, so the portal is locked.", { status: 503 });
  }
  const given = password(request.headers.get("authorization"));
  if (given !== null && same(given, expected)) return NextResponse.next();
  return new NextResponse("Authentication required.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="RAIKO portal", charset="UTF-8"' },
  });
}

// The tab icon is public, so browsers can fetch it without credentials.
export const config = {
  matcher: ["/((?!_next/static|_next/image|icon.svg).*)"],
};
