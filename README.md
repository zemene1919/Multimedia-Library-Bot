# Gather multimedia library

## Run locally

1. Install Node.js 18 or newer.
2. In a PowerShell terminal, set SendGrid values for your verified sender:

   ```powershell
   $env:SENDGRID_API_KEY = "your-sendgrid-api-key"
   $env:SENDGRID_FROM_EMAIL = "your-verified-sender@example.com"
   node server.js
   ```

3. Open `http://localhost:3000`. Do not open `index.html` directly; the app needs the server for email verification, uploads, and saved requests.

The app sends six-digit email codes that expire after 10 minutes. A valid SendGrid API key and verified sender address are required before users can sign in.

## Included

- Clickable book, music, and video totals, plus total storage usage.
- Optional JPG, PNG, or WEBP cover images when uploading media.
- Email OTP sign-in, with a seven-day session cookie.
- User request form for books, music, videos, and other media.
- Persistent media, collections, and requests in `data/library.json`; uploaded files are stored in `uploads/`.

This is a local prototype. Session records are held in memory and reset when the server restarts. Requester email addresses are stored in the JSON file. Before deploying publicly, add encrypted storage, a production database/session store, HTTPS, admin moderation, and appropriate access controls.
