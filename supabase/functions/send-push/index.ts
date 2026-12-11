const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

interface PushRequestBody {
  recipientPhones?: string[];
  recipientPhone?: string;
  publicGroupSession?: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
}

interface FcmErrorResponse {
  error?: {
    status?: string;
    details?: Array<{ '@type'?: string; errorCode?: string }>;
  };
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getFirebaseAccessToken(serviceAccount: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: serviceAccount.client_email,
      sub: serviceAccount.client_email,
      aud: 'https://oauth2.googleapis.com/token',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      iat: now,
      exp: now + 3600,
    }),
  );

  const signingInput = `${header}.${payload}`;
  const keyBuffer = pemToArrayBuffer(serviceAccount.private_key);
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    keyBuffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );

  const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Failed to obtain Google OAuth2 token: ${tokenRes.status} ${errText}`);
  }

  const tokenData = await tokenRes.json();
  if (!tokenData.access_token) {
    throw new Error('Google OAuth2 response missing access_token');
  }
  return tokenData.access_token as string;
}

function stringifyDataPayload(data: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!data || typeof data !== 'object') return out;
  for (const [k, v] of Object.entries(data)) {
    if (k !== 'from' && v !== undefined && v !== null) {
      out[k] = typeof v === 'string' ? v : JSON.stringify(v);
    }
  }
  // Older callers still send the reserved FCM key in the function request.
  if (out.type === 'incoming_call' && !out.callerPhone && typeof data.from === 'string') {
    out.callerPhone = data.from;
  }
  return out;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const serviceAccountRaw = Deno.env.get('FIREBASE_SERVICE_ACCOUNT');
    if (!serviceAccountRaw) {
      return new Response(JSON.stringify({ error: 'Missing FIREBASE_SERVICE_ACCOUNT secret' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const serviceAccount = JSON.parse(serviceAccountRaw) as ServiceAccount;
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseKey) {
      return new Response(JSON.stringify({ error: 'Missing Supabase environment variables' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const reqBody = (await req.json()) as PushRequestBody;
    const rawPhones = Array.isArray(reqBody.recipientPhones)
      ? reqBody.recipientPhones
      : reqBody.recipientPhone
        ? [reqBody.recipientPhone]
        : [];
    const phones = [...new Set(rawPhones.map((p) => String(p || '').trim()).filter(Boolean))];

    if (!reqBody.publicGroupSession && !phones.length) {
      return new Response(JSON.stringify({ sent: 0, message: 'No recipient phones provided' }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const authHeaders = { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` };
    let recipientTokens: Array<string | null | undefined>;
    if (reqBody.publicGroupSession) {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/messenger_public_push_tokens`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_session: reqBody.publicGroupSession }),
      });
      if (!response.ok) {
        return new Response(JSON.stringify({ error: 'Could not authorize public group push' }), {
          status: response.status < 500 ? 401 : 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      recipientTokens = await response.json();
    } else {
      const inList = phones.map((p) => `"${p.replace(/"/g, '')}"`).join(',');
      const membersUrl = `${supabaseUrl}/rest/v1/members?select=fcm_token&phone=in.(${encodeURIComponent(inList)})`;
      const response = await fetch(membersUrl, { headers: authHeaders });
      if (!response.ok) {
        return new Response(JSON.stringify({ error: 'Could not fetch recipient tokens' }), {
          status: 500,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const rows = (await response.json()) as Array<{ fcm_token?: string | null }>;
      recipientTokens = rows.map(row => row.fcm_token);
    }
    const tokens = [...new Set(recipientTokens.map(token => String(token || '').trim()).filter(Boolean))];

    if (!tokens.length) {
      return new Response(JSON.stringify({ sent: 0, message: 'No FCM tokens found for recipients' }), {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const accessToken = await getFirebaseAccessToken(serviceAccount);
    const fcmEndpoint = `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`;
    const title = String(reqBody.title || 'تواصل');
    const body = String(reqBody.body || '');
    const dataPayload = stringifyDataPayload(reqBody.data);

    const results = await Promise.all(
      tokens.map(async (token) => {
        const res = await fetch(fcmEndpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              notification: { title, body },
              data: dataPayload,
              android: {
                priority: 'HIGH',
                notification: {
                  sound: 'default',
                  channel_id: 'default',
                },
              },
            },
          }),
        });

        if (res.ok) return { ok: true, status: res.status };

        const fcmResponse = (await res.json().catch(() => null)) as FcmErrorResponse | null;
        const error = fcmResponse?.error;
        const detail = Array.isArray(error?.details) ? error.details.find(
          (entry) => entry?.['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
        ) : undefined;
        const code = detail?.errorCode ?? error?.status;
        const errorCode = typeof code === 'string' && /^[A-Z_]+$/.test(code) ? code : 'UNKNOWN';
        console.warn('[send-push] FCM rejected notification', { status: res.status, errorCode });
        return { ok: false, status: res.status, errorCode };
      }),
    );

    const sent = results.filter((r) => r.ok).length;
    const failed = results.length - sent;

    return new Response(JSON.stringify({ sent, failed, results }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected error';
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
