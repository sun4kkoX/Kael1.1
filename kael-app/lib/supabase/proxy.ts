import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = new Set([
  "/",
  "/login",
  "/update-password",
]);

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.has(pathname);
}

export async function updateSession(request: NextRequest) {
  // The temporary home is static and public. It does not access tenant data.
  // Skip Supabase initialization here so a login-provider outage cannot hide it.
  if (request.nextUrl.pathname === "/") {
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

  // Verify the JWT signature/claims before allowing access to app routes.
  // Sensitive APIs also re-check authorization next to the data source.
  const { data, error } = await supabase.auth.getClaims();
  const isAuthenticated = !error && Boolean(data?.claims?.sub);
  const pathname = request.nextUrl.pathname;
  const isAdminPath =
    pathname === "/admin" ||
    pathname.startsWith("/admin/") ||
    pathname === "/api/admin" ||
    pathname.startsWith("/api/admin/");

  if (!isAuthenticated && !isPublicPath(pathname)) {
    if (pathname.startsWith("/api/")) {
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

    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/";
    loginUrl.search = "";

    return NextResponse.redirect(loginUrl);
  }

  if (isAuthenticated && isAdminPath) {
    // A valid session is not an administrator. The private allowlist must
    // explicitly approve the caller; any RPC error denies access.
    const { data: isPlatformAdmin, error: adminCheckError } =
      await supabase.rpc("is_platform_admin");

    if (adminCheckError || isPlatformAdmin !== true) {
      if (pathname.startsWith("/api/")) {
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
