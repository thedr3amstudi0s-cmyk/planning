# When's Everyone Free?

A group availability calendar. Everyone signs in, marks each day as **Free**, **Maybe**, or **Not free** (with an optional time note), and the calendar glows:

- 🟢 **Green** — everyone who responded is free
- 🟡 **Yellow** — at least one "maybe"
- 🔴 **Red** — at least one person is not free
- ⬛ **Gray / no glow** — nobody has responded yet

Zoom from **Year** → **Month** → **Day** to see more detail at each level.

## Files

- `index.html` — page structure
- `style.css` — all styling
- `firebase-config.js` — Firebase initialization (your project keys are already in here)
- `app.js` — all app logic (auth, calendar rendering, Firestore sync)
- `firestore.rules` — security rules to paste into the Firebase console

## One-time setup in the Firebase Console

Your config is already wired up in `firebase-config.js`, pointing at your `planning-c2a16` project. You still need to turn on two things in the [Firebase Console](https://console.firebase.google.com/):

### 1. Enable Email/Password sign-in
Go to **Build → Authentication → Sign-in method** → enable **Email/Password**.

### 2. Set up Firestore and paste in the security rules
Go to **Build → Firestore Database**. If you haven't created a database yet, create one (any region close to your group is fine, "production mode" is fine since we're providing our own rules).

Then go to the **Rules** tab and replace the contents with everything in `firestore.rules` from this project, then click **Publish**.

Without this step, the app will run but no one will be able to save or read availability — Firestore blocks all access by default.

> Note: this app only uses **Firestore** (not the Realtime Database) since the data — users and day-by-day responses — fits naturally into Firestore's document/collection structure and its `onSnapshot` realtime listeners give us the same live-updating behavior you'd get from Realtime Database.

## Deploying on GitHub Pages

1. Create a new GitHub repo and push these 5 files (`index.html`, `style.css`, `app.js`, `firebase-config.js`, `firestore.rules` — the last one is just for reference, it doesn't need to be "live" anywhere, it's pasted into the Firebase console).
2. In the repo, go to **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to "Deploy from a branch", branch `main`, folder `/ (root)`.
4. Save. GitHub will give you a URL like `https://yourname.github.io/your-repo-name/` within a minute or two.
5. Open that URL — also add it to **Authentication → Settings → Authorized domains** in the Firebase console (your `*.github.io` domain), or sign-in will be blocked.

That's it — share the link with your group. Everyone signs up with their name, email, and a password, and shows up on the same calendar.

## How "everyone" works

There's no invite system — anyone who signs up automatically appears in the shared calendar and roster. This is meant for one trusted group sharing one link. If you ever want to restrict it to specific people, the most direct change is adding an "approved emails" list check in `firestore.rules`, but that's not built in right now.

## Notes on the data model

```
users/{uid}                          → { name, email, createdAt }
availability/{dateKey}/responses/{uid}
                                      → { name, status: "free" | "maybe" | "no", time, updatedAt }
```

`dateKey` is a plain string like `2026-06-16`. Each day is its own subcollection of responses, so the calendar only ever listens to the days currently on screen (the visible month, or all 12 months while zoomed out to year view) rather than loading your group's entire history at once.

One thing worth knowing: the Year view opens a live listener for every day of every visible month (so up to ~365 at once) so all twelve mini-calendars can glow in real time. For a small group this is well within Firestore's free tier, but if your group grows large or it ever feels slow, the easiest fix is to make year view load once on open (a single read) instead of staying subscribed live.
