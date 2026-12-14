/**
 * Màn hình Luyện viết chuyên sâu (2 chế độ):
 * - Chọn lọc từ trong các bộ từ đang bật: Tất cả | Cần luyện (hay sai) | Chưa thuộc.
 * - Viết lần lượt từng chữ trong từ nhiều chữ Hán.
 * - Mặc định từ mới / hay sai mở Chế độ 1 (Có chữ mẫu), từ đã quen mở Chế độ 2 (Không chữ mẫu),
 *   người học vẫn có thể bấm nút chuyển nhanh giữa 2 chế độ bất kỳ lúc nào.
 * - Tự động cập nhật lịch ôn kỹ năng 'writing' và ghi nhận XP / nhật ký viết chữ.
 */

import {
  addReviewRecord,
  getAllCards,
  getAllDecks,
  getDailyLog,
  getSettings,
  saveCard,
  saveDailyLog,
  saveSettings,
} from '../core/db.js';
import {
  claimCompletedQuests,
  computeNextSchedule,
  getLocalDateStr,
  previewIntervalLabels,
  recordStudyForStreak,
} from '../core/srs.js';
import { extractHanziChars } from '../core/pinyin.js';
import { createHanziPracticeWidget } from '../components/hanziCanvas.js';
import { renderBrushSvg } from '../components/illustrations.js';
import { escapeHtml } from './decksView.js';
import { showToast } from '../components/toast.js';

export async function renderWriteView(container, app, routeParams = {}) {
  const [decks, allCards, initialSettings] = await Promise.all([
    getAllDecks(),
    getAllCards(),
    getSettings(),
  ]);

  let settings = initialSettings;
  let selectedDeckId = routeParams.deckId || 'active'; // 'active' = tất cả bộ đang bật | deck.id cụ thể
  const activeDeckIds = new Set(decks.filter((d) => d.enabled !== false).map((d) => d.id));
  const getPoolForSelection = () => {
    const allowedIds =
      selectedDeckId === 'active' ? activeDeckIds : new Set([selectedDeckId]);
    return allCards.filter((c) => allowedIds.has(c.deckId) && extractHanziChars(c.hanzi).length > 0);
  };
  let poolAll = getPoolForSelection();

  if (!poolAll.length && allCards.length === 0) {
    container.innerHTML = `
      <div class="view-stack">
        <section class="card empty-study-card">
          <h1>Chưa có từ vựng để luyện viết</h1>
          <p>Hãy bật bộ từ hoặc nạp bộ mẫu HSK4 trong mục Bộ từ &amp; Nhập.</p>
          <button type="button" class="btn btn-primary btn-lg" id="write-go-decks">📥 Tới Bộ từ &amp; Nhập</button>
        </section>
      </div>
    `;
    container.querySelector('#write-go-decks')?.addEventListener('click', () => app.navigate('decks'));
    return;
  }

  let filterType = routeParams.filter || 'all'; // 'all' | 'needPractice' | 'due'
  let selectedCardId = routeParams.cardId || null;
  let charIndex = 0;
  let widget = null;
  let wordMistakes = 0;
  let wordUsedHint = false;

  const getFilteredList = () => {
    const now = Date.now();
    if (filterType === 'needPractice') {
      const flagged = poolAll.filter((c) => c.needPractice || (c.writing?.recentMistakes || 0) >= 2);
      return flagged.length ? flagged : poolAll;
    }
    if (filterType === 'due') {
      const due = poolAll.filter((c) => !c.writing?.lastReviewedAt || (c.writing?.dueAt || 0) <= now);
      return due.length ? due : poolAll;
    }
    return poolAll;
  };

  function cleanup() {
    if (widget && widget.destroy) {
      widget.destroy();
      widget = null;
    }
  }

  async function saveWritingGrade(card, grade, mistakes) {
    const todayStr = getLocalDateStr();
    const nextSched = computeNextSchedule(card.writing, grade);
    const updatedCard = {
      ...card,
      writing: nextSched,
      needPractice:
        grade === 1 || mistakes >= 4 || nextSched.recentMistakes >= 3
          ? true
          : grade >= 3 && mistakes <= 1
            ? false
            : card.needPractice,
      updatedAt: Date.now(),
    };
    await saveCard(updatedCard);
    Object.assign(card, updatedCard);

    await addReviewRecord({
      cardId: card.id,
      hanzi: card.hanzi,
      skill: 'writing',
      grade,
      correct: grade >= 2,
      date: todayStr,
      timestamp: Date.now(),
    });

    const dailyLog = await getDailyLog(todayStr);
    const xpGain = grade >= 2 ? 20 : 8;
    const charsCount = extractHanziChars(card.hanzi).length;
    const questRes = claimCompletedQuests({
      ...dailyLog,
      xp: (dailyLog.xp || 0) + xpGain,
      cardsReviewed: (dailyLog.cardsReviewed || 0) + 1,
      writtenChars: (dailyLog.writtenChars || 0) + charsCount,
      correctCount: (dailyLog.correctCount || 0) + (grade >= 2 ? 1 : 0),
      totalAttempts: (dailyLog.totalAttempts || 0) + 1,
    });
    await saveDailyLog(questRes.dailyLog);

    const streakRes = recordStudyForStreak(settings, todayStr);
    settings = {
      ...streakRes.settings,
      totalXp: (settings.totalXp || 0) + xpGain + questRes.bonusXp,
    };
    await saveSettings(settings);
    app.refreshBadges();
    showToast(`Đã lưu lịch ôn viết (+${xpGain + questRes.bonusXp} XP)`, 'ok');
  }

  function render() {
    cleanup();
    poolAll = getPoolForSelection();
    if (!poolAll.length) {
      container.innerHTML = `
        <div class="view-stack">
          <section class="card empty-study-card">
            <h1>Không có từ chữ Hán trong bộ đã chọn</h1>
            <p>Hãy chọn bộ từ khác hoặc bật bộ từ trong mục Bộ từ &amp; Nhập.</p>
            <button type="button" class="btn btn-primary btn-lg" id="write-go-decks">📥 Tới Bộ từ &amp; Nhập</button>
          </section>
        </div>
      `;
      container.querySelector('#write-go-decks')?.addEventListener('click', () => app.navigate('decks'));
      return;
    }
    const list = getFilteredList();
    if (!selectedCardId || !list.some((c) => c.id === selectedCardId)) {
      selectedCardId = list[0].id;
      charIndex = 0;
    }
    const cardIdx = list.findIndex((c) => c.id === selectedCardId);
    const card = list[cardIdx];
    const chars = extractHanziChars(card.hanzi);
    if (charIndex >= chars.length) charIndex = 0;

    // Mặc định từ mới hoặc cần luyện dùng Chế độ 1 (trace), từ đã quen dùng Chế độ 2 (recall)
    const defaultMode =
      card.needPractice || !card.writing?.lastReviewedAt || (card.writing?.reps || 0) < 2
        ? 'trace'
        : 'recall';

    const needCount = poolAll.filter((c) => c.needPractice).length;

    container.innerHTML = `
      <div class="view-stack">
        <section class="card">
          <div class="section-head">
            <div class="head-with-art">
              <div class="mini-art-badge">${renderBrushSvg(54)}</div>
              <div>
                <h1>Luyện viết chữ Hán</h1>
                <p class="muted-label">Viết từng chữ theo lưới 田字格 · Hỗ trợ ngón tay &amp; bút cảm ứng</p>
              </div>
            </div>
            <div class="write-nav-btns">
              <button type="button" class="btn btn-soft btn-sm" id="write-prev-word">◀ Từ trước</button>
              <button type="button" class="btn btn-soft btn-sm" id="write-next-word">Từ sau ▶</button>
            </div>
          </div>

          <div class="field-group" style="margin-bottom:8px;">
            <select id="write-deck-select" class="select" aria-label="Chọn bộ từ luyện viết">
              <option value="active" ${selectedDeckId === 'active' ? 'selected' : ''}>📚 Tất cả bộ từ đang bật</option>
              ${decks
                .map(
                  (d) =>
                    `<option value="${d.id}" ${selectedDeckId === d.id ? 'selected' : ''}>📖 ${escapeHtml(d.name)}</option>`
                )
                .join('')}
            </select>
          </div>

          <div class="tab-pills">
            <button type="button" class="tab-pill ${filterType === 'all' ? 'active' : ''}" data-filter="all">Tất cả (${poolAll.length})</button>
            <button type="button" class="tab-pill ${filterType === 'due' ? 'active' : ''}" data-filter="due">Đến hạn</button>
            <button type="button" class="tab-pill ${filterType === 'needPractice' ? 'active' : ''}" data-filter="needPractice">Cần luyện (${needCount})</button>
          </div>

          <div class="word-picker-strip" id="write-word-strip">
            ${list
              .slice(0, 40)
              .map(
                (c) => `
              <button type="button" class="word-chip ${c.id === card.id ? 'active' : ''} ${c.needPractice ? 'need-practice' : ''}" data-cid="${c.id}">
                <span class="hanzi-font">${escapeHtml(c.hanzi)}</span>
                ${c.needPractice ? '<span class="dot-warn" title="Cần luyện"></span>' : ''}
              </button>
            `
              )
              .join('')}
          </div>
        </section>

        <section class="card">
          <div class="char-stepper" id="write-char-stepper">
            ${chars
              .map(
                (ch, idx) => `
              <button type="button" class="step-pill ${idx === charIndex ? 'active' : ''}" data-cidx="${idx}">
                Chữ ${idx + 1}/${chars.length}: <span class="hanzi-font">${escapeHtml(ch)}</span>
              </button>
            `
              )
              .join('')}
          </div>

          <div id="write-canvas-mount"></div>
          <div id="write-sm2-slot" style="display:none;"></div>
        </section>
      </div>
    `;

    // Gắn bộ luyện viết
    wordMistakes = 0;
    wordUsedHint = false;
    const mount = container.querySelector('#write-canvas-mount');
    const sm2Slot = container.querySelector('#write-sm2-slot');

    const showSm2Prompt = (suggested) => {
      const labels = previewIntervalLabels(card.writing);
      sm2Slot.style.display = 'block';
      sm2Slot.innerHTML = `
        <div class="sm2-prompt">Cập nhật lịch ôn viết cho từ <strong class="hanzi-font">${escapeHtml(card.hanzi)}</strong>:</div>
        <div class="sm2-grid">
          <button type="button" class="btn sm2-btn sm2-1 ${suggested === 1 ? 'is-suggested' : ''}" data-grade="1"><strong>Lại</strong><span>${labels[1]}</span></button>
          <button type="button" class="btn sm2-btn sm2-2 ${suggested === 2 ? 'is-suggested' : ''}" data-grade="2"><strong>Khó</strong><span>${labels[2]}</span></button>
          <button type="button" class="btn sm2-btn sm2-3 ${suggested === 3 ? 'is-suggested' : ''}" data-grade="3"><strong>Tốt</strong><span>${labels[3]}</span></button>
          <button type="button" class="btn sm2-btn sm2-4 ${suggested === 4 ? 'is-suggested' : ''}" data-grade="4"><strong>Dễ</strong><span>${labels[4]}</span></button>
        </div>
      `;
      sm2Slot.querySelectorAll('.sm2-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await saveWritingGrade(card, Number(btn.dataset.grade), wordMistakes);
          // Tự chuyển sang từ tiếp theo cho mượt mà
          const nextIdx = (cardIdx + 1) % list.length;
          selectedCardId = list[nextIdx].id;
          charIndex = 0;
          render();
        });
      });
    };

    widget = createHanziPracticeWidget(mount, {
      char: chars[charIndex],
      wordText: card.hanzi,
      meaning: card.meaning,
      pinyin: card.pinyin,
      initialMode: defaultMode,
      stylusOnly: settings.stylusOnly,
      templateOpacity: settings.templateOpacity,
      autoCheck: settings.autoCheckHandwriting,
      topN: settings.topNCandidates,
      useOnlineFallback: settings.useOnlineRecognizeFallback,
      speechRate: settings.speechRate,
      onSettingChange: async (partial) => {
        settings = await saveSettings(partial);
      },
      onCharacterResult: (res) => {
        wordMistakes += res.mistakes || 0;
        if (res.usedHint) wordUsedHint = true;

        if (!res.passed) {
          // Đánh dấu cần luyện nếu nhận diện không đạt ở Chế độ 2
          saveCard({
            ...card,
            needPractice: true,
            writing: {
              ...card.writing,
              recentMistakes: (card.writing?.recentMistakes || 0) + 1,
            },
          });
          return;
        }

        if (charIndex + 1 < chars.length) {
          setTimeout(() => {
            charIndex++;
            render();
          }, 750);
        } else {
          showSm2Prompt(wordUsedHint ? Math.min(2, res.autoGrade) : res.autoGrade);
        }
      },
    });

    // Đổi bộ từ luyện viết
    container.querySelector('#write-deck-select')?.addEventListener('change', (e) => {
      selectedDeckId = e.target.value;
      selectedCardId = null;
      charIndex = 0;
      render();
    });

    // Sự kiện bộ lọc & chuyển từ
    container.querySelectorAll('[data-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        filterType = btn.dataset.filter;
        selectedCardId = null;
        charIndex = 0;
        render();
      });
    });

    container.querySelectorAll('.word-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCardId = btn.dataset.cid;
        charIndex = 0;
        render();
      });
    });

    container.querySelectorAll('[data-cidx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        charIndex = Number(btn.dataset.cidx);
        render();
      });
    });

    container.querySelector('#write-prev-word')?.addEventListener('click', () => {
      const prevIdx = (cardIdx - 1 + list.length) % list.length;
      selectedCardId = list[prevIdx].id;
      charIndex = 0;
      render();
    });

    container.querySelector('#write-next-word')?.addEventListener('click', () => {
      const nextIdx = (cardIdx + 1) % list.length;
      selectedCardId = list[nextIdx].id;
      charIndex = 0;
      render();
    });
  }

  render();
}
