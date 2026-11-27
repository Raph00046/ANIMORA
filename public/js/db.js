/**
 * Database & Auth Management for AI Animal Face Detector & 3D Animal Companion
 * Integrates:
 * 1. Server-Side Realtime Database & Auth (data/users_realtime.json & data/sessions_history.json)
 * 2. Client-Side IndexedDB (AI_Animal_Companion_DB)
 */

const DB_NAME = 'AI_Animal_Companion_DB';
const DB_VERSION = 2;

let dbInstance = null;

export async function openDB() {
  if (dbInstance) return dbInstance;

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('users')) {
        db.createObjectStore('users', { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains('history')) {
        const historyStore = db.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
        historyStore.createIndex('userId', 'userId', { unique: false });
        historyStore.createIndex('timestamp', 'timestamp', { unique: false });
      }

      if (!db.objectStoreNames.contains('leaderboard')) {
        const leaderStore = db.createObjectStore('leaderboard', { keyPath: 'id', autoIncrement: true });
        leaderStore.createIndex('score', 'score', { unique: false });
      }
    };

    request.onsuccess = (event) => {
      dbInstance = event.target.result;
      resolve(dbInstance);
    };

    request.onerror = (event) => {
      console.error('IndexedDB open error:', event.target.error);
      reject(event.target.error);
    };
  });
}

function generateUserId(emailOrName) {
  return 'user_' + (emailOrName || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

async function persistUserLocally(userData) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['users'], 'readwrite');
    const store = tx.objectStore('users');
    store.put(userData);

    localStorage.setItem('active_user_id', userData.id);
    localStorage.setItem('active_user_name', userData.name || '');
    localStorage.setItem('active_user_email', userData.email || '');

    tx.oncomplete = () => resolve(userData);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Register a new account with Email & Password
 */
export async function registerWithEmail({ name, age, email, password, avatar = '🦁' }) {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, age, email, password, avatar })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Gagal mendaftar akun');
  }

  await persistUserLocally(data.user);
  return data.user;
}

/**
 * Login existing account with Email & Password
 */
export async function loginWithEmail({ email, password }) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Gagal login');
  }

  await persistUserLocally(data.user);
  return data.user;
}

/**
 * Login / Register with Google (OAuth credential OR local Google picker fallback)
 */
export async function loginWithGoogle(payload) {
  const res = await fetch('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Gagal login dengan Google');
  }

  await persistUserLocally(data.user);
  return data.user;
}

/**
 * Logout active user and notify server so it logs in terminal
 */
export async function logoutUser() {
  const user = await getCurrentUser();
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: user?.id || localStorage.getItem('active_user_id'),
        name: user?.name || localStorage.getItem('active_user_name') || 'Pemain',
        email: user?.email || localStorage.getItem('active_user_email') || '-',
        authProvider: user?.authProvider || 'session'
      })
    });
  } catch (e) {
    // Still clear local session if server offline
  }

  localStorage.removeItem('active_user_id');
  localStorage.removeItem('active_user_name');
  localStorage.removeItem('active_user_email');
}

/**
 * Legacy helper (kept for compatibility)
 */
export async function saveUser(name, age) {
  const cleanName = (name || '').trim();
  const cleanAge = parseInt(age, 10) || 12;
  const userId = generateUserId(cleanName);

  let serverUser = null;
  try {
    const response = await fetch('/api/users/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: cleanName, age: cleanAge })
    });

    if (response.ok) {
      const data = await response.json();
      serverUser = data.user;
    }
  } catch (e) {
    console.warn('Server realtime sync offline, using local storage:', e.message);
  }

  const userData = serverUser || {
    id: userId,
    name: cleanName,
    age: cleanAge,
    totalPoints: 0,
    badges: [],
    scannedAnimals: [],
    registeredAt: new Date().toISOString(),
    lastActive: new Date().toISOString()
  };

  return await persistUserLocally(userData);
}

/**
 * Get the currently logged-in user
 */
export async function getCurrentUser() {
  const activeUserId = localStorage.getItem('active_user_id');
  if (!activeUserId) return null;

  const db = await openDB();
  return new Promise((resolve) => {
    const tx = db.transaction(['users'], 'readonly');
    const store = tx.objectStore('users');
    const req = store.get(activeUserId);

    req.onsuccess = () => {
      resolve(req.result || null);
    };

    req.onerror = () => {
      resolve(null);
    };
  });
}

/**
 * Add points to active user and record to realtime database
 */
export async function addPoints(pointsEarned, animalKey = null, animalName = null) {
  const user = await getCurrentUser();
  if (!user) return null;

  let updatedServerUser = null;
  try {
    const res = await fetch('/api/users/update-points', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: user.id,
        email: user.email,
        name: user.name,
        pointsEarned,
        animalKey,
        animalName
      })
    });

    if (res.ok) {
      const data = await res.json();
      updatedServerUser = data.user;
    }
  } catch (e) {
    console.warn('Realtime update offline:', e.message);
  }

  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['users', 'history', 'leaderboard'], 'readwrite');
    const userStore = tx.objectStore('users');
    const historyStore = tx.objectStore('history');
    const leaderStore = tx.objectStore('leaderboard');

    if (updatedServerUser) {
      user.totalPoints = updatedServerUser.totalPoints;
      user.badges = updatedServerUser.badges || [];
      user.scannedAnimals = updatedServerUser.scannedAnimals || [];
    } else {
      user.totalPoints = (user.totalPoints || 0) + pointsEarned;
      if (!Array.isArray(user.scannedAnimals)) user.scannedAnimals = [];
      if (!Array.isArray(user.badges)) user.badges = [];

      if (animalKey && !user.scannedAnimals.includes(animalKey)) {
        user.scannedAnimals.push(animalKey);
        user.badges.push(animalKey);
      }
    }

    user.lastActive = new Date().toISOString();
    userStore.put(user);

    historyStore.add({
      timestamp: new Date().toISOString(),
      userId: user.id,
      userName: user.name,
      userAge: user.age,
      animalKey,
      animalName,
      pointsEarned,
      newTotal: user.totalPoints
    });

    leaderStore.add({
      userId: user.id,
      name: user.name,
      age: user.age,
      score: user.totalPoints,
      animalKey,
      animalName,
      date: new Date().toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
    });

    tx.oncomplete = () => resolve(user);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Retrieve realtime leaderboard sorted descending by points
 */
export async function getLeaderboard() {
  try {
    const res = await fetch('/api/users/all');
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.users) && data.users.length > 0) {
        return data.users.map((u) => ({
          name: u.name,
          age: u.age,
          score: u.totalPoints || 0,
          animalName: u.scannedAnimals && u.scannedAnimals.length > 0 ? u.scannedAnimals[u.scannedAnimals.length - 1] : '-',
          date: new Date(u.lastActive || Date.now()).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })
        }));
      }
    }
  } catch (e) {
    // Offline fallback to IndexedDB
  }

  const db = await openDB();
  return new Promise((resolve) => {
    const tx = db.transaction(['users'], 'readonly');
    const store = tx.objectStore('users');
    const req = store.getAll();

    req.onsuccess = () => {
      let list = req.result || [];
      list.sort((a, b) => (b.totalPoints || 0) - (a.totalPoints || 0));

      const formatted = list.map((u) => ({
        name: u.name,
        age: u.age,
        score: u.totalPoints || 0,
        animalName: u.scannedAnimals && u.scannedAnimals.length > 0 ? u.scannedAnimals[u.scannedAnimals.length - 1] : '-',
        date: 'Hari ini'
      }));

      resolve(formatted.slice(0, 10));
    };

    req.onerror = () => resolve([]);
  });
}
