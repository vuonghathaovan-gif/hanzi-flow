/**
 * Lớp quản lý cơ sở dữ liệu cục bộ bằng IndexedDB.
 * Toàn bộ bộ từ, thẻ học, tiến độ ôn tập, nhật ký hằng ngày và cài đặt
 * được lưu hoàn toàn trên thiết bị người dùng.
 */

const DB_NAME = 'hanziflow_db';
const DB_VERSION = 1;

// Các giá trị cài đặt mặc định hợp lý cho người học cá nhân trên thiết bị cảm ứng
export const DEFAULT_SETTINGS = {
  id: 'app_settings',
  theme: 'light', // 'light' | 'dark'
  dailyNewLimit: 10, // Số từ mới tối đa mỗi ngày
  goalLevel: 'nhe', // 'nhe' | 'vua' | 'nghiem_tuc' | 'cuc_manh'
  goalUnit: 'xp', // 'xp' | 'cards'
  speechRate: 'normal', // 'slow' | 'normal'
  // Cài đặt luyện viết
  stylusOnly: false, // Chỉ nhận bút cảm ứng (chống chạm nhầm lòng bàn tay)
  templateOpacity: 0.2, // Độ mờ chữ mẫu ở chế độ 1 (15% - 25% mặc định 20%)
  autoCheckHandwriting: true, // Tự nhận diện sau khi dừng bút ~1.5 giây ở chế độ 2
  topNCandidates: 3, // Số ứng viên tối đa để tính đạt ở chế độ 2
  useOnlineRecognizeFallback: true, // Dùng Google Input Tools dự phòng khi có mạng nếu offline không nhận ra
  // Cài đặt nhắc nhở
  reminderEnabled: false,
  reminderTime: '20:00',
  reminderDays: [1, 2, 3, 4, 5, 6, 0], // 0 = Chủ nhật .. 6 = Thứ 7
  lastReminderDate: '',
  // Thông tin chuỗi ngày (streak)
  streak: 0,
  longestStreak: 0,
  streakFreezes: 0, // Tối đa 2 băng bảo vệ streak
  lastStudyDate: '',
  lastStreakCheckDate: '',
  totalXp: 0,
};

let dbPromise = null;

/**
 * Mở kết nối IndexedDB và khởi tạo các Object Store ở lần chạy đầu tiên.
 */
export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains('decks')) {
        db.createObjectStore('decks', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('cards')) {
        const cardStore = db.createObjectStore('cards', { keyPath: 'id' });
        cardStore.createIndex('deckId', 'deckId', { unique: false });
        cardStore.createIndex('hanzi', 'hanzi', { unique: false });
      }
      if (!db.objectStoreNames.contains('dailyLogs')) {
        db.createObjectStore('dailyLogs', { keyPath: 'date' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('reviews')) {
        const revStore = db.createObjectStore('reviews', { keyPath: 'id', autoIncrement: true });
        revStore.createIndex('date', 'date', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/**
 * Thực thi thao tác đọc/ghi trên một Object Store.
 */
async function withStore(storeName, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    try {
      result = fn(store);
    } catch (err) {
      reject(err);
      return;
    }
    tx.oncomplete = () => {
      if (result && typeof result === 'object' && 'result' in result) {
        resolve(result.result);
      } else {
        resolve(result);
      }
    };
    tx.onerror = () => reject(tx.error);
  });
}

// --- API cho Settings ---
export async function getSettings() {
  const saved = await withStore('settings', 'readonly', (s) => s.get('app_settings'));
  return { ...DEFAULT_SETTINGS, ...(saved || {}) };
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...partial, id: 'app_settings' };
  await withStore('settings', 'readwrite', (s) => s.put(next));
  return next;
}

// --- API cho Bộ từ (Decks) ---
export async function getAllDecks() {
  const list = await withStore('decks', 'readonly', (s) => s.getAll());
  return (list || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function getDeck(id) {
  return withStore('decks', 'readonly', (s) => s.get(id));
}

export async function saveDeck(deck) {
  await withStore('decks', 'readwrite', (s) => s.put(deck));
  return deck;
}

export async function deleteDeckAndCards(deckId) {
  const cards = await getCardsByDeck(deckId);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['decks', 'cards'], 'readwrite');
    tx.objectStore('decks').delete(deckId);
    const cardStore = tx.objectStore('cards');
    for (const c of cards) {
      cardStore.delete(c.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// --- API cho Thẻ từ vựng (Cards) ---
export async function getAllCards() {
  return (await withStore('cards', 'readonly', (s) => s.getAll())) || [];
}

export async function getCardsByDeck(deckId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('cards', 'readonly');
    const idx = tx.objectStore('cards').index('deckId');
    const req = idx.getAll(deckId);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCard(card) {
  await withStore('cards', 'readwrite', (s) => s.put(card));
  return card;
}

export async function saveCardsBulk(cards) {
  if (!cards.length) return;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('cards', 'readwrite');
    const store = tx.objectStore('cards');
    for (const card of cards) {
      store.put(card);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// --- API cho Nhật ký học hằng ngày (DailyLogs) ---
export async function getDailyLog(dateStr) {
  const existing = await withStore('dailyLogs', 'readonly', (s) => s.get(dateStr));
  return (
    existing || {
      date: dateStr,
      xp: 0,
      cardsReviewed: 0,
      newLearned: 0,
      writtenChars: 0,
      listeningExercises: 0,
      correctCount: 0,
      totalAttempts: 0,
      studySeconds: 0,
      claimedQuests: [],
    }
  );
}

export async function saveDailyLog(log) {
  await withStore('dailyLogs', 'readwrite', (s) => s.put(log));
  return log;
}

export async function getAllDailyLogs() {
  return (await withStore('dailyLogs', 'readonly', (s) => s.getAll())) || [];
}

// --- API cho Lịch sử ôn tập (Reviews) ---
export async function addReviewRecord(record) {
  await withStore('reviews', 'readwrite', (s) => s.add(record));
}

export async function getAllReviews() {
  return (await withStore('reviews', 'readonly', (s) => s.getAll())) || [];
}

/**
 * Yêu cầu trình duyệt giữ bền vững dữ liệu lưu trữ (tránh tự xoá khi đầy bộ nhớ).
 */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      const already = await navigator.storage.persisted();
      if (already) return { supported: true, persisted: true };
      const granted = await navigator.storage.persist();
      return { supported: true, persisted: granted };
    }
    return { supported: false, persisted: false };
  } catch {
    return { supported: false, persisted: false };
  }
}

export async function getStorageStatus() {
  try {
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
    const estimate = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
    return { persisted, estimate };
  } catch {
    return { persisted: false, estimate: null };
  }
}

/**
 * Xuất toàn bộ dữ liệu ứng dụng thành một đối tượng JSON để sao lưu.
 */
export async function exportBackupData() {
  const [decks, cards, dailyLogs, settings, reviews] = await Promise.all([
    getAllDecks(),
    getAllCards(),
    getAllDailyLogs(),
    getSettings(),
    getAllReviews(),
  ]);
  return {
    app: 'hanzi-flow-vn',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: { decks, cards, dailyLogs, settings, reviews },
  };
}

/**
 * Khôi phục toàn bộ dữ liệu từ file JSON sao lưu (ghi đè sạch và an toàn).
 */
export async function importBackupData(payload) {
  if (!payload || payload.app !== 'hanzi-flow-vn' || !payload.data) {
    throw new Error('Tệp sao lưu không đúng định dạng của Hán Tự Flow.');
  }
  const { decks = [], cards = [], dailyLogs = [], settings, reviews = [] } = payload.data;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['decks', 'cards', 'dailyLogs', 'settings', 'reviews'], 'readwrite');
    tx.objectStore('decks').clear();
    tx.objectStore('cards').clear();
    tx.objectStore('dailyLogs').clear();
    tx.objectStore('settings').clear();
    tx.objectStore('reviews').clear();

    for (const d of decks) tx.objectStore('decks').put(d);
    for (const c of cards) tx.objectStore('cards').put(c);
    for (const l of dailyLogs) tx.objectStore('dailyLogs').put(l);
    if (settings) tx.objectStore('settings').put({ ...DEFAULT_SETTINGS, ...settings, id: 'app_settings' });
    for (const r of reviews) tx.objectStore('reviews').put(r);

    tx.oncomplete = () => resolve({ decks: decks.length, cards: cards.length });
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Xoá sạch toàn bộ dữ liệu trên máy (chỉ dùng khi người dùng xác nhận đặt lại).
 */
export async function clearAllData() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['decks', 'cards', 'dailyLogs', 'settings', 'reviews'], 'readwrite');
    tx.objectStore('decks').clear();
    tx.objectStore('cards').clear();
    tx.objectStore('dailyLogs').clear();
    tx.objectStore('settings').clear();
    tx.objectStore('reviews').clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
