/**
 * Điểm khởi chạy chính của ứng dụng Hán Tự Flow:
 * - Yêu cầu trình duyệt giữ dữ liệu IndexedDB bền vững (navigator.storage.persist()).
 * - Đăng ký Service Worker để hoạt động offline và hỗ trợ thông báo nhắc học.
 * - Khôi phục & kiểm tra streak đầu ngày (tự dùng băng bảo vệ nếu lỡ 1 ngày).
 * - Điều phối 7 màn hình chính với thanh điều hướng dưới cùng tối ưu cảm ứng (>= 48px).
 */

import './styles/main.css';
import {
  getAllCards,
  getAllDecks,
  getDailyLog,
  getSettings,
  requestPersistentStorage,
  saveSettings,
} from './core/db.js';
import { getDueSummary, getLocalDateStr, reconcileStreakOnOpen } from './core/srs.js';
import { startReminderWatcher } from './core/reminders.js';
import { showToast } from './components/toast.js';

import { renderHomeView } from './views/homeView.js';
import { renderDecksView } from './views/decksView.js';
import { renderStudyView } from './views/studyView.js';
import { renderWriteView } from './views/writeView.js';
import { renderListenView } from './views/listenView.js';
import { renderProgressView } from './views/progressView.js';
import { renderSettingsView } from './views/settingsView.js';

const SCREENS = [
  { id: 'home', label: 'Trang chủ', icon: '🏠', primary: true },
  { id: 'study', label: 'Học', icon: '⚡', primary: true },
  { id: 'write', label: 'Luyện viết', icon: '✍️', primary: true },
  { id: 'listen', label: 'Nghe', icon: '🎧', primary: false },
  { id: 'decks', label: 'Bộ từ', icon: '📚', primary: true },
  { id: 'progress', label: 'Tiến độ', icon: '📈', primary: false },
  { id: 'settings', label: 'Cài đặt', icon: '⚙️', primary: false },
];

class HanziFlowApp {
  constructor() {
    this.currentScreen = 'home';
    this.routeParams = {};
    this.moreSheetOpen = false;
  }

  async init() {
    this.renderShell();

    // Tải cài đặt và đồng bộ giao diện sáng/tối
    let settings = await getSettings();
    this.applyTheme(settings.theme);

    // Kiểm tra streak khi mở app (tự dùng băng bảo vệ nếu lỡ 1 ngày)
    const streakCheck = reconcileStreakOnOpen(settings, getLocalDateStr());
    if (streakCheck.usedFreeze || streakCheck.lostStreak || streakCheck.settings.lastStreakCheckDate !== settings.lastStreakCheckDate) {
      settings = await saveSettings(streakCheck.settings);
      if (streakCheck.usedFreeze) {
        showToast('❄️ Đã tự động dùng 1 băng bảo vệ để giữ streak của bạn!', 'info', 4500);
      }
    }

    // Yêu cầu lưu trữ bền vững để trình duyệt không tự xoá IndexedDB
    requestPersistentStorage();

    // Đăng ký Service Worker cho PWA offline (tương thích cả root lẫn subpath GitHub Pages)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
    }

    // Khởi động bộ theo dõi nhắc nhở học tập
    startReminderWatcher();

    await this.refreshBadges();
    await this.navigate('home');
  }

  applyTheme(theme) {
    const t = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#0f172a' : '#0f766e');
  }

  renderShell() {
    const root = document.getElementById('app');
    root.innerHTML = `
      <header class="app-header">
        <div class="header-left">
          <button type="button" class="brand-btn" id="brand-home-btn">
            <span class="brand-glyph hanzi-font">写</span>
            <span class="brand-name">Hán Tự Flow</span>
          </button>
        </div>
        <div class="header-badges">
          <button type="button" class="header-badge due-badge" id="hdr-due-btn" title="Thẻ đến hạn hôm nay">
            Đến hạn: <strong id="hdr-due-count">0</strong>
          </button>
          <div class="header-badge streak-badge" id="hdr-streak-badge" title="Chuỗi ngày liên tiếp">
            🔥 <strong id="hdr-streak-count">0</strong>
          </div>
          <button type="button" class="btn btn-icon btn-soft" id="hdr-theme-btn" aria-label="Đổi chế độ sáng tối" title="Sáng / Tối">
            🌓
          </button>
        </div>
      </header>

      <main class="app-main" id="app-main"></main>

      <div class="more-sheet-backdrop" id="more-sheet-backdrop" style="display:none;">
        <div class="more-sheet" role="dialog" aria-label="Thêm màn hình">
          <div class="more-sheet-head">
            <strong>Chức năng khác</strong>
            <button type="button" class="btn btn-sm btn-soft" id="more-sheet-close">Đóng</button>
          </div>
          <div class="more-sheet-grid">
            ${SCREENS.filter((s) => !s.primary)
              .map(
                (s) => `
              <button type="button" class="btn btn-soft more-nav-item" data-nav="${s.id}">
                <span class="nav-ico">${s.icon}</span>
                <span>${s.label}</span>
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      </div>

      <nav class="bottom-nav" aria-label="Điều hướng chính">
        ${SCREENS.map(
          (s) => `
          <button type="button" class="nav-item ${s.primary ? 'is-primary' : 'is-secondary'}" data-nav="${s.id}">
            <span class="nav-ico">${s.icon}</span>
            <span class="nav-lbl">${s.label}</span>
            ${s.id === 'study' ? '<span class="nav-dot-badge" id="nav-due-dot" style="display:none;">0</span>' : ''}
          </button>
        `
        ).join('')}
        <button type="button" class="nav-item is-more-btn" id="nav-more-btn">
          <span class="nav-ico">☰</span>
          <span class="nav-lbl">Thêm</span>
        </button>
      </nav>
    `;

    root.querySelector('#brand-home-btn')?.addEventListener('click', () => this.navigate('home'));
    root.querySelector('#hdr-due-btn')?.addEventListener('click', () => this.navigate('study'));
    root.querySelector('#hdr-theme-btn')?.addEventListener('click', async () => {
      const s = await getSettings();
      const nextTheme = s.theme === 'dark' ? 'light' : 'dark';
      await saveSettings({ theme: nextTheme });
      this.applyTheme(nextTheme);
    });

    root.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.toggleMoreSheet(false);
        this.navigate(btn.dataset.nav);
      });
    });

    root.querySelector('#nav-more-btn')?.addEventListener('click', () => {
      this.toggleMoreSheet(!this.moreSheetOpen);
    });
    root.querySelector('#more-sheet-close')?.addEventListener('click', () => this.toggleMoreSheet(false));
    root.querySelector('#more-sheet-backdrop')?.addEventListener('click', (e) => {
      if (e.target.id === 'more-sheet-backdrop') this.toggleMoreSheet(false);
    });
  }

  toggleMoreSheet(open) {
    this.moreSheetOpen = open;
    const backdrop = document.getElementById('more-sheet-backdrop');
    if (backdrop) backdrop.style.display = open ? 'flex' : 'none';
  }

  async refreshBadges() {
    const [decks, cards, settings] = await Promise.all([
      getAllDecks(),
      getAllCards(),
      getSettings(),
    ]);
    const dailyLog = await getDailyLog(getLocalDateStr());
    const activeDeckIds = new Set(decks.filter((d) => d.enabled !== false).map((d) => d.id));
    const due = getDueSummary(cards, activeDeckIds, settings.dailyNewLimit, dailyLog.newLearned || 0);

    const dueEl = document.getElementById('hdr-due-count');
    const streakEl = document.getElementById('hdr-streak-count');
    const navDot = document.getElementById('nav-due-dot');

    if (dueEl) dueEl.textContent = String(due.totalPending);
    if (streakEl) streakEl.textContent = String(settings.streak || 0);
    if (navDot) {
      if (due.totalPending > 0) {
        navDot.textContent = due.totalPending > 99 ? '99+' : String(due.totalPending);
        navDot.style.display = 'inline-flex';
      } else {
        navDot.style.display = 'none';
      }
    }
  }

  async navigate(screenId, params = {}) {
    this.currentScreen = screenId;
    this.routeParams = params;

    document.querySelectorAll('[data-nav]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.nav === screenId);
    });

    const isSecondary = SCREENS.some((s) => s.id === screenId && !s.primary);
    document.getElementById('nav-more-btn')?.classList.toggle('active', isSecondary);

    const main = document.getElementById('app-main');
    if (!main) return;
    main.scrollTo({ top: 0 });
    window.scrollTo({ top: 0 });

    if (screenId === 'home') await renderHomeView(main, this);
    else if (screenId === 'decks') await renderDecksView(main, this);
    else if (screenId === 'study') await renderStudyView(main, this, params);
    else if (screenId === 'write') await renderWriteView(main, this, params);
    else if (screenId === 'listen') await renderListenView(main, this);
    else if (screenId === 'progress') await renderProgressView(main, this);
    else if (screenId === 'settings') await renderSettingsView(main, this);
  }
}

const app = new HanziFlowApp();
app.init();
