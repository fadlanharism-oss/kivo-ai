import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

const CANVA_TOKEN_URL = "https://api.canva.com/rest/v1/oauth/token";
const CANVA_PROFILE_URL = "https://api.canva.com/rest/v1/users/me/profile";

interface EncryptedOAuthState {
  u: string; // userId
  v: string; // codeVerifier
  r: string; // returnTo path
  o: string; // returnOrigin (misal http://localhost:3000)
  exp: number;
}

export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
  const code = reqUrl.searchParams.get("code");
  const rawState = reqUrl.searchParams.get("state");
  const oauthErr = reqUrl.searchParams.get("error");
  const oauthErrDesc = reqUrl.searchParams.get("error_description");

  let statePayload: EncryptedOAuthState | null = null;
  if (rawState) {
    try {
      const parsed = JSON.parse(decryptSecret(rawState)) as EncryptedOAuthState;
      if (parsed.u && parsed.v && parsed.exp > Date.now()) {
        statePayload = parsed;
      }
    } catch {
      statePayload = null;
    }
  }

  const returnOrigin = statePayload?.o || reqUrl.origin;
  const returnTo = statePayload?.r || "/dashboard";

  if (oauthErr) {
    const msg = oauthErrDesc ? `${oauthErr}: ${oauthErrDesc}` : oauthErr;
    return NextResponse.redirect(
      `${returnOrigin}${returnTo}?canva_error=${encodeURIComponent(msg)}`
    );
  }

  if (!code || !statePayload) {
    return NextResponse.redirect(
      `${returnOrigin}${returnTo}?canva_error=invalid_or_expired_oauth_state`
    );
  }

  const clientId = process.env.CANVA_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.CANVA_CLIENT_SECRET?.trim() || "";
  const redirectUri =
    process.env.CANVA_REDIRECT_URI?.trim() ||
    "http://127.0.0.1:3000/api/canva/callback";

  const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

  const tokenRes = await fetch(CANVA_TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: statePayload.v,
      redirect_uri: redirectUri,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    console.error("[canva/callback] token exchange failed:", errText);
    return NextResponse.redirect(
      `${returnOrigin}${returnTo}?canva_error=${encodeURIComponent(`token_exchange_failed (${tokenRes.status}): ${errText.slice(0, 140)}`)}`
    );
  }

  const tokenData = (await tokenRes.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };

  let displayName: string | null = null;
  try {
    const profRes = await fetch(CANVA_PROFILE_URL, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (profRes.ok) {
      const profJson = (await profRes.json()) as {
        profile?: { display_name?: string };
      };
      displayName = profJson.profile?.display_name ?? null;
    }
  } catch {
    // Opsional
  }

  const expiresAt = new Date(
    Date.now() + (tokenData.expires_in ?? 14400) * 1000
  ).toISOString();

  const admin = createSupabaseAdminClient();
  const { error: upsertErr } = await admin.from("canva_connections").upsert(
    {
      user_id: statePayload.u,
      display_name: displayName,
      access_token_encrypted: encryptSecret(tokenData.access_token),
      refresh_token_encrypted: tokenData.refresh_token
        ? encryptSecret(tokenData.refresh_token)
        : null,
      scope: tokenData.scope ?? null,
      expires_at: expiresAt,
    },
    { onConflict: "user_id" }
  );

  if (upsertErr) {
    console.error("[canva/callback] db upsert failed:", upsertErr);
    return NextResponse.redirect(
      `${returnOrigin}${returnTo}?canva_error=${encodeURIComponent(`db_save_failed: ${upsertErr.message}`)}`
    );
  }

  return NextResponse.redirect(`${returnOrigin}${returnTo}?canva=connected`);
}
