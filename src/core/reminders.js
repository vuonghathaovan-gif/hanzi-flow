/**
 * Quản lý nhắc nhở học tập:
 * - Xin quyền Notification API khi người dùng bật nhắc nhở.
 * - Kiểm tra định kỳ khi ứng dụng mở để gửi thông báo ngắn gọn:
 *   "Còn X thẻ đến hạn · streak Y ngày" (bỏ qua nếu hôm nay đã đạt mục tiêu).
 * - Xuất file lịch nhắc (.ics) lặp hằng ngày để nhập vào Google Calendar / Apple Calendar.
 */

import { getAllCards, getAllDecks, getDailyLog, getSettings, saveSettings } from './db.js';
import { getDueSummary, getGoalProgress, getLocalDateStr } from './srs.js';

let reminderInterval = null;

/**
 * Kiểm tra trình duyệt có hỗ trợ Notification API hay không.
 */
export function isNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

/**
 * Xin quyền gửi thông báo từ người dùng.
 */
export async function requestReminderPermission() {
  if (!isNotificationSupported()) {
    return { supported: false, permission: 'unsupported' };
  }
  if (Notification.permission === 'granted') {
    return { supported: true, permission: 'granted' };
  }
  const permission = await Notification.requestPermission();
  return { supported: true, permission };
}

/**
 * Tạo nội dung thông báo ngắn gọn dựa trên số thẻ đến hạn và streak.
 */
export async function buildReminderPayload() {
  const [decks, cards, settings] = await Promise.all([
    getAllDecks(),
    getAllCards(),
    getSettings(),
  ]);
  const today = getLocalDateStr();
  const dailyLog = await getDailyLog(today);
  const goal = getGoalProgress(dailyLog, settings);

  const activeDeckIds = new Set(decks.filter((d) => d.enabled !== false).map((d) => d.id));
  const summary = getDueSummary(cards, activeDeckIds, settings.dailyNewLimit, dailyLog.newLearned || 0);

  const title = 'Nhắc học tiếng Trung';
  const streakText = settings.streak > 0 ? `streak ${settings.streak} ngày` : 'bắt đầu chuỗi mới';
  const body = `Còn ${summary.totalPending} thẻ đến hạn · ${streakText}`;

  return {
    title,
    body,
    goalAchieved: goal.achieved,
    pendingCount: summary.totalPending,
  };
}

/**
 * Gửi thông báo qua Service Worker (ưu tiên) hoặc Notification trực tiếp.
 */
export async function dispatchNotification(title, body) {
  if (!isNotificationSupported() || Notification.permission !== 'granted') return false;
  try {
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({
        type: 'SHOW_REMINDER',
        title,
        body,
      });
      return true;
    }
    const reg = navigator.serviceWorker ? await navigator.serviceWorker.getRegistration() : null;
    if (reg && reg.showNotification) {
      await reg.showNotification(title, {
        body,
        icon: `${import.meta.env.BASE_URL}icons/icon-192.svg`,
        tag: 'hanzi-daily-reminder',
      });
      return true;
    }
    new Notification(title, { body, icon: `${import.meta.env.BASE_URL}icons/icon-192.svg` });
    return true;
  } catch {
    return false;
  }
}

/**
 * Kiểm tra đến giờ nhắc chưa (khi ứng dụng đang mở hoặc chạy nền trong trình duyệt).
 */
export async function checkAndTriggerReminder() {
  const settings = await getSettings();
  if (!settings.reminderEnabled) return;
  if (!isNotificationSupported() || Notification.permission !== 'granted') return;

  const now = new Date();
  const todayStr = getLocalDateStr(now);
  if (settings.lastReminderDate === todayStr) return;

  const dayOfWeek = now.getDay();
  const allowedDays = settings.reminderDays || [0, 1, 2, 3, 4, 5, 6];
  if (!allowedDays.includes(dayOfWeek)) return;

  const [hh, mm] = (settings.reminderTime || '20:00').split(':').map(Number);
  const currentMins = now.getHours() * 60 + now.getMinutes();
  const targetMins = (hh || 20) * 60 + (mm || 0);
  if (currentMins < targetMins) return;

  const payload = await buildReminderPayload();
  // Không nhắc nếu hôm nay đã đạt mục tiêu
  if (payload.goalAchieved) {
    await saveSettings({ lastReminderDate: todayStr });
    return;
  }

  const sent = await dispatchNotification(payload.title, payload.body);
  if (sent) {
    await saveSettings({ lastReminderDate: todayStr });
  }
}

/**
 * Khởi động bộ kiểm tra nhắc nhở mỗi 60 giây khi mở ứng dụng.
 */
export function startReminderWatcher() {
  if (reminderInterval) clearInterval(reminderInterval);
  checkAndTriggerReminder();
  reminderInterval = setInterval(checkAndTriggerReminder, 60 * 1000);
}

/**
 * Tạo nội dung file lịch iCalendar (.ics) lặp hằng ngày/tuần để nhập vào Google Calendar.
 */
export function generateReminderICS(timeStr = '20:00', days = [1, 2, 3, 4, 5, 6, 0]) {
  const [hh, mm] = (timeStr || '20:00').split(':').map((n) => String(Number(n) || 0).padStart(2, '0'));
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');

  const dayCodeMap = { 0: 'SU', 1: 'MO', 2: 'TU', 3: 'WE', 4: 'TH', 5: 'FR', 6: 'SA' };
  const byDays = (days.length ? days : [0, 1, 2, 3, 4, 5, 6])
    .map((dayNum) => dayCodeMap[dayNum])
    .filter(Boolean)
    .join(',');

  const dtStart = `${y}${m}${d}T${hh}${mm}00`;
  const endHour = String((Number(hh) + (Number(mm) + 15 >= 60 ? 1 : 0)) % 24).padStart(2, '0');
  const endMin = String((Number(mm) + 15) % 60).padStart(2, '0');
  const dtEnd = `${y}${m}${d}T${endHour}${endMin}00`;
  const stamp = now.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//HanziFlowVN//StudyReminder//VI',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:hanziflow-reminder-${Date.now()}@local`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `RRULE:FREQ=WEEKLY;BYDAY=${byDays}`,
    'SUMMARY:Ôn từ vựng & Luyện viết chữ Hán (Hán Tự Flow)',
    'DESCRIPTION:Mở ứng dụng Hán Tự Flow để ôn thẻ đến hạn và giữ streak học tiếng Trung mỗi ngày.',
    'BEGIN:VALARM',
    'TRIGGER:-PT0M',
    'ACTION:DISPLAY',
    'DESCRIPTION:Đến giờ học tiếng Trung rồi!',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
