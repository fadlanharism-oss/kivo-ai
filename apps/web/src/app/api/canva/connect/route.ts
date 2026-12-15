import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { encryptSecret } from "@/lib/crypto";

const CANVA_AUTH_URL = "https://www.canva.com/api/oauth/authorize";

const CANVA_SCOPES = [
  "design:content:read",
  "design:content:write",
  "design:meta:read",
  "asset:read",
  "asset:write",
  "brandtemplate:meta:read",
  "profile:read",
].join(" ");

export async function GET(request: Request) {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.redirect(new URL("/login", request.url));
  }

  const clientId = process.env.CANVA_CLIENT_ID?.trim();
  const redirectUri =
    process.env.CANVA_REDIRECT_URI?.trim() ||
    "http://127.0.0.1:3000/api/canva/callback";

  if (!clientId) {
    return NextResponse.redirect(
      new URL("/dashboard?canva_error=missing_env", request.url)
    );
  }

  const reqUrl = new URL(request.url);
  const returnTo = reqUrl.searchParams.get("returnTo") || "/dashboard";
  const returnOrigin = reqUrl.origin; // misal http://localhost:3000

  // PKCE S256 (wajib untuk Canva OAuth 2.0)
  const codeVerifier = crypto.randomBytes(64).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier)
    .digest("base64url");

  // Enkripsi state (AES-256-GCM, tamper-proof & kedaluwarsa 10 menit)
  // agar tetap mulus meski user membuka localhost:3000 sedangkan callback Canva di 127.0.0.1:3000
  const state = encryptSecret(
    JSON.stringify({
      u: user.id,
      v: codeVerifier,
      r: returnTo.startsWith("/") ? returnTo : "/dashboard",
      o: returnOrigin,
      exp: Date.now() + 10 * 60 * 1000,
    })
  );

  const authParams = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: CANVA_SCOPES,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    state,
  });

  return NextResponse.redirect(`${CANVA_AUTH_URL}?${authParams.toString()}`);
}
