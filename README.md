<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://github.com/user-attachments/assets/0aa67016-6eaf-458a-adb2-6e31a0763ed6" />
</div>

# AURAX-2026 App

This app is now wired for:
- Firebase Hosting deployment
- Cloud Firestore for `events` and `registrations`
- LocalStorage fallback when Firebase env vars are missing

## Prerequisites

- Node.js
- Firebase CLI (`firebase --version`)

## 1) Install dependencies

```bash
npm install
```

## 2) Configure environment variables

Copy values into `.env.local` from Firebase project settings:

```bash
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
```

An example template exists in `.env.example`.

## 3) Link this folder to your Firebase project

Your CLI session currently needs re-auth. Run:

```bash
firebase login --reauth
```

Then link the project:

```bash
firebase use --add
```

Or set `.firebaserc` manually by replacing `your-firebase-project-id`.

## 4) Run locally

```bash
npm run dev
```

If Firebase vars are missing, the app will continue with localStorage only.

## Admin authentication

Admin panel now uses Firebase Authentication + custom claim authorization.

1. In Firebase Console, open `Authentication` > `Sign-in method` and enable `Email/Password`.
2. Create at least one admin user in `Authentication` > `Users`.
3. Verify that admin user's email address is marked as verified in Firebase Authentication.
4. Set custom claim `admin=true` using the included script:

```bash
npm run admin:grant -- admin@example.com /absolute/path/serviceAccountKey.json
```

Verify access status:

```bash
npm run admin:check -- admin@example.com /absolute/path/serviceAccountKey.json
```

If `firebase-admin` is missing, install once:

```bash
npm install -D firebase-admin
```

5. If email is not verified yet, open `/?page=admin-login` and use `Verify Email` with the same credentials.
6. After claim + email verification, sign out/sign in again (or wait for token refresh).
7. Login from:

```text
/?page=admin-login
```

## 5) Deploy

Hosting only:

```bash
npm run deploy
```

Hosting + Firestore rules/indexes:

```bash
npm run deploy:all
```

## Important security note

Current `firestore.rules` enforce admin-only writes for events and admin-only access to registration admin data. Public registration create is still enabled (for open events) by design.
