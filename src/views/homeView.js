/**
 * Màn hình Trang chủ:
 * - Hiển thị mục tiêu hôm nay (XP hoặc thẻ), chuỗi ngày streak & băng bảo vệ.
 * - 3 nhiệm vụ nhỏ hằng ngày.
 * - Thống kê thẻ đến hạn (Đọc / Viết / Từ mới) và nút "Bắt đầu học" nổi bật.
 * - Gợi ý nạp nhanh bộ từ mẫu HSK4 nếu người học chưa có từ vựng nào.
 */

import { getAllCards, getAllDecks, getDailyLog, getSettings } from '../core/db.js';
import { getDailyQuests, getDueSummary, getGoalProgress, getLocalDateStr } from '../core/srs.js';
import { importRowsAsDeck, parseTextTable, prepareImportPreview } from '../core/importer.js';
import { renderPandaMascotSvg } from '../components/illustrations.js';
import { showToast } from '../components/toast.js';

export async function renderHomeView(container, app) {
  const [decks, cards, settings] = await Promise.all([
    getAllDecks(),
    getAllCards(),
    getSettings(),
  ]);
  const todayStr = getLocalDateStr();
  const dailyLog = await getDailyLog(todayStr);

  const activeDeckIds = new Set(decks.filter((d) => d.enabled !== false).map((d) => d.id));
  const due = getDueSummary(cards, activeDeckIds, settings.dailyNewLimit, dailyLog.newLearned || 0);
  const goal = getGoalProgress(dailyLog, settings);
  const quests = getDailyQuests(dailyLog);
  const needPracticeCount = cards.filter((c) => activeDeckIds.has(c.deckId) && c.needPractice).length;

  container.innerHTML = `
    <div class="view-stack">
      <section class="hero-card card card-illustrated">
        <div class="hero-top">
          <div class="hero-mascot-row">
            <div class="hero-mascot">${renderPandaMascotSvg(84)}</div>
            <div>
              <div class="muted-label">Mục tiêu hôm nay · Mức ${goal.label}</div>
              <h1 class="hero-title">${goal.current} / ${goal.target} ${goal.unitLabel}</h1>
            </div>
          </div>
          <div class="streak-cluster">
            <div class="stat-pill streak-pill" title="Chuỗi ngày học liên tiếp">
              🔥 <strong>${settings.streak || 0}</strong> ngày
            </div>
            <div class="stat-pill freeze-pill" title="Băng bảo vệ streak (tối đa 2)">
              ❄️ <strong>${settings.streakFreezes || 0}</strong>/2
            </div>
          </div>
        </div>

        <div class="progress-track lg">
          <div class="progress-fill ${goal.achieved ? 'is-done' : ''}" style="width:${goal.pct}%"></div>
        </div>
        <div class="hero-sub">
          <span>${goal.achieved ? '🎉 Tuyệt vời! Bạn đã đạt mục tiêu hôm nay.' : `Còn ${Math.max(0, goal.target - goal.current)} ${goal.unitLabel} nữa là hoàn thành mục tiêu.`}</span>
          <span>Tổng XP: <strong>${settings.totalXp || 0}</strong></span>
        </div>

        <div class="hero-actions">
          <button type="button" class="btn btn-primary btn-lg btn-block" id="home-start-study">
            ▶ Bắt đầu học (${due.totalPending} lượt chờ)
          </button>
          <div class="quick-grid-2">
            <button type="button" class="btn btn-soft btn-lg" id="home-go-write">
              ✍️ Luyện viết ${needPracticeCount > 0 ? `(${needPracticeCount} cần luyện)` : ''}
            </button>
            <button type="button" class="btn btn-soft btn-lg" id="home-go-listen">
              🎧 Luyện nghe
            </button>
          </div>
        </div>
      </section>

      ${
        cards.length === 0
          ? `
        <section class="card onboarding-card">
          <h2>Chào mừng bạn đến với Hán Tự Flow 👋</h2>
          <p>Bạn chưa có từ vựng nào trên máy. Bạn có thể nạp ngay <strong>22 từ vựng HSK4 mẫu</strong> để trải nghiệm học viết tay và lặp lại ngắt quãng ngay lập tức, hoặc nhập từ Google Sheet của riêng bạn.</p>
          <div class="quick-grid-2">
            <button type="button" class="btn btn-primary" id="home-load-sample">✨ Nạp bộ mẫu HSK4 (22 từ)</button>
            <button type="button" class="btn btn-soft" id="home-go-import">📥 Nhập từ Google Sheet / File</button>
          </div>
        </section>
      `
          : ''
      }

      <section class="card">
        <div class="section-head">
          <h2>Lịch ôn hôm nay</h2>
          <span class="badge">${activeDeckIds.size} bộ từ đang bật</span>
        </div>
        <div class="due-grid-3">
          <div class="due-box">
            <div class="due-num">${due.dueReading}</div>
            <div class="due-lbl">Ôn đọc &amp; nghĩa</div>
          </div>
          <div class="due-box">
            <div class="due-num">${due.dueWriting}</div>
            <div class="due-lbl">Ôn viết chữ Hán</div>
          </div>
          <div class="due-box">
            <div class="due-num">${due.newTodayCount}</div>
            <div class="due-lbl">Từ mới hôm nay</div>
          </div>
        </div>
      </section>

      <section class="card">
        <div class="section-head">
          <h2>3 nhiệm vụ nhỏ hôm nay</h2>
          <span class="muted-label">${quests.filter((q) => q.done).length}/3 hoàn thành</span>
        </div>
        <div class="quest-list">
          ${quests
            .map(
              (q) => `
            <div class="quest-item ${q.done ? 'is-done' : ''}">
              <div class="quest-info">
                <div class="quest-title">${q.done ? '✅' : '🎯'} ${q.title}</div>
                <div class="quest-sub">+${q.rewardXp} XP thưởng</div>
              </div>
              <div class="quest-progress">
                <span>${q.current}/${q.target}</span>
                <div class="progress-track sm">
                  <div class="progress-fill" style="width:${Math.round((q.current / q.target) * 100)}%"></div>
                </div>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      </section>
    </div>
  `;

  container.querySelector('#home-start-study')?.addEventListener('click', () => {
    if (activeDeckIds.size === 0 || cards.length === 0) {
      showToast('Hãy nạp hoặc bật ít nhất 1 bộ từ trước khi học.', 'warn');
      app.navigate('decks');
      return;
    }
    app.navigate('study', { autoStart: true });
  });

  container.querySelector('#home-go-write')?.addEventListener('click', () => app.navigate('write'));
  container.querySelector('#home-go-listen')?.addEventListener('click', () => app.navigate('listen'));
  container.querySelector('#home-go-import')?.addEventListener('click', () => app.navigate('decks'));

  container.querySelector('#home-load-sample')?.addEventListener('click', async () => {
    try {
      const res = await fetch(`${import.meta.env.BASE_URL}sample/vocab-sample.csv`);
      if (!res.ok) throw new Error('Không tải được file mẫu.');
      const text = await res.text();
      const { rows } = parseTextTable(text);
      const preview = prepareImportPreview(rows);
      const result = await importRowsAsDeck({
        deckName: 'HSK4 Mẫu (22 từ)',
        sourceType: 'sample',
        mapping: preview.mapping,
        dataRows: preview.dataRows,
      });
      showToast(`Đã nạp ${result.addedCount} từ mẫu HSK4!`, 'ok');
      app.refreshBadges();
      renderHomeView(container, app);
    } catch (err) {
      showToast(err.message || 'Lỗi nạp dữ liệu mẫu', 'error');
    }
  });
}
