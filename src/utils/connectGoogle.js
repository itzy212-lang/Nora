// Starts the Google connection (Gmail, Drive and Calendar share one connection). Same for every user.
export async function startGoogleConnect({ calendarOnly = false } = {}) {
  const clientId = import.meta.env.VITE_GOOGLE_OAUTH_CLIENT_ID;
  if (!clientId) {
    alert('VITE_GOOGLE_OAUTH_CLIENT_ID is not set in this build. Check Vercel env vars are set for Production and redeploy.');
    return;
  }
  const callbackUri = `${window.location.origin}/api/google-callback`;

  const googleAuthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  googleAuthUrl.searchParams.append('client_id', clientId);
  googleAuthUrl.searchParams.append('redirect_uri', callbackUri);
  googleAuthUrl.searchParams.append('response_type', 'code');
  // Fixed 2026-09-17, on request: added gmail.send so this
  // connection can actually send mail, not just read it — sending
  // was never built before tonight, only sync. Existing connections
  // need to reconnect for this wider scope to take effect; Google
  // doesn't retroactively grant a new scope to an already-issued
  // refresh token.
  googleAuthUrl.searchParams.append('scope', 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/calendar');
  googleAuthUrl.searchParams.append('access_type', 'offline');
  googleAuthUrl.searchParams.append('prompt', 'consent');
  if (calendarOnly) {
    // Connect Google for the calendar only: the server signs a short-lived state for this signed-in user, and the
    // callback then leaves the email and storage providers alone.
    try {
      const r = await fetch('/api/oauth-state?purpose=calendar');
      const { state } = await r.json();
      if (!r.ok || !state) throw new Error('state');
      googleAuthUrl.searchParams.append('state', state);
    } catch {
      alert('Could not start the Google connection. Please sign in again and retry.');
      return;
    }
  }

  window.location.href = googleAuthUrl.toString();
}
