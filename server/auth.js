import express from 'express';
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { pool } from './db.js';

const router = express.Router();
const scrypt = promisify(scryptCallback);
const SESSION_COOKIE = 'folio_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const attempts = new Map();

function dbRequired(_req, res, next) {
  if (!pool) return res.status(503).json({ error: 'Account login requires PostgreSQL to be configured.' });
  next();
}

function rateLimit(req, res, next) {
  const key = `${req.ip}:${req.path}`;
  const now = Date.now();
  const state = attempts.get(key);
  if (!state || now - state.startedAt >= 15 * 60 * 1000) {
    attempts.set(key, { startedAt: now, count: 1 });
    return next();
  }
  if (state.count >= 12) return res.status(429).json({ error: 'Too many attempts. Wait a few minutes and try again.' });
  state.count += 1;
  next();
}

function getSessionToken(req) {
  const raw = req.headers.cookie || '';
  const cookie = raw.split(';').map(part => part.trim()).find(part => part.startsWith(`${SESSION_COOKIE}=`));
  return cookie ? cookie.slice(SESSION_COOKIE.length + 1) : null;
}

function getCookie(req, name) {
  const raw = req.headers.cookie || '';
  const cookie = raw.split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : null;
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.append('Set-Cookie', `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${secure}`);
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.append('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

function appUrl() {
  return (process.env.APP_URL || 'http://localhost:5173').replace(/\/+$/, '');
}

function googleRedirectUri() {
  return process.env.GOOGLE_REDIRECT_URI || 'http://localhost:4000/api/auth/google/callback';
}

function setGoogleStateCookie(res, state) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.append('Set-Cookie', `folio_google_state=${state}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
}

function clearGoogleStateCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.append('Set-Cookie', `folio_google_state=; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=0${secure}`);
}

function googleErrorRedirect(res, error) {
  clearGoogleStateCookie(res);
  const destination = new URL(appUrl());
  destination.searchParams.set('authError', error);
  return res.redirect(destination.toString());
}

async function createSession(client, userId) {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await client.query('INSERT INTO auth_sessions(user_id, token_hash, expires_at) VALUES($1, $2, $3)', [userId, tokenHash(token), expiresAt]);
  return token;
}

export async function requireAuth(req, res, next) {
  if (!pool) return res.status(503).json({ error: 'Account login requires PostgreSQL to be configured.' });
  const token = getSessionToken(req);
  if (!token) return res.status(401).json({ error: 'Please sign in to continue.' });
  try {
    const result = await pool.query(
      'SELECT u.id, u.name, u.email FROM auth_sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > NOW()',
      [tokenHash(token)]
    );
    if (!result.rowCount) return res.status(401).json({ error: 'Your session expired. Please sign in again.' });
    req.user = result.rows[0];
    next();
  } catch (error) {
    console.error('Session lookup failed:', error.message);
    res.status(500).json({ error: 'Could not verify your session.' });
  }
}

router.post('/register', dbRequired, rateLimit, async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: 'Enter your name (2–80 characters).' });
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 10 || password.length > 128) return res.status(400).json({ error: 'Use a password between 10 and 128 characters.' });

  const salt = randomBytes(16).toString('hex');
  const passwordHash = `scrypt$${salt}$${(await scrypt(password, salt, 64)).toString('hex')}`;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const created = await client.query('INSERT INTO users(name,email,password_hash) VALUES($1,$2,$3) RETURNING id,name,email', [name, email, passwordHash]);
    const user = created.rows[0];
    await client.query("INSERT INTO app_settings(key,value) VALUES('legacy_portfolio_claimed','false') ON CONFLICT (key) DO NOTHING");
    const claim = await client.query("SELECT value FROM app_settings WHERE key='legacy_portfolio_claimed' FOR UPDATE");
    if (claim.rows[0]?.value !== 'true') {
      await client.query('UPDATE assets SET user_id=$1 WHERE user_id IS NULL', [user.id]);
      await client.query("UPDATE app_settings SET value='true' WHERE key='legacy_portfolio_claimed'");
    }
    const token = await createSession(client, user.id);
    await client.query('COMMIT');
    setSessionCookie(res, token);
    res.status(201).json({ user });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.code === '23505') return res.status(409).json({ error: 'An account with this email already exists.' });
    console.error('Account registration failed:', error.message);
    res.status(500).json({ error: 'Could not create your account.' });
  } finally {
    client.release();
  }
});

router.get('/google', dbRequired, (_req, res) => {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) return googleErrorRedirect(res, 'google_not_configured');
  const state = randomBytes(32).toString('hex');
  const authorization = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authorization.searchParams.set('client_id', GOOGLE_CLIENT_ID);
  authorization.searchParams.set('redirect_uri', googleRedirectUri());
  authorization.searchParams.set('response_type', 'code');
  authorization.searchParams.set('scope', 'openid email profile');
  authorization.searchParams.set('state', state);
  authorization.searchParams.set('prompt', 'select_account');
  setGoogleStateCookie(res, state);
  res.redirect(authorization.toString());
});

router.get('/google/callback', dbRequired, async (req, res) => {
  const { code, state, error: providerError } = req.query;
  if (providerError) return googleErrorRedirect(res, 'google_cancelled');
  const expectedState = getCookie(req, 'folio_google_state');
  if (!code || typeof code !== 'string' || !state || typeof state !== 'string' || !expectedState) return googleErrorRedirect(res, 'google_state');
  const receivedBytes = Buffer.from(state);
  const expectedBytes = Buffer.from(expectedState);
  if (receivedBytes.length !== expectedBytes.length || !timingSafeEqual(receivedBytes, expectedBytes)) return googleErrorRedirect(res, 'google_state');
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) return googleErrorRedirect(res, 'google_not_configured');

  try {
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: googleRedirectUri(),
        grant_type: 'authorization_code'
      })
    });
    const tokens = await tokenResponse.json();
    if (!tokenResponse.ok || !tokens.access_token) return googleErrorRedirect(res, 'google_failed');

    const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: 'application/json' }
    });
    const profile = await profileResponse.json();
    if (!profileResponse.ok || !profile.sub || !profile.email || profile.email_verified !== true) return googleErrorRedirect(res, 'google_failed');

    const email = String(profile.email).trim().toLowerCase();
    const subject = String(profile.sub);
    const name = String(profile.name || email.split('@')[0]).trim().slice(0, 80) || 'Folio user';
    const client = await pool.connect();
    let token;
    let user;
    try {
      await client.query('BEGIN');
      const byGoogle = await client.query('SELECT id,name,email,google_subject FROM users WHERE google_subject=$1 FOR UPDATE', [subject]);
      if (byGoogle.rowCount) {
        user = byGoogle.rows[0];
      } else {
        const byEmail = await client.query('SELECT id,name,email,google_subject FROM users WHERE email=$1 FOR UPDATE', [email]);
        if (byEmail.rowCount) {
          user = byEmail.rows[0];
          if (user.google_subject && user.google_subject !== subject) throw new Error('This email is linked to a different Google account.');
          await client.query('UPDATE users SET google_subject=$1 WHERE id=$2', [subject, user.id]);
        } else {
          const created = await client.query(
            'INSERT INTO users(name,email,google_subject) VALUES($1,$2,$3) RETURNING id,name,email,google_subject',
            [name, email, subject]
          );
          user = created.rows[0];
          await client.query("INSERT INTO app_settings(key,value) VALUES('legacy_portfolio_claimed','false') ON CONFLICT (key) DO NOTHING");
          const claim = await client.query("SELECT value FROM app_settings WHERE key='legacy_portfolio_claimed' FOR UPDATE");
          if (claim.rows[0]?.value !== 'true') {
            await client.query('UPDATE assets SET user_id=$1 WHERE user_id IS NULL', [user.id]);
            await client.query("UPDATE app_settings SET value='true' WHERE key='legacy_portfolio_claimed'");
          }
        }
      }
      token = await createSession(client, user.id);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') return googleErrorRedirect(res, 'google_account_conflict');
      if (error.message.includes('linked to a different Google account')) return googleErrorRedirect(res, 'google_account_conflict');
      throw error;
    } finally {
      client.release();
    }

    clearGoogleStateCookie(res);
    setSessionCookie(res, token);
    res.redirect(appUrl());
  } catch (error) {
    console.error('Google sign-in failed:', error.message);
    googleErrorRedirect(res, 'google_failed');
  }
});

router.post('/login', dbRequired, rateLimit, async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (email.length > 254 || password.length > 128) return res.status(401).json({ error: 'Email or password is incorrect.' });
  try {
    const result = await pool.query('SELECT id,name,email,password_hash FROM users WHERE email=$1', [email]);
    const user = result.rows[0];
    const [, salt, expectedHex] = (user?.password_hash || '').split('$');
    if (!user || !salt || !expectedHex) return res.status(401).json({ error: 'Email or password is incorrect.' });
    const actual = await scrypt(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return res.status(401).json({ error: 'Email or password is incorrect.' });

    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await pool.query('INSERT INTO auth_sessions(user_id,token_hash,expires_at) VALUES($1,$2,$3)', [user.id, tokenHash(token), expiresAt]);
    setSessionCookie(res, token);
    res.json({ user: { id: user.id, name: user.name, email: user.email } });
  } catch (error) {
    console.error('Sign-in failed:', error.message);
    res.status(500).json({ error: 'Could not sign in right now.' });
  }
});

router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

router.post('/logout', dbRequired, async (req, res) => {
  const token = getSessionToken(req);
  try {
    if (token) await pool.query('DELETE FROM auth_sessions WHERE token_hash=$1', [tokenHash(token)]);
    clearSessionCookie(res);
    res.json({ loggedOut: true });
  } catch (error) {
    console.error('Sign-out failed:', error.message);
    res.status(500).json({ error: 'Could not sign out right now.' });
  }
});

export default router;
