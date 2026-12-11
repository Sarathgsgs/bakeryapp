# White-Label Cake Delivery PWA

Commercial-ready, installable Progressive Web App (PWA) for custom cake ordering with Razorpay/Test UPI advance checkout, live Socket.IO order tracking, and a full self-service Bakery Owner console.

## Onboarding a New Bakery Client

To customize for a new client without rewriting application code:

1. **Client Brand Defaults (`client.config.json`):** Update `storeName`, `shortName`, `tagline`, `orderPrefix`, `defaultCity`, `defaultPincode`, `accentColor`, `openHours`, `supportPhone`, and `supportWhatsapp` (plus replace `public/` icons for the client logo).
2. **Environment Variables (`.env`):**
   - `DATABASE_URL` — PostgreSQL connection string (tables, indexes, and initial menu auto-initialize on first request).
   - `OWNER_EMAILS` — Comma-separated owner Google emails.
   - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` — Leave blank (or set `PAYMENT_MODE=test`) for built-in **Test UPI Advance Checkout** during owner testing; populate with `rzp_test_*` or `rzp_live_*` to activate live Razorpay Checkout & raw-body webhooks (`/api/payments/webhook/razorpay`).
3. **Live Owner Customization (No Redeploy Needed):** Sign in as owner and open **Owner Mode** to manage cakes, weight options, categories, promo coupons, offer banners, delivery slots, slot capacity, accent color, and shop name live.

## Run Locally

```bash
npm install
cp .env.example .env
npm run dev
```

Run checks & unit tests:

```bash
npm run lint
npm test
npm run build
```

## Deploy to Production (Render / Railway)

1. Push the repository to GitHub (`.env*` is git-ignored).
2. Create a PostgreSQL database (Neon, Supabase, or Render Postgres) and copy `DATABASE_URL`.
3. Deploy as a Node Web Service:
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
   - **Env Vars:** `NODE_ENV=production`, `DATABASE_URL`, `OWNER_EMAILS`, and optional `RAZORPAY_*`.
4. Add your deployed domain under **Firebase Console → Authentication → Settings → Authorized domains** so Google Sign-In works.
5. Open the HTTPS URL on Android Chrome, Desktop Chrome/Edge, or iOS Safari and use **Install App** (or Safari **Share → Add to Home Screen**) to install on devices.
