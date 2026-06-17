// app.js
// Core app logic: auth, navigation between zoom levels (year -> month -> day),
// and realtime Firestore sync for everyone's availability.

import {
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
} from "./firebase-config.js";

/* ---------------------------------------------------------------
   Firestore data shape
   ---------------------------------------------------------------
   users/{uid}                -> { name, email, createdAt }
   availability/{dateKey}/responses/{uid}
                               -> { name, status: 'free'|'maybe'|'no', time, updatedAt }

   dateKey format: "YYYY-MM-DD"
   We listen to the whole "users" collection (so we know everyone's
   name even before they've set a status) and to each month's worth
   of availability docs as the user navigates.
------------------------------------------------------------------*/

const MONTH_NAMES = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const MONTH_SHORT = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];

let currentUser = null;     // { uid, name, email }
let allUsers = {};          // uid -> { name }
let usersUnsub = null;

let viewYear = new Date().getFullYear();
let viewMonth = new Date().getMonth(); // 0-indexed
let selectedDateKey = null;

// availability cache: dateKey -> { uid: {status, time, name} }
let availabilityCache = {};
let monthUnsub = null;       // unsubscribe fn for the currently-listened month
let dayUnsub = null;         // unsubscribe fn for the currently-open day (kept in sync via monthUnsub data too)
let yearMonthUnsubs = [];    // unsubscribes for the 12 months shown in year view

const $ = (sel) => document.querySelector(sel);
const $all = (sel) => document.querySelectorAll(sel);

function pad2(n) { return String(n).padStart(2, "0"); }
function dateKey(y, m, d) { return `${y}-${pad2(m + 1)}-${pad2(d)}`; }
function todayKey() {
  const t = new Date();
  return dateKey(t.getFullYear(), t.getMonth(), t.getDate());
}

function showToast(msg, isError = false) {
  const toast = $("#toast");
  toast.textContent = msg;
  toast.classList.toggle("toast-error", isError);
  toast.classList.remove("hidden");
  requestAnimationFrame(() => toast.classList.add("show"));
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    toast.classList.remove("show");
    setTimeout(() => toast.classList.add("hidden"), 200);
  }, 2600);
}

/* ============================================================
   AUTH
   ============================================================ */

function initAuthUI() {
  $all(".auth-tab").forEach(tab => {
    tab.addEventListener("click", () => {
      $all(".auth-tab").forEach(t => t.classList.remove("active"));
      $all(".auth-form").forEach(f => f.classList.remove("active"));
      tab.classList.add("active");
      $(`#${tab.dataset.tab}-form`).classList.add("active");
    });
  });

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = $("#login-email").value.trim();
    const password = $("#login-password").value;
    const errEl = $("#login-error");
    errEl.textContent = "";
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      errEl.textContent = friendlyAuthError(err);
    }
  });

  $("#signup-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("#signup-name").value.trim();
    const email = $("#signup-email").value.trim();
    const password = $("#signup-password").value;
    const errEl = $("#signup-error");
    errEl.textContent = "";

    if (name.length < 1) {
      errEl.textContent = "Please enter a name.";
      return;
    }

    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: name });
      await setDoc(doc(db, "users", cred.user.uid), {
        name,
        email,
        createdAt: serverTimestamp()
      });
      // onAuthStateChanged will pick it up from here
    } catch (err) {
      errEl.textContent = friendlyAuthError(err);
    }
  });

  $("#logout-btn").addEventListener("click", () => signOut(auth));
}

function friendlyAuthError(err) {
  const code = err.code || "";
  if (code.includes("email-already-in-use")) return "That email already has an account — try logging in instead.";
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) return "Email or password didn't match.";
  if (code.includes("weak-password")) return "Password needs to be at least 6 characters.";
  if (code.includes("invalid-email")) return "That email doesn't look right.";
  if (code.includes("network-request-failed")) return "Network error — check your connection.";
  return "Something went wrong. Please try again.";
}

onAuthStateChanged(auth, async (user) => {
  if (user) {
    // Make sure we have a users/{uid} doc (covers edge cases / older accounts)
    let name = user.displayName;
    if (!name) {
      const snap = await getDoc(doc(db, "users", user.uid));
      name = snap.exists() ? snap.data().name : (user.email || "Someone");
    }
    currentUser = { uid: user.uid, name, email: user.email };
    $("#user-name-display").textContent = name;
    $("#auth-screen").classList.add("hidden");
    $("#app-screen").classList.remove("hidden");
    subscribeToUsers();
    goToLevel("year");
  } else {
    currentUser = null;
    cleanupAllListeners();
    $("#app-screen").classList.add("hidden");
    $("#auth-screen").classList.remove("hidden");
  }
});

function subscribeToUsers() {
  if (usersUnsub) usersUnsub();
  usersUnsub = onSnapshot(collection(db, "users"), (snap) => {
    allUsers = {};
    snap.forEach(d => { allUsers[d.id] = d.data(); });
    // Re-render roster if a day is open, since names might update
    if (selectedDateKey && $("#day-view").classList.contains("active")) {
      renderRoster(selectedDateKey);
    }
  });
}

function cleanupAllListeners() {
  if (usersUnsub) { usersUnsub(); usersUnsub = null; }
  if (monthUnsub) { monthUnsub(); monthUnsub = null; }
  yearMonthUnsubs.forEach(fn => fn());
  yearMonthUnsubs = [];
  availabilityCache = {};
}

/* ============================================================
   NAVIGATION / ZOOM LEVELS
   ============================================================ */

function goToLevel(level) {
  $all(".view").forEach(v => v.classList.remove("active"));
  $all(".crumb").forEach(c => {
    c.classList.remove("active");
    c.disabled = true;
  });

  if (level === "year") {
    $("#year-view").classList.add("active");
    $('.crumb[data-level="year"]').classList.add("active");
    renderYearView();
  } else if (level === "month") {
    $("#month-view").classList.add("active");
    $('.crumb[data-level="year"]').disabled = false;
    $('.crumb[data-level="month"]').classList.add("active");
    $('.crumb[data-level="month"]').disabled = false;
    renderMonthView();
  } else if (level === "day") {
    $("#day-view").classList.add("active");
    $('.crumb[data-level="year"]').disabled = false;
    $('.crumb[data-level="month"]').disabled = false;
    $('.crumb[data-level="day"]').classList.add("active");
    $('.crumb[data-level="day"]').disabled = false;
  }
}

$all(".crumb").forEach(c => {
  c.addEventListener("click", () => {
    if (c.disabled) return;
    goToLevel(c.dataset.level);
  });
});

/* ============================================================
   AVAILABILITY DATA SUBSCRIPTION
   ============================================================ */

// Subscribe to every day's responses for a given (year, month).
// Firestore structure: availability/{dateKey}/responses/{uid}
// We can't query "all days in a month" with a single collection query
// since each day is its own subcollection, so we subscribe day-by-day
// for the days that exist in that month. This keeps reads scoped to
// only what's currently visible (current month, or all 12 mini-months
// in year view) rather than the whole history.
function subscribeMonth(year, month, onUpdate) {
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const unsubs = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const key = dateKey(year, month, d);
    const unsub = onSnapshot(collection(db, "availability", key, "responses"), (snap) => {
      const dayData = {};
      snap.forEach(docSnap => { dayData[docSnap.id] = docSnap.data(); });
      availabilityCache[key] = dayData;
      onUpdate(key);
    });
    unsubs.push(unsub);
  }
  return () => unsubs.forEach(fn => fn());
}

function computeDayGlow(dateKey) {
  const responses = availabilityCache[dateKey];
  if (!responses || Object.keys(responses).length === 0) return "none";
  const statuses = Object.values(responses).map(r => r.status);
  if (statuses.includes("no")) return "red";
  if (statuses.includes("maybe")) return "yellow";
  return "green"; // everyone who responded said free, and at least one response exists
}

/* ============================================================
   YEAR VIEW
   ============================================================ */

function renderYearView() {
  $("#year-label").textContent = viewYear;
  const grid = $("#year-grid");
  grid.innerHTML = "";

  yearMonthUnsubs.forEach(fn => fn());
  yearMonthUnsubs = [];

  for (let m = 0; m < 12; m++) {
    const card = document.createElement("div");
    card.className = "mini-month";
    card.innerHTML = `<div class="mini-month-label">${MONTH_SHORT[m]}</div><div class="mini-grid" data-month="${m}"></div>`;
    card.addEventListener("click", () => {
      viewMonth = m;
      goToLevel("month");
    });
    grid.appendChild(card);
  }

  // Subscribe to all 12 months so the mini-grids glow live
  for (let m = 0; m < 12; m++) {
    const unsub = subscribeMonth(viewYear, m, () => renderMiniMonth(viewYear, m));
    yearMonthUnsubs.push(unsub);
    renderMiniMonth(viewYear, m); // initial paint (likely empty until snapshot arrives)
  }
}

function renderMiniMonth(year, month) {
  const container = $(`.mini-grid[data-month="${month}"]`);
  if (!container) return; // view may have changed
  container.innerHTML = "";

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const tKey = todayKey();

  for (let i = 0; i < firstDay; i++) {
    const cell = document.createElement("div");
    cell.className = "mini-cell";
    container.appendChild(cell);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const key = dateKey(year, month, d);
    const glow = computeDayGlow(key);
    const cell = document.createElement("div");
    cell.className = "mini-cell has-day" + (glow !== "none" ? ` glow-${glow}` : "") + (key === tKey ? " is-today" : "");
    cell.title = `${MONTH_NAMES[month]} ${d}`;
    container.appendChild(cell);
  }
}

$("#year-prev").addEventListener("click", () => { viewYear--; renderYearView(); });
$("#year-next").addEventListener("click", () => { viewYear++; renderYearView(); });

/* ============================================================
   MONTH VIEW
   ============================================================ */

function renderMonthView() {
  $("#month-label").textContent = `${MONTH_NAMES[viewMonth]} ${viewYear}`;

  if (monthUnsub) monthUnsub();
  monthUnsub = subscribeMonth(viewYear, viewMonth, () => paintMonthGrid());
  paintMonthGrid();
}

function paintMonthGrid() {
  const grid = $("#month-grid");
  grid.innerHTML = "";

  const firstDay = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const tKey = todayKey();

  for (let i = 0; i < firstDay; i++) {
    const cell = document.createElement("div");
    cell.className = "day-cell empty";
    grid.appendChild(cell);
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const key = dateKey(viewYear, viewMonth, d);
    const glow = computeDayGlow(key);
    const responses = availabilityCache[key] || {};
    const respondedCount = Object.keys(responses).length;

    const cell = document.createElement("div");
    cell.className = "day-cell" + (glow !== "none" ? ` glow-${glow}` : "") + (key === tKey ? " is-today" : "");
    cell.innerHTML = `
      <span class="day-num">${d}</span>
      <span class="day-sub">${respondedCount > 0 ? respondedCount + " in" : ""}</span>
    `;
    cell.addEventListener("click", () => openDay(key));
    grid.appendChild(cell);
  }
}

$("#month-prev").addEventListener("click", () => {
  viewMonth--;
  if (viewMonth < 0) { viewMonth = 11; viewYear--; }
  renderMonthView();
});
$("#month-next").addEventListener("click", () => {
  viewMonth++;
  if (viewMonth > 11) { viewMonth = 0; viewYear++; }
  renderMonthView();
});

/* ============================================================
   DAY VIEW
   ============================================================ */

function openDay(key) {
  selectedDateKey = key;
  goToLevel("day");

  const [y, m, d] = key.split("-").map(Number);
  const dateObj = new Date(y, m - 1, d);
  const weekday = dateObj.toLocaleDateString(undefined, { weekday: "long" });
  $("#day-label").textContent = `${weekday}, ${MONTH_NAMES[m - 1]} ${d}`;

  resetStatusForm();
  renderRoster(key);

  // Pre-fill the form if the current user already has a response
  const existing = (availabilityCache[key] || {})[currentUser.uid];
  if (existing) {
    selectStatusButton(existing.status);
    if (existing.time) $("#available-time").value = existing.time;
  }
}

$("#day-back").addEventListener("click", () => goToLevel("month"));

let chosenStatus = null;

function resetStatusForm() {
  chosenStatus = null;
  $all(".status-btn").forEach(b => b.classList.remove("selected"));
  $("#time-field-wrap").classList.add("hidden");
  $("#available-time").value = "";
  $("#save-status-btn").disabled = true;
  $("#save-confirm").textContent = "";
}

function selectStatusButton(status) {
  chosenStatus = status;
  $all(".status-btn").forEach(b => b.classList.toggle("selected", b.dataset.status === status));
  $("#time-field-wrap").classList.toggle("hidden", status === "no");
  $("#save-status-btn").disabled = false;
}

$all(".status-btn").forEach(btn => {
  btn.addEventListener("click", () => selectStatusButton(btn.dataset.status));
});

$("#save-status-btn").addEventListener("click", async () => {
  if (!chosenStatus || !selectedDateKey || !currentUser) return;
  const time = chosenStatus === "no" ? "" : $("#available-time").value.trim();

  const btn = $("#save-status-btn");
  btn.disabled = true;
  btn.textContent = "Saving…";

  try {
    await setDoc(
      doc(db, "availability", selectedDateKey, "responses", currentUser.uid),
      {
        name: currentUser.name,
        status: chosenStatus,
        time,
        updatedAt: serverTimestamp()
      }
    );
    $("#save-confirm").textContent = "Saved.";
    showToast("Your status is saved.");
  } catch (err) {
    showToast("Couldn't save — try again.", true);
  } finally {
    btn.disabled = false;
    btn.textContent = "Save my status";
  }
});

function renderRoster(key) {
  const list = $("#roster-list");
  const responses = availabilityCache[key] || {};
  const badge = $("#day-glow-badge");

  // Update the glow badge for this day
  const glow = computeDayGlow(key);
  badge.classList.remove("badge-green", "badge-yellow", "badge-red");
  if (glow === "green") { badge.classList.add("badge-green"); badge.textContent = "Everyone's free"; }
  else if (glow === "yellow") { badge.classList.add("badge-yellow"); badge.textContent = "Mixed / maybe"; }
  else if (glow === "red") { badge.classList.add("badge-red"); badge.textContent = "Someone's out"; }
  else { badge.textContent = "No responses yet"; }

  const uids = Object.keys(responses);
  if (uids.length === 0) {
    list.innerHTML = `<p class="roster-empty">Nobody has marked this day yet. Be the first.</p>`;
    return;
  }

  // Sort: free, maybe, no, then alphabetical within group
  const order = { free: 0, maybe: 1, no: 2 };
  uids.sort((a, b) => {
    const ra = responses[a], rb = responses[b];
    if (order[ra.status] !== order[rb.status]) return order[ra.status] - order[rb.status];
    return (ra.name || "").localeCompare(rb.name || "");
  });

  list.innerHTML = uids.map(uid => {
    const r = responses[uid];
    const statusClass = r.status === "free" ? "is-free dot-free" : r.status === "maybe" ? "is-maybe dot-maybe" : "is-no dot-no";
    const rowClass = r.status === "free" ? "is-free" : r.status === "maybe" ? "is-maybe" : "is-no";
    const dotClass = r.status === "free" ? "dot-free" : r.status === "maybe" ? "dot-maybe" : "dot-no";
    const label = r.status === "free" ? "Free" : r.status === "maybe" ? "Maybe" : "Not free";
    const timeStr = r.time ? `<span class="roster-time">${escapeHtml(r.time)}</span>` : "";
    return `
      <div class="roster-row ${rowClass}">
        <span class="roster-dot ${dotClass}"></span>
        <div class="roster-info">
          <span class="roster-name">${escapeHtml(r.name || "Someone")}</span>
          ${timeStr}
        </div>
        <span class="roster-status-label">${label}</span>
      </div>
    `;
  }).join("");
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

/* ============================================================
   INIT
   ============================================================ */

initAuthUI();
