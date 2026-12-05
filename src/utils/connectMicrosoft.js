// Starts the Outlook (Microsoft) connection in a pop-up. Shared by Settings > Email and Settings > Integrations (calendar).
// Same for every user: the signed, short-lived state ties the connection to the signed-in user.
export async function startMicrosoftConnect() {
  const clientId = import.meta.env.VITE_MS_CLIENT_ID || '';
  if (!clientId) {
    alert('Microsoft client ID not configured. Contact your administrator.');
    return;
  }
  // Open the window straight away (browsers block pop-ups opened after a wait), then point it at Microsoft once
  // the server has issued a signed, short-lived "state" for this signed-in user (api/oauth-state.js).
  const win = window.open('about:blank', 'ms-oauth', 'width=520,height=680');
  try {
    const r = await fetch('/api/oauth-state');
    const { state: signed } = await r.json();
    if (!r.ok || !signed) throw new Error('state');
    const redirectUri = encodeURIComponent(`${window.location.origin}/api/microsoft-oauth-callback`);
    const scope = encodeURIComponent('https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/Files.ReadWrite https://graph.microsoft.com/Calendars.ReadWrite https://graph.microsoft.com/User.Read offline_access');
    const authUrl = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=${clientId}&response_type=code&redirect_uri=${redirectUri}&scope=${scope}&state=${encodeURIComponent(signed)}`;
    if (win) win.location.href = authUrl; else window.location.href = authUrl;
  } catch {
    if (win) win.close();
    alert('Could not start the Microsoft connection. Please sign in again and retry.');
  }
}
