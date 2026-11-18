// Cookie-presence gate. Lightweight: does not decrypt the session here
// (decryption happens in the protected layout). Edge-runtime safe.
import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/auth/session';

const PUBLIC = new Set(['/login', '/setup']);

/** Public storefront routes (customer-facing, no session). */
function isStorefrontPath(path: string): boolean {
  return path === '/s' || path.startsWith('/s/');
}

function appHostname(): string {
  try {
    return new URL(process.env.APP_URL ?? 'http://localhost:3000').hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;

  // Storefronts are public: customers never sign in to shop.
  if (isStorefrontPath(path)) return NextResponse.next();

  // Custom storefront domains are configured per store. A request on a host
  // other than the app's own is rewritten to the domain resolver, which only
  // serves a storefront whose domain is verified and live.
  const hostname = (req.headers.get('host') ?? '').split(':')[0]?.toLowerCase() ?? '';
  const canonical = appHostname();
  const isIpAddress = /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
  if (
    path === '/' &&
    hostname &&
    canonical &&
    hostname !== canonical &&
    hostname !== 'localhost' &&
    !isIpAddress
  ) {
    const url = req.nextUrl.clone();
    url.pathname = '/s/by-domain';
    return NextResponse.rewrite(url);
  }

  // root index redirects itself based on session state — let it through.
  if (path === '/' || PUBLIC.has(path)) return NextResponse.next();

  const hasCookie = req.cookies.get(SESSION_COOKIE)?.value;
  if (!hasCookie) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', path);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

// Apply to everything EXCEPT api, static files, and Next internals.
export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)'],
};
