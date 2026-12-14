/**
 * Màn hình Tiến độ:
 * - Thống kê số từ theo 3 trạng thái: Mới / Đang học / Đã thuộc.
 * - Biểu đồ độ chính xác theo tuần (7 ngày gần nhất).
 * - Bản đồ nhiệt (Heatmap) lịch học 12 tuần gần nhất.
 * - Danh sách "Từ hay sai" kèm nút "Luyện lại từ sai".
 */

import { getAllCards, getAllDecks, getAllDailyLogs, getSettings } from '../core/db.js';
import { addDaysToDateStr, getCardStatus, getLocalDateStr } from '../core/srs.js';
import { speakChinese } from '../core/audio.js';
import { escapeHtml } from './decksView.js';

export async function renderProgressView(container, app) {
  const [decks, allCards, dailyLogs, settings] = await Promise.all([
    getAllDecks(),
    getAllCards(),
    getAllDailyLogs(),
    getSettings(),
  ]);

  const activeDeckIds = new Set(decks.filter((d) => d.enabled !== false).map((d) => d.id));
  const activeCards = allCards.filter((c) => activeDeckIds.has(c.deckId));

  // Thống kê theo trạng thái từ
  const counts = { new: 0, learning: 0, mastered: 0 };
  for (const c of activeCards) {
    counts[getCardStatus(c)]++;
  }

  // Bản đồ nhật ký theo YYYY-MM-DD
  const logMap = new Map(dailyLogs.map((l) => [l.date, l]));
  const todayStr = getLocalDateStr();

  // 7 ngày gần nhất cho biểu đồ độ chính xác tuần
  const weekDays = [];
  for (let i = 6; i >= 0; i--) {
    const dStr = addDaysToDateStr(todayStr, -i);
    const log = logMap.get(dStr);
    const acc =
      log && log.totalAttempts > 0 ? Math.round((log.correctCount / log.totalAttempts) * 100) : null;
    const [, mm, dd] = dStr.split('-');
    weekDays.push({
      date: dStr,
      shortLabel: `${dd}/${mm}`,
      acc,
      xp: log?.xp || 0,
      cards: log?.cardsReviewed || 0,
    });
  }

  // 84 ngày (12 tuần) cho Heatmap
  const heatmapDays = [];
  for (let i = 83; i >= 0; i--) {
    const dStr = addDaysToDateStr(todayStr, -i);
    const log = logMap.get(dStr);
    const xp = log?.xp || 0;
    const level = xp === 0 ? 0 : xp < 25 ? 1 : xp < 60 ? 2 : xp < 110 ? 3 : 4;
    heatmapDays.push({ date: dStr, xp, level, cards: log?.cardsReviewed || 0 });
  }

  // Danh sách từ hay sai / cần luyện
  const troubleCards = activeCards
    .map((c) => {
      const wrongs = (c.reading?.wrongCount || 0) + (c.writing?.wrongCount || 0) + (c.writing?.lapses || 0);
      return { card: c, score: wrongs + (c.needPractice ? 3 : 0) };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 20);

  container.innerHTML = `
    <div class="view-stack">
      <section class="card">
        <div class="section-head">
          <h1>Tiến độ học tập</h1>
          <div class="streak-cluster">
            <span class="stat-pill streak-pill">🔥 ${settings.streak || 0} ngày</span>
            <span class="stat-pill">🏆 Kỷ lục ${settings.longestStreak || 0} ngày</span>
          </div>
        </div>

        <div class="due-grid-3">
          <div class="due-box">
            <div class="due-num">${counts.new}</div>
            <div class="due-lbl">Mới</div>
          </div>
          <div class="due-box">
            <div class="due-num">${counts.learning}</div>
            <div class="due-lbl">Đang học</div>
          </div>
          <div class="due-box">
            <div class="due-num">${counts.mastered}</div>
            <div class="due-lbl">Đã thuộc</div>
          </div>
        </div>
      </section>

      <section class="card">
        <h2>Độ chính xác 7 ngày gần nhất</h2>
        <div class="week-chart">
          ${weekDays
            .map(
              (d) => `
            <div class="week-col">
              <div class="week-bar-val">${d.acc !== null ? `${d.acc}%` : '—'}</div>
              <div class="week-bar-track">
                <div class="week-bar-fill" style="height:${d.acc ?? 4}%; opacity:${d.acc !== null ? 1 : 0.2}"></div>
              </div>
              <div class="week-bar-lbl">${d.shortLabel}</div>
            </div>
          `
            )
            .join('')}
        </div>
      </section>

      <section class="card">
        <div class="section-head">
          <h2>Lịch sử luyện tập (12 tuần)</h2>
          <div class="heatmap-legend">
            <span>Ít</span>
            <i class="hm-cell lv-0"></i>
            <i class="hm-cell lv-1"></i>
            <i class="hm-cell lv-2"></i>
            <i class="hm-cell lv-3"></i>
            <i class="hm-cell lv-4"></i>
            <span>Nhiều</span>
          </div>
        </div>
        <div class="heatmap-grid">
          ${heatmapDays
            .map(
              (d) =>
                `<div class="hm-cell lv-${d.level}" title="${d.date}: ${d.xp} XP · ${d.cards} thẻ"></div>`
            )
            .join('')}
        </div>
      </section>

      <section class="card">
        <div class="section-head">
          <div>
            <h2>Từ hay sai &amp; cần luyện</h2>
            <p class="muted-label">Tập trung ôn lại các từ thường quên hoặc viết nhầm nét.</p>
          </div>
          ${
            troubleCards.length
              ? `<button type="button" class="btn btn-primary" id="btn-drill-wrong">🔁 Luyện lại từ sai</button>`
              : ''
          }
        </div>

        ${
          troubleCards.length === 0
            ? '<div class="empty-box">Chưa có từ nào hay sai. Hãy duy trì luyện viết và ôn thẻ nhé!</div>'
            : `
          <div class="word-mini-list">
            ${troubleCards
              .map(
                ({ card, score }) => `
              <div class="word-mini-row">
                <button type="button" class="btn btn-icon btn-soft prog-speak" data-text="${escapeHtml(card.hanzi)}">🔊</button>
                <div class="word-mini-hanzi hanzi-font">${escapeHtml(card.hanzi)}</div>
                <div class="word-mini-body">
                  <div><strong>${escapeHtml(card.pinyin)}</strong> · ${escapeHtml(card.meaning)}</div>
                  <div class="muted-label">
                    Sai đọc: ${card.reading?.wrongCount || 0} · Sai viết: ${card.writing?.wrongCount || 0}
                    ${card.needPractice ? ' · <span style="color:var(--warn);">Cần luyện viết</span>' : ''}
                  </div>
                </div>
                <button type="button" class="btn btn-sm btn-soft prog-write-one" data-cid="${card.id}">✍️ Viết</button>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      </section>
    </div>
  `;

  container.querySelector('#btn-drill-wrong')?.addEventListener('click', () => {
    app.navigate('study', { mode: 'wrong' });
  });

  container.querySelectorAll('.prog-speak').forEach((btn) => {
    btn.addEventListener('click', () => speakChinese(btn.dataset.text));
  });

  container.querySelectorAll('.prog-write-one').forEach((btn) => {
    btn.addEventListener('click', () => {
      app.navigate('write', { filter: 'needPractice', cardId: btn.dataset.cid });
    });
  });
}
