// BioCell-AR | Vercel server-side username login
// Required: biocell_lookup_login and biocell_login_allow RPCs.
// Store ALL keys in Vercel Environment Variables, never in HTML.
const { createHmac } = require('node:crypto');
const { isIP } = require('node:net');

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const send = (status, body) => res.status(status).json(body);
  const begun = Date.now();
  const invalid = async () => {
    await new Promise(resolve => setTimeout(resolve, Math.max(0, 500 - (Date.now() - begun))));
    return send(401, { error: 'invalid_credentials' });
  };

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(405, { error: 'method_not_allowed' });
  }
  if (req.headers.origin !== 'https://biocell-ar.vercel.app') {
    return send(403, { error: 'forbidden' });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    return send(415, { error: 'unsupported_media_type' });
  }
  let body = req.body;
  try {
    if (typeof body === 'string') {
      if (Buffer.byteLength(body) > 4096) return send(400, { error: 'invalid_request' });
      body = JSON.parse(body);
    }
  } catch {
    return send(400, { error: 'invalid_request' });
  }
  if (!body || typeof body.username !== 'string' || typeof body.password !== 'string') {
    return send(400, { error: 'invalid_request' });
  }
  const username = body.username.trim();
  const password = body.password;
  if (!username || Buffer.byteLength(username) > 512 || username.includes('@') ||
      !password || Buffer.byteLength(password) > 1024) {
    return send(400, { error: 'invalid_request' });
  }

  const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY;
  const secret = process.env.SUPABASE_SECRET_KEY;
  const unavailable = () => send(503, { error: 'service_unavailable' });
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url) || !publicKey || !secret) {
    return unavailable();
  }
  // Vercel supplies this header. Do not trust arbitrary client-supplied IPs.
  const ip = req.headers['x-vercel-forwarded-for'];
  if (typeof ip !== 'string' || !isIP(ip.trim())) return unavailable();
  const hash = value => createHmac('sha256', secret).update(value).digest('hex');
  const rpc = (name, args) => fetch(url + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers: { apikey: secret, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
    redirect: 'error',
    signal: AbortSignal.timeout(8000)
  });

  try {
    // Durable server-side rate limit. Fail closed if the RPC is unavailable.
    const allowedResponse = await rpc('biocell_login_allow', {
      p_ip_key: hash('ip:' + ip.trim()),
      p_login_key: hash('pair:' + ip.trim() + '\n' + username.toLowerCase().replace(/\s+/g, ''))
    });
    if (!allowedResponse.ok) return unavailable();
    const allowed = await allowedResponse.json();
    if (allowed === false) {
      return send(429, { error: 'try_again_later' });
    }
    if (allowed !== true) return unavailable();

    const lookup = await rpc('biocell_lookup_login', { p_username: username });
    if (!lookup.ok) return unavailable();
    const rows = await lookup.json();
    if (!Array.isArray(rows)) return unavailable();
    if (rows.length !== 1 || !rows[0].login_email || !rows[0].account_id) {
      return await invalid();
    }

    // Only Supabase Auth checks the password; this endpoint never stores it.
    const auth = await fetch(url + '/auth/v1/token?grant_type=password', {
      method: 'POST',
      headers: { apikey: publicKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: rows[0].login_email, password }),
      redirect: 'error',
      signal: AbortSignal.timeout(8000)
    });
    if (auth.status === 429) return send(429, { error: 'try_again_later' });
    if ([400, 401, 403].includes(auth.status)) return await invalid();
    if (!auth.ok) return unavailable();

    const data = await auth.json();
    if (data.user?.id !== rows[0].account_id ||
        typeof data.access_token !== 'string' ||
        typeof data.refresh_token !== 'string' ||
        !data.access_token || !data.refresh_token) {
      return unavailable();
    }
    // Return only the session tokens to the user's own browser.
    return send(200, {
      access_token: data.access_token,
      refresh_token: data.refresh_token
    });
  } catch {
    // Do not log passwords, secret keys, emails or tokens.
    return unavailable();
  }
};
