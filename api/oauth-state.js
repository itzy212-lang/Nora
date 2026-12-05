// api/oauth-state.js  GET (signed in) -> { state }  for the Microsoft connect flow (see api/lib/oauth-state.js)
import './lib/log-guard.js';
import { withUser } from './lib/api-auth.js';
import { signOAuthState } from './lib/oauth-state.js';

async function handler(req, res, auth) {
  // The identity is the signed-in user's own login email (what the Microsoft token row has always been keyed on).
  // ?purpose=calendar issues a state that only the Google calendar-only connection accepts (it carries the user id, not the email).
  if (req.query?.purpose === 'calendar') return res.status(200).json({ state: signOAuthState(`calendar:${auth.userId}`) });
  return res.status(200).json({ state: signOAuthState(auth.email || auth.userId) });
}
export default withUser(handler);
