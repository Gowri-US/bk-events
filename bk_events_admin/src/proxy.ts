import { NextResponse, type NextRequest } from "next/server";

/**
 * Optimistic gate only (real checks happen in the API): without the CSRF cookie there is no admin
 * session to refresh, so send the user to sign in. The cookie lives as long as the refresh token.
 */
export function proxy(request: NextRequest) {
  if (!request.cookies.has("bk_csrf")) {
    const url = new URL("/login", request.url);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!login|api/|_next/|favicon.ico|.*\.svg$).*)"],
};
