# Put Shuttle Storm online (free)

Until you do this, the app works in **local mode**: each browser keeps its own data. These steps make one shared, live player list that anyone can register on.

How it works once set up:
- **Anyone with the link** can register as a player, and can see the live queue, courts and rankings.
- **Only you (the organizer)** sign in to start sessions, run the queue and record results.

## 1. Create the database (about 5 minutes)
1. Go to https://console.firebase.google.com and click **Add project** (skip Google Analytics).
2. **Build → Firestore Database → Create database.** Choose any location, then **Start in production mode**.
3. **Build → Authentication → Get started → Email/Password → Enable → Save.**
4. In Authentication, open the **Users** tab and **Add user**: your organizer email and a password. Remember them.
5. In Firestore, open the **Rules** tab. Paste the contents of `firestore.rules`, change `ORGANIZER_EMAIL@example.com` to the email from step 4, then **Publish**.
6. **Project settings (gear icon) → Your apps → the web icon `</>`.** Register an app and copy the `firebaseConfig` values it shows.
7. Open `firebase-config.js` and replace the `PASTE_...` values with yours.

## 2. Put the site online
Pick one:
- **Netlify Drop (easiest):** go to https://app.netlify.com/drop and drag the whole project folder onto it. You get a public link right away.
- **GitHub Pages:** upload the files to your repo, then Settings → Pages → Deploy from branch `main`.
- **Firebase Hosting:** `npm i -g firebase-tools`, then `firebase login`, `firebase init hosting` (public folder `.`), `firebase deploy`.

Then add your site's address in Firebase: **Authentication → Settings → Authorized domains → Add domain.**

## 3. Use it
- Share the link. Players register on the **Players** tab.
- You tap **Organizer sign-in** (top right), then run the queue and record matches.

## Things to know
- The `apiKey` in the config is not a secret. The security comes from `firestore.rules`, so do publish them.
- Registration has no login, so someone could add a fake name. You can remove players (only ones with no recorded matches) when signed in.
- The free Firebase plan is plenty for a club.
