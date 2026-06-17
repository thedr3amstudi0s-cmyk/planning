// firebase-config.js
// Initializes Firebase and exports the services used across the app.
// Uses the Firebase modular Web SDK (v11) loaded directly from the CDN —
// no build step, no npm install needed, just drop these files on GitHub Pages.

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  collection,
  onSnapshot,
  serverTimestamp
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

// Your web app's Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyChgPKTa6ouoVW1Fmv7UONyS_zHMz44v2E",
  authDomain: "planning-c2a16.firebaseapp.com",
  projectId: "planning-c2a16",
  storageBucket: "planning-c2a16.firebasestorage.app",
  messagingSenderId: "429632225099",
  appId: "1:429632225099:web:9b891e825a56abb9afb2ce",
  measurementId: "G-S1QBY8YZBK"
};

// Initialize Firebase (Analytics is skipped — it's not needed for this app
// and pulls in extra weight for no benefit here)
const app = initializeApp(firebaseConfig);

const auth = getAuth(app);
const db = getFirestore(app);

export {
  app,
  auth,
  db,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
  doc,
  setDoc,
  getDoc,
  collection,
  onSnapshot,
  serverTimestamp
};
