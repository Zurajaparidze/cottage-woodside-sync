import { getIronSession, type IronSession } from "iron-session";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";

export interface SessionData {
  userId?: string;
  email?: string;
}

const options = {
  password: env.AUTH_SECRET,
  cookieName: "woodside_session",
  cookieOptions: {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  },
};

export async function getSession(): Promise<IronSession<SessionData>> {
  return getIronSession<SessionData>(await cookies(), options);
}

/** For server components / page layouts — redirects to /login when signed out. */
export async function requirePageSession(): Promise<{ userId: string; email: string }> {
  const s = await getSession();
  if (!s.userId) redirect("/login");
  return { userId: s.userId, email: s.email ?? "" };
}

/** For route handlers — returns a 401 response when signed out. */
export async function requireApiUser(): Promise<{ userId: string } | NextResponse> {
  const s = await getSession();
  if (!s.userId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return { userId: s.userId };
}

export function isAuthFailure(x: { userId: string } | NextResponse): x is NextResponse {
  return x instanceof NextResponse;
}
