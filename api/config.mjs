const headers = {
  'Cache-Control': 'no-store',
};

export default {
  fetch(request) {
    if (request.method !== 'GET') {
      return Response.json({ error: 'Method not allowed' }, {
        status: 405,
        headers: { ...headers, Allow: 'GET' },
      });
    }

    const configuredUrl = process.env.SUPABASE_URL?.trim() || '';
    const supabaseUrl = URL.canParse(configuredUrl) ? new URL(configuredUrl) : null;
    const supabasePublishableKey = process.env.SUPABASE_PUBLISHABLE_KEY?.trim() || '';
    if (supabaseUrl?.protocol !== 'https:' || supabaseUrl.username || supabaseUrl.password ||
        supabaseUrl.pathname !== '/' || supabaseUrl.search || supabaseUrl.hash ||
        !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(supabasePublishableKey)) {
      return Response.json({ error: 'Supabase public configuration is unavailable' }, {
        status: 503,
        headers,
      });
    }

    return Response.json({ supabaseUrl: supabaseUrl.origin, supabasePublishableKey }, { headers });
  },
};
