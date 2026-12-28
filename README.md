# Folio portfolio tracker

A portfolio dashboard starter with a React/Vite frontend, Node/Express REST API, and optional PostgreSQL persistence.

## Run locally

1. Install Node.js 20 or newer and PostgreSQL.
2. Run `npm install`.
3. Copy `.env.example` to `.env` and set `DATABASE_URL` for your Postgres database. PostgreSQL is required for accounts and persistent portfolios.
4. Run `npm run dev` and open the Vite URL printed in the terminal. The API listens on port 4000.

Tables are created automatically on server startup. On first signup, the new account adopts any existing pre-login holdings. Later accounts start with an empty portfolio. Holdings are scoped to their owner in PostgreSQL.

## Accounts

Create an account or sign in from the Folio login page. Passwords are stored as scrypt hashes, and sign-in uses an HttpOnly, SameSite session cookie. Keep PostgreSQL enabled to preserve accounts and portfolio data.

Google sign-in uses the server-side OAuth authorization-code flow and requests only `openid`, `email`, and `profile`. Create a Web application OAuth client in Google Cloud Console, then set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, and `APP_URL` in `.env`. For local development, authorize `http://localhost:5173` as a JavaScript origin and `http://localhost:4000/api/auth/google/callback` as a redirect URI. In production, use your HTTPS site origin and matching callback URI, then restart the API. Keep the client secret out of frontend code and source control.

## REST API

- `GET /api/health` — server, database, and quote mode
- `POST /api/auth/register` — create an account
- `POST /api/auth/login` — sign in
- `GET /api/auth/google` and `GET /api/auth/google/callback` — Google OAuth sign-in
- `GET /api/auth/me` — current account
- `POST /api/auth/logout` — end the current session
- `GET /api/assets` — signed-in user's holdings enriched with quote fields
- `POST /api/assets` — create a holding for the signed-in user (`symbol`, `name`, `asset_type`, `units`, `average_cost`, optional `currency`)
- `DELETE /api/assets/:id` — delete one of the signed-in user's holdings
- `GET /api/summary` — signed-in user's portfolio value, invested amount, returns, daily change, and dividends
- `GET /api/history` — signed-in user's dashboard chart series
- `GET /api/dividends` — signed-in user's income records

## Market data

For Indian equities, set `UPSTOX_ANALYTICS_TOKEN` in the ignored local `.env` file. Upstox's Analytics Token is read-only, valid for one year, and can call market quote endpoints. The adapter resolves each symbol against Upstox's instrument search before requesting its LTP. Symbols default to NSE; append `.BSE` or `.NSE` to select an exchange. Never put the token in frontend code or chat. Alpha Vantage remains as a fallback when no Upstox token is configured. Its default global quotes are end-of-day, so unsupported symbols show as unavailable instead of using a demo price. Mutual funds, physical gold, and crypto may still need separate providers. Demo chart history remains illustrative until a real historical series endpoint is connected.

Dividend records are demo values when running without PostgreSQL. With PostgreSQL, add records to `dividends`; the included schema links each payment to a holding.
