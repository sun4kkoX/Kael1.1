import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = new Set([
  "/",
  "/login",
  "/update-password",
  "/api/auth/login",
]);

function isPublicPath(pathname: string): boolean {
  return (
    PUBLIC_PATHS.has(pathname) ||
    pathname.startsWith("/auth/callback/")
  );
}

export async function updateSession(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  const isApiRoute = pathname.startsWith("/api/");
  const isAdminPage =
    pathname === "/admin" ||
    pathname.startsWith("/admin/");

  // Visual workspace pages remain public. Public auth callbacks also bypass
  // the session lookup so the login route can report configuration failures
  // itself instead of being blocked by a duplicate Supabase client request.
  if (!isApiRoute && !isAdminPage) {
    return NextResponse.next({ request });
  }

  if (isPublicPath(pathname) && !isAdminPage) {
    return NextResponse.next({ request });
  }

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });

          supabaseResponse = NextResponse.next({ request });

          cookiesToSet.forEach(({ name, value, options }) => {
            supabaseResponse.cookies.set(name, value, options);
          });

          Object.entries(headers).forEach(([key, value]) => {
            supabaseResponse.headers.set(key, value);
          });
        },
      },
    }
  );

  // Validate the JWT before an API or administrator page can proceed.
  const { data, error } = await supabase.auth.getClaims();
  const isAuthenticated = !error && Boolean(data?.claims?.sub);
  const isAdminPath =
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname === "/api/admin" ||
    pathname.startsWith("/api/admin/");

  if (!isAuthenticated && !isPublicPath(pathname)) {
    return NextResponse.json(
      { detail: "Autenticação necessária." },
      {
        status: 401,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  }

  if (isAuthenticated && isAdminPath) {
    // A valid session is not an administrator. The private allowlist must
    // explicitly approve the caller; any RPC error denies access.
    const { data: isPlatformAdmin, error: adminCheckError } =
      await supabase.rpc("is_platform_admin");

    if (adminCheckError || isPlatformAdmin !== true) {
      if (isApiRoute) {
        return NextResponse.json(
          { detail: "Acesso restrito." },
          {
            status: 403,
            headers: {
              "Cache-Control": "no-store, max-age=0",
            },
          }
        );
      }

      const homeUrl = request.nextUrl.clone();
      homeUrl.pathname = "/";
      homeUrl.search = "";
      return NextResponse.redirect(homeUrl);
    }
  }

  return supabaseResponse;
}
