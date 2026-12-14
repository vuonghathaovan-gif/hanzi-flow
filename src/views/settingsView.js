/**
 * Màn hình Cài đặt & Nhắc nhở:
 * - Chế độ sáng/tối, giới hạn từ mới/ngày, mục tiêu hằng ngày (Nhẹ/Vừa/Nghiêm túc/Cực mạnh).
 * - Cấu hình mặc định cho viết tay (chỉ nhận bút, độ mờ chữ mẫu, tự kiểm tra, Top N, fallback online).
 * - Nhắc nhở học tập: giờ nhắc, ngày trong tuần, xin quyền Notification API, gửi thử & xuất file lịch .ics.
 * - Lưu trữ bền vững (navigator.storage.persist()), Xuất/Nhập sao lưu JSON và đặt lại dữ liệu.
 */

import {
  clearAllData,
  exportBackupData,
  getSettings,
  getStorageStatus,
  importBackupData,
  requestPersistentStorage,
  saveSettings,
} from '../core/db.js';
import { GOAL_LEVELS } from '../core/srs.js';
import {
  buildReminderPayload,
  dispatchNotification,
  generateReminderICS,
  isNotificationSupported,
  requestReminderPermission,
  startReminderWatcher,
} from '../core/reminders.js';
import { showToast } from '../components/toast.js';

const WEEKDAYS = [
  { val: 1, label: 'T2' },
  { val: 2, label: 'T3' },
  { val: 3, label: 'T4' },
  { val: 4, label: 'T5' },
  { val: 5, label: 'T6' },
  { val: 6, label: 'T7' },
  { val: 0, label: 'CN' },
];

export async function renderSettingsView(container, app) {
  let settings = await getSettings();
  let storage = await getStorageStatus();

  const render = () => {
    const notifSupported = isNotificationSupported();
    const notifPerm = notifSupported ? Notification.permission : 'unsupported';
    const usedMb = storage.estimate?.usage ? (storage.estimate.usage / (1024 * 1024)).toFixed(2) : '—';

    container.innerHTML = `
      <div class="view-stack">
        <section class="card">
          <h1>Cài đặt &amp; Nhắc nhở</h1>

          <div class="settings-list">
            <div class="setting-row">
              <div>
                <div class="setting-title">Giao diện Sáng / Tối</div>
                <div class="muted-label">Dịu mắt khi học ban đêm</div>
              </div>
              <select id="set-theme" class="select">
                <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>☀️ Sáng</option>
                <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>🌙 Tối</option>
              </select>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-title">Giới hạn từ mới mỗi ngày</div>
                <div class="muted-label">Mặc định 10 từ/ngày để nhớ bền không quá tải</div>
              </div>
              <input type="number" id="set-daily-new" class="input input-num" min="1" max="100" value="${settings.dailyNewLimit ?? 10}" />
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-title">Mục tiêu hằng ngày</div>
                <div class="muted-label">${GOAL_LEVELS[settings.goalLevel]?.desc || ''}</div>
              </div>
              <div class="setting-inline-pair">
                <select id="set-goal-level" class="select">
                  ${Object.entries(GOAL_LEVELS)
                    .map(
                      ([k, cfg]) =>
                        `<option value="${k}" ${settings.goalLevel === k ? 'selected' : ''}>${cfg.label} (${cfg.xp} XP / ${cfg.cards} thẻ)</option>`
                    )
                    .join('')}
                </select>
                <select id="set-goal-unit" class="select">
                  <option value="xp" ${settings.goalUnit === 'xp' ? 'selected' : ''}>Tính theo XP</option>
                  <option value="cards" ${settings.goalUnit === 'cards' ? 'selected' : ''}>Tính theo số thẻ</option>
                </select>
              </div>
            </div>

            <div class="setting-row">
              <div>
                <div class="setting-title">Tốc độ phát âm tiếng Trung</div>
                <div class="muted-label">Áp dụng cho Web Speech API (zh-CN)</div>
              </div>
              <select id="set-speech-rate" class="select">
                <option value="normal" ${settings.speechRate === 'normal' ? 'selected' : ''}>Thường (0.95x)</option>
                <option value="slow" ${settings.speechRate === 'slow' ? 'selected' : ''}>Chậm (0.65x)</option>
              </select>
            </div>
          </div>
        </section>

        <section class="card">
          <h2>Tuỳ chọn Luyện viết tay mặc định</h2>
          <div class="settings-list">
            <label class="setting-row">
              <div>
                <div class="setting-title">Chỉ nhận bút cảm ứng (Stylus-only)</div>
                <div class="muted-label">Chống chạm nhầm lòng bàn tay khi viết trên tablet</div>
              </div>
              <input type="checkbox" id="set-stylus-only" ${settings.stylusOnly ? 'checked' : ''} />
            </label>

            <div class="setting-row">
              <div>
                <div class="setting-title">Độ mờ chữ mẫu (Chế độ 1): <strong id="set-op-label">${Math.round((settings.templateOpacity ?? 0.2) * 100)}%</strong></div>
                <div class="muted-label">Khuyến nghị 15% – 25%</div>
              </div>
              <input type="range" id="set-opacity" min="10" max="40" value="${Math.round((settings.templateOpacity ?? 0.2) * 100)}" />
            </div>

            <label class="setting-row">
              <div>
                <div class="setting-title">Tự nhận diện sau khi dừng bút 1.5 giây</div>
                <div class="muted-label">Áp dụng ở Chế độ 2 (Không chữ mẫu)</div>
              </div>
              <input type="checkbox" id="set-auto-check" ${settings.autoCheckHandwriting !== false ? 'checked' : ''} />
            </label>

            <div class="setting-row">
              <div>
                <div class="setting-title">Ngưỡng Top N ứng viên nhận diện</div>
                <div class="muted-label">Chữ đúng nằm trong Top N sẽ được tính đạt</div>
              </div>
              <select id="set-top-n" class="select">
                ${[1, 2, 3, 4, 5]
                  .map((n) => `<option value="${n}" ${(settings.topNCandidates || 3) === n ? 'selected' : ''}>Top ${n}</option>`)
                  .join('')}
              </select>
            </div>

            <label class="setting-row">
              <div>
                <div class="setting-title">Dự phòng nhận diện online (Google Input Tools)</div>
                <div class="muted-label">Chỉ dùng khi có mạng và kết quả offline chưa khớp</div>
              </div>
              <input type="checkbox" id="set-online-fallback" ${settings.useOnlineRecognizeFallback !== false ? 'checked' : ''} />
            </label>
          </div>
        </section>

        <section class="card">
          <h2>Nhắc nhở học tập</h2>
          <div class="settings-list">
            <label class="setting-row">
              <div>
                <div class="setting-title">Bật thông báo nhắc học</div>
                <div class="muted-label">
                  Quyền trình duyệt: <strong>${notifPerm === 'granted' ? 'Đã cấp' : notifPerm === 'denied' ? 'Bị chặn' : notifPerm === 'unsupported' ? 'Không hỗ trợ' : 'Chưa xin'}</strong>
                  · Không nhắc nếu đã đạt mục tiêu hôm nay.
                </div>
              </div>
              <input type="checkbox" id="set-rem-enabled" ${settings.reminderEnabled ? 'checked' : ''} />
            </label>

            <div class="setting-row">
              <div class="setting-title">Giờ nhắc mỗi ngày</div>
              <input type="time" id="set-rem-time" class="input" style="max-width:160px;" value="${settings.reminderTime || '20:00'}" />
            </div>

            <div class="setting-row-col">
              <div class="setting-title">Các ngày nhắc trong tuần</div>
              <div class="weekday-pills">
                ${WEEKDAYS.map(
                  (d) => `
                  <button type="button" class="btn btn-sm day-pill ${(settings.reminderDays || []).includes(d.val) ? 'active' : ''}" data-day="${d.val}">
                    ${d.label}
                  </button>
                `
                ).join('')}
              </div>
            </div>

            <div class="quick-grid-2">
              <button type="button" class="btn btn-soft" id="btn-test-notif">🔔 Gửi thử thông báo</button>
              <button type="button" class="btn btn-primary" id="btn-export-ics">📅 Xuất lịch nhắc (.ics)</button>
            </div>
            <p class="field-hint">
              Lưu ý: Trình duyệt web không thể tự đẩy thông báo đúng giờ khi ứng dụng đã đóng hẳn. Để nhắc chính xác tuyệt đối, hãy bấm <strong>Xuất lịch nhắc (.ics)</strong> và nhập vào Google Calendar.
            </p>
          </div>
        </section>

        <section class="card">
          <h2>Dữ liệu &amp; Sao lưu trên máy</h2>
          <div class="settings-list">
            <div class="setting-row">
              <div>
                <div class="setting-title">Lưu trữ bền vững (IndexedDB)</div>
                <div class="muted-label">
                  Trạng thái: <strong>${storage.persisted ? 'Đã bảo vệ bền vững' : 'Chưa khoá bền vững'}</strong> · Đã dùng ~${usedMb} MB
                </div>
              </div>
              <button type="button" class="btn btn-soft" id="btn-req-persist">🔒 Yêu cầu giữ dữ liệu</button>
            </div>

            <div class="quick-grid-2">
              <button type="button" class="btn btn-primary" id="btn-export-json">📤 Xuất sao lưu JSON</button>
              <label class="btn btn-soft" style="cursor:pointer;">
                📥 Nhập sao lưu JSON
                <input type="file" id="input-import-json" accept=".json" style="display:none;" />
              </label>
            </div>

            <button type="button" class="btn btn-danger-soft" id="btn-reset-all">🗑 Xoá toàn bộ dữ liệu trên máy</button>
          </div>
        </section>
      </div>
    `;

    bindEvents();
  };

  function bindEvents() {
    const updateAndSave = async (partial) => {
      settings = await saveSettings(partial);
      app.applyTheme(settings.theme);
    };

    container.querySelector('#set-theme')?.addEventListener('change', (e) => {
      updateAndSave({ theme: e.target.value });
    });

    container.querySelector('#set-daily-new')?.addEventListener('change', (e) => {
      const val = Math.max(1, Math.min(100, Number(e.target.value) || 10));
      updateAndSave({ dailyNewLimit: val });
      app.refreshBadges();
    });

    container.querySelector('#set-goal-level')?.addEventListener('change', async (e) => {
      await updateAndSave({ goalLevel: e.target.value });
      render();
    });

    container.querySelector('#set-goal-unit')?.addEventListener('change', (e) => {
      updateAndSave({ goalUnit: e.target.value });
    });

    container.querySelector('#set-speech-rate')?.addEventListener('change', (e) => {
      updateAndSave({ speechRate: e.target.value });
    });

    container.querySelector('#set-stylus-only')?.addEventListener('change', (e) => {
      updateAndSave({ stylusOnly: e.target.checked });
    });

    container.querySelector('#set-opacity')?.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      container.querySelector('#set-op-label').textContent = `${pct}%`;
      updateAndSave({ templateOpacity: pct / 100 });
    });

    container.querySelector('#set-auto-check')?.addEventListener('change', (e) => {
      updateAndSave({ autoCheckHandwriting: e.target.checked });
    });

    container.querySelector('#set-top-n')?.addEventListener('change', (e) => {
      updateAndSave({ topNCandidates: Number(e.target.value) });
    });

    container.querySelector('#set-online-fallback')?.addEventListener('change', (e) => {
      updateAndSave({ useOnlineRecognizeFallback: e.target.checked });
    });

    container.querySelector('#set-rem-enabled')?.addEventListener('change', async (e) => {
      if (e.target.checked) {
        const res = await requestReminderPermission();
        if (res.permission !== 'granted') {
          showToast('Trình duyệt chưa cấp quyền thông báo. Bạn vẫn có thể xuất lịch .ics.', 'warn', 4000);
          e.target.checked = false;
          await updateAndSave({ reminderEnabled: false });
          render();
          return;
        }
        await updateAndSave({ reminderEnabled: true });
        startReminderWatcher();
        showToast('Đã bật nhắc nhở học tập!', 'ok');
        render();
      } else {
        await updateAndSave({ reminderEnabled: false });
      }
    });

    container.querySelector('#set-rem-time')?.addEventListener('change', (e) => {
      updateAndSave({ reminderTime: e.target.value, lastReminderDate: '' });
    });

    container.querySelectorAll('.day-pill').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const day = Number(btn.dataset.day);
        const days = new Set(settings.reminderDays || []);
        if (days.has(day)) days.delete(day);
        else days.add(day);
        await updateAndSave({ reminderDays: Array.from(days) });
        render();
      });
    });

    container.querySelector('#btn-test-notif')?.addEventListener('click', async () => {
      const res = await requestReminderPermission();
      if (res.permission !== 'granted') {
        showToast('Không thể gửi thử vì trình duyệt chưa cho phép thông báo.', 'warn');
        return;
      }
      const payload = await buildReminderPayload();
      const ok = await dispatchNotification(payload.title, payload.body);
      showToast(ok ? `Đã gửi thông báo: "${payload.body}"` : 'Không gửi được thông báo.', ok ? 'ok' : 'error');
    });

    container.querySelector('#btn-export-ics')?.addEventListener('click', () => {
      const ics = generateReminderICS(settings.reminderTime, settings.reminderDays);
      const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'lich-nhac-hoc-tieng-trung.ics';
      a.click();
      URL.revokeObjectURL(url);
      showToast('Đã tải file lịch nhắc (.ics) để nhập vào Google Calendar!', 'ok');
    });

    container.querySelector('#btn-req-persist')?.addEventListener('click', async () => {
      const res = await requestPersistentStorage();
      storage = await getStorageStatus();
      showToast(
        res.persisted
          ? 'Trình duyệt đã bảo vệ dữ liệu IndexedDB bền vững.'
          : 'Trình duyệt chưa cấp cờ persistent tự động (cài PWA lên màn hình chính thường sẽ được cấp).',
        res.persisted ? 'ok' : 'info',
        4500
      );
      render();
    });

    container.querySelector('#btn-export-json')?.addEventListener('click', async () => {
      const backup = await exportBackupData();
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `hanzi-flow-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Đã xuất bản sao lưu JSON!', 'ok');
    });

    container.querySelector('#input-import-json')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const json = JSON.parse(text);
        const res = await importBackupData(json);
        settings = await getSettings();
        app.applyTheme(settings.theme);
        app.refreshBadges();
        showToast(`Khôi phục thành công: ${res.decks} bộ từ, ${res.cards} thẻ.`, 'ok');
        render();
      } catch (err) {
        showToast(err.message || 'Tệp sao lưu không hợp lệ.', 'error');
      }
    });

    container.querySelector('#btn-reset-all')?.addEventListener('click', async () => {
      if (!window.confirm('Bạn có chắc chắn muốn xoá toàn bộ từ vựng, tiến độ và lịch sử học trên máy này?')) {
        return;
      }
      await clearAllData();
      settings = await getSettings();
      app.applyTheme(settings.theme);
      app.refreshBadges();
      showToast('Đã xoá sạch dữ liệu.', 'info');
      render();
    });
  }

  render();
}
