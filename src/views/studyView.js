/**
 * Màn hình Học (Phiên học hỗn hợp Duolingo + SM-2):
 * - Chọn thẻ đến hạn (cả Đọc & Viết) và từ mới trong giới hạn hằng ngày (mặc định 10).
 * - Từ mới được giới thiệu trước (chữ, pinyin, nghĩa, ví dụ, phát âm, animation thứ tự nét).
 * - Xen kẽ đa dạng bài tập: Flashcard vuốt/lật, Trắc nghiệm 4 đáp án (Hán->Nghĩa, Nghĩa->Hán),
 *   Chọn pinyin/thanh điệu, Ghép cặp, Nghe->Chọn nghĩa, Nghe->Viết (tay hoặc gõ pinyin), Viết tay.
 * - Phản hồi đúng/sai tức thì (màu + âm thanh + rung), lặp lại câu sai ở cuối phiên.
 * - Cập nhật riêng lịch ôn kỹ năng 'reading' và 'writing' qua 4 nút Lại / Khó / Tốt / Dễ.
 */

import HanziWriter from 'hanzi-writer';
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
  isSkillDue,
  isSkillNew,
  previewIntervalLabels,
  recordStudyForStreak,
} from '../core/srs.js';
import { buildToneDistractors, extractHanziChars, isPinyinMatch } from '../core/pinyin.js';
import { playFeedbackSound, speakChinese, triggerVibration } from '../core/audio.js';
import { createHanziPracticeWidget, loadHanziWriterData } from '../components/hanziCanvas.js';
import { renderTrophySvg } from '../components/illustrations.js';
import { escapeHtml } from './decksView.js';
import { showToast } from '../components/toast.js';

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function isCardLearned(card) {
  return Boolean(card.reading?.lastReviewedAt || card.writing?.lastReviewedAt);
}

function isCardTrouble(card) {
  return Boolean(
    card.needPractice ||
      (card.reading?.lapses || 0) > 0 ||
      (card.writing?.lapses || 0) > 0 ||
      (card.reading?.wrongCount || 0) > 0 ||
      (card.writing?.wrongCount || 0) > 0
  );
}

/**
 * Xây dựng hàng đợi bài tập theo đúng lựa chọn của người học:
 * - scope: 'unlearned' (Học tiếp từ chưa học) | 'learned' (Ôn tập từ đã học) | 'smart' (SM-2) | 'wrong' (Hay sai)
 * - types: { flashcard, handwrite, match, listen }
 * - wordLimit: số từ muốn học (0 = tất cả)
 */
function buildCustomStudyQueue(cards, targetDeckIds, settings, dailyLog, config) {
  const now = Date.now();
  const deckCards = cards.filter((c) => targetDeckIds.has(c.deckId));
  if (!deckCards.length) return [];

  if (config.scope === 'smart') {
    return buildSmartStudyQueue(deckCards, settings, dailyLog, config.types, config.wordLimit);
  }

  let selected = [];
  if (config.scope === 'unlearned') {
    // Giữ nguyên thứ tự bộ từ để "Học tiếp" đi tuần tự các từ chưa học
    selected = deckCards.filter((c) => !isCardLearned(c));
  } else if (config.scope === 'learned') {
    // Ưu tiên từ đã học đến hạn / hay sai trước
    selected = deckCards
      .filter((c) => isCardLearned(c))
      .sort((a, b) => {
        const aDue = Math.min(a.reading?.dueAt || Infinity, a.writing?.dueAt || Infinity);
        const bDue = Math.min(b.reading?.dueAt || Infinity, b.writing?.dueAt || Infinity);
        if (a.needPractice !== b.needPractice) return Number(Boolean(b.needPractice)) - Number(Boolean(a.needPractice));
        return aDue - bDue;
      });
  } else if (config.scope === 'wrong') {
    const trouble = deckCards.filter(isCardTrouble);
    selected = trouble.length ? trouble : deckCards;
  }

  if (!selected.length) return [];

  const limit = config.wordLimit > 0 ? config.wordLimit : selected.length;
  const chosenCards = selected.slice(0, limit);
  const queue = [];

  chosenCards.forEach((card, idx) => {
    const learned = isCardLearned(card);
    if (config.includeIntro && !learned) {
      queue.push({ kind: 'intro', card, skill: 'reading', isNew: true });
    }
    if (config.types.flashcard) {
      queue.push({ kind: 'flashcard', card, skill: 'reading', isNew: !learned });
    }
    if (config.types.listen) {
      const listenKinds = ['mcq_pinyin', 'listen_meaning', 'listen_write'];
      const lk = listenKinds[idx % listenKinds.length];
      queue.push({
        kind: lk,
        card,
        skill: lk === 'listen_write' ? 'writing' : 'reading',
        isNew: !learned,
      });
    }
    if (config.types.handwrite && extractHanziChars(card.hanzi).length > 0) {
      const preferredMode =
        !card.writing?.lastReviewedAt || card.needPractice || (card.writing?.reps || 0) < 2
          ? 'trace'
          : 'recall';
      queue.push({ kind: 'handwrite', card, skill: 'writing', isNew: !learned, preferredMode });
    }
  });

  // Tạo các lượt Nối nghĩa (ghép cặp Hán <-> Nghĩa theo nhóm 2-4 từ, hoặc trắc nghiệm nếu chỉ có 1 từ)
  if (config.types.match) {
    if (chosenCards.length >= 2) {
      const matchBatches = [];
      for (let i = 0; i < chosenCards.length; i += 4) {
        let batch = chosenCards.slice(i, i + 4);
        if (batch.length === 1 && chosenCards.length >= 2) {
          batch = chosenCards.slice(-2);
        }
        matchBatches.push({
          kind: 'match_pairs',
          card: batch[0],
          pairCards: batch,
          skill: 'reading',
          isNew: !isCardLearned(batch[0]),
        });
      }
      // Nếu có các dạng bài khác thì xen kẽ Nối nghĩa hợp lý, nếu chỉ chọn Nối nghĩa thì xếp nối tiếp
      if (queue.length === 0) {
        queue.push(...matchBatches);
      } else {
        matchBatches.forEach((mb, bIdx) => {
          const pos = Math.min(queue.length, (bIdx + 1) * 3);
          queue.splice(pos, 0, mb);
        });
      }
    } else if (chosenCards.length === 1) {
      queue.push({
        kind: 'mcq_hanzi_meaning',
        card: chosenCards[0],
        skill: 'reading',
        isNew: !isCardLearned(chosenCards[0]),
      });
    }
  }

  return queue;
}

/**
 * Xây dựng hàng đợi thông minh SM-2 (~5-10 phút).
 */
function buildSmartStudyQueue(pool, settings, dailyLog, types = { flashcard: true, handwrite: true, match: true, listen: true }, wordLimit = 0) {
  const now = Date.now();
  if (!pool.length) return [];

  const prioritizeNeedPractice = (list) =>
    [...list].sort((a, b) => Number(Boolean(b.needPractice)) - Number(Boolean(a.needPractice)));

  const dueReading = prioritizeNeedPractice(pool.filter((c) => isSkillDue(c, 'reading', now)));
  const dueWriting = prioritizeNeedPractice(pool.filter((c) => isSkillDue(c, 'writing', now)));
  const newCards = prioritizeNeedPractice(
    pool.filter((c) => isSkillNew(c, 'reading') || isSkillNew(c, 'writing'))
  );

  const remainingNew = Math.max(0, (settings.dailyNewLimit ?? 10) - (dailyLog.newLearned || 0));
  const maxNew = wordLimit > 0 ? Math.min(wordLimit, remainingNew) : Math.min(4, remainingNew);
  const pickedNew = newCards.slice(0, maxNew);

  const queue = [];
  const readingExerciseTypes = [];
  if (types.flashcard) readingExerciseTypes.push('flashcard');
  if (types.match) readingExerciseTypes.push('mcq_hanzi_meaning', 'mcq_meaning_hanzi');
  if (types.listen) readingExerciseTypes.push('mcq_pinyin', 'listen_meaning');
  if (!readingExerciseTypes.length) readingExerciseTypes.push('flashcard');

  pickedNew.forEach((card, idx) => {
    queue.push({ kind: 'intro', card, skill: 'reading', isNew: true });
    const firstCheckType = readingExerciseTypes[idx % readingExerciseTypes.length];
    queue.push({ kind: firstCheckType, card, skill: 'reading', isNew: true });
    if (types.handwrite && extractHanziChars(card.hanzi).length) {
      queue.push({ kind: 'handwrite', card, skill: 'writing', isNew: true, preferredMode: 'trace' });
    }
  });

  dueReading.slice(0, 6).forEach((card, idx) => {
    const type = readingExerciseTypes[idx % readingExerciseTypes.length];
    queue.push({ kind: type, card, skill: 'reading', isNew: false });
  });

  if (types.handwrite) {
    dueWriting.slice(0, 4).forEach((card) => {
      if (!extractHanziChars(card.hanzi).length) return;
      const preferredMode = card.needPractice || (card.writing?.reps || 0) < 2 ? 'trace' : 'recall';
      queue.push({ kind: 'handwrite', card, skill: 'writing', isNew: false, preferredMode });
    });
  }

  if (queue.length === 0) {
    const fallback = shuffle(pool).slice(0, wordLimit > 0 ? Math.min(wordLimit, pool.length) : Math.min(6, pool.length));
    fallback.forEach((card, idx) => {
      if (idx === 0 && isSkillNew(card, 'reading')) {
        queue.push({ kind: 'intro', card, skill: 'reading', isNew: false });
      }
      const type = readingExerciseTypes[idx % readingExerciseTypes.length];
      queue.push({ kind: type, card, skill: 'reading', isNew: false });
      if (types.handwrite && idx % 2 === 0 && extractHanziChars(card.hanzi).length) {
        const preferredMode = card.needPractice || (card.writing?.reps || 0) < 2 ? 'trace' : 'recall';
        queue.push({ kind: 'handwrite', card, skill: 'writing', isNew: false, preferredMode });
      }
    });
  }

  if (types.match && pool.length >= 4 && queue.length >= 2) {
    const pairCards = shuffle(pool).slice(0, 4);
    const insertAt = Math.min(3, queue.length);
    queue.splice(insertAt, 0, {
      kind: 'match_pairs',
      card: pairCards[0],
      pairCards,
      skill: 'reading',
      isNew: false,
    });
  }

  return queue;
}

export async function renderStudyView(container, app, routeParams = {}) {
  const [decks, allCards, settings] = await Promise.all([
    getAllDecks(),
    getAllCards(),
    getSettings(),
  ]);
  const todayStr = getLocalDateStr();
  let dailyLog = await getDailyLog(todayStr);
  let latestSettings = settings;

  const enabledDeckIds = new Set(decks.filter((d) => d.enabled !== false).map((d) => d.id));
  if (!decks.length || !allCards.length) {
    container.innerHTML = `
      <div class="view-stack">
        <section class="card empty-study-card">
          <h1>Chưa có từ vựng để học</h1>
          <p>Bạn cần nạp ít nhất một bộ từ hoặc nạp bộ mẫu HSK4 để bắt đầu phiên học.</p>
          <button type="button" class="btn btn-primary btn-lg" id="study-go-decks">📥 Tới Bộ từ &amp; Nhập</button>
        </section>
      </div>
    `;
    container.querySelector('#study-go-decks')?.addEventListener('click', () => app.navigate('decks'));
    return;
  }

  // Cấu hình phiên học (có thể chọn ngay khi vào Học hoặc từ nút Ôn bộ này)
  const studyConfig = {
    deckId: routeParams.deckId || 'active', // 'active' | deck.id
    scope:
      routeParams.mode === 'wrong'
        ? 'wrong'
        : routeParams.scope || (routeParams.deckId ? 'unlearned' : 'smart'),
    wordLimit: Number(routeParams.wordLimit ?? 10),
    includeIntro: routeParams.includeIntro ?? false,
    types: {
      flashcard: routeParams.types?.flashcard ?? true,
      handwrite: routeParams.types?.handwrite ?? true,
      match: routeParams.types?.match ?? true,
      listen: routeParams.types?.listen ?? Boolean(routeParams.autoStart),
    },
  };

  const getSelectedDeckIds = () => {
    if (studyConfig.deckId !== 'active') return new Set([studyConfig.deckId]);
    return enabledDeckIds.size ? enabledDeckIds : new Set(decks.map((d) => d.id));
  };

  // Nếu mở từ nút Trang chủ ("Bắt đầu học") hoặc "Luyện lại từ sai" thì vào học ngay
  if (routeParams.autoStart || routeParams.mode === 'wrong') {
    const quickQueue = buildCustomStudyQueue(allCards, getSelectedDeckIds(), settings, dailyLog, studyConfig);
    if (quickQueue.length) {
      await runStudySession(quickQueue);
      return;
    }
  }

  renderSetupScreen();

  function renderSetupScreen() {
    const selectedIds = getSelectedDeckIds();
    const deckPool = allCards.filter((c) => selectedIds.has(c.deckId));
    const unlearnedCount = deckPool.filter((c) => !isCardLearned(c)).length;
    const learnedCount = deckPool.filter((c) => isCardLearned(c)).length;
    const wrongCount = deckPool.filter(isCardTrouble).length;

    // Nếu người dùng chọn "Chưa học" nhưng hết từ mới, gợi ý chuyển nhưng vẫn hiển thị rõ số lượng
    const previewQueue = buildCustomStudyQueue(allCards, selectedIds, settings, dailyLog, studyConfig);
    const hasAnyType = Object.values(studyConfig.types).some(Boolean);
    const scopeCount =
      studyConfig.scope === 'unlearned'
        ? unlearnedCount
        : studyConfig.scope === 'learned'
          ? learnedCount
          : studyConfig.scope === 'wrong'
            ? wrongCount
            : deckPool.length;
    const effectiveWordCount =
      studyConfig.wordLimit > 0 ? Math.min(studyConfig.wordLimit, scopeCount) : scopeCount;

    container.innerHTML = `
      <div class="view-stack">
        <section class="card card-illustrated">
          <div class="section-head">
            <div>
              <h1>Tuỳ chọn phiên ôn tập</h1>
              <p class="muted-label">Chọn bộ từ, dạng bài (Flashcard, Viết chữ, Nối nghĩa), số từ và học tiếp hay ôn lại.</p>
            </div>
          </div>

          <div class="field-group">
            <label class="field-label" for="study-cfg-deck">📚 Bộ từ muốn học</label>
            <select id="study-cfg-deck" class="select">
              <option value="active" ${studyConfig.deckId === 'active' ? 'selected' : ''}>Tất cả bộ từ đang bật (${allCards.filter((c) => enabledDeckIds.has(c.deckId)).length} từ)</option>
              ${decks
                .map((d) => {
                  const cnt = allCards.filter((c) => c.deckId === d.id).length;
                  return `<option value="${d.id}" ${studyConfig.deckId === d.id ? 'selected' : ''}>${escapeHtml(d.name)} (${cnt} từ)</option>`;
                })
                .join('')}
            </select>
          </div>

          <div class="field-group">
            <div class="field-label">🎯 Chọn nhóm từ</div>
            <div class="setup-scope-grid">
              <button type="button" class="btn setup-chip ${studyConfig.scope === 'unlearned' ? 'active' : ''}" data-scope="unlearned">
                🆕 Học tiếp (chưa học) <span>${unlearnedCount} từ</span>
              </button>
              <button type="button" class="btn setup-chip ${studyConfig.scope === 'learned' ? 'active' : ''}" data-scope="learned">
                🔁 Ôn tập (đã học) <span>${learnedCount} từ</span>
              </button>
              <button type="button" class="btn setup-chip ${studyConfig.scope === 'smart' ? 'active' : ''}" data-scope="smart">
                ✨ Thông minh (SM-2) <span>${deckPool.length} từ</span>
              </button>
              <button type="button" class="btn setup-chip ${studyConfig.scope === 'wrong' ? 'active' : ''}" data-scope="wrong">
                ⚠️ Từ hay sai <span>${wrongCount} từ</span>
              </button>
            </div>
          </div>

          <div class="field-group">
            <div class="field-label">🧩 Chọn dạng bài học (chọn 1 hoặc nhiều)</div>
            <div class="setup-types-grid">
              <label class="setup-type-card ${studyConfig.types.flashcard ? 'active' : ''}">
                <input type="checkbox" class="cfg-type-chk" data-type="flashcard" ${studyConfig.types.flashcard ? 'checked' : ''} />
                <span>🃏 Flashcard</span>
              </label>
              <label class="setup-type-card ${studyConfig.types.handwrite ? 'active' : ''}">
                <input type="checkbox" class="cfg-type-chk" data-type="handwrite" ${studyConfig.types.handwrite ? 'checked' : ''} />
                <span>✍️ Viết chữ</span>
              </label>
              <label class="setup-type-card ${studyConfig.types.match ? 'active' : ''}">
                <input type="checkbox" class="cfg-type-chk" data-type="match" ${studyConfig.types.match ? 'checked' : ''} />
                <span>🔗 Nối nghĩa</span>
              </label>
              <label class="setup-type-card ${studyConfig.types.listen ? 'active' : ''}">
                <input type="checkbox" class="cfg-type-chk" data-type="listen" ${studyConfig.types.listen ? 'checked' : ''} />
                <span>🎧 Nghe &amp; Pinyin</span>
              </label>
            </div>
          </div>

          <div class="field-group">
            <div class="field-label">🔢 Số từ muốn học</div>
            <div class="setup-limit-row">
              ${[5, 10, 15, 20, 0]
                .map(
                  (num) => `
                <button type="button" class="btn btn-sm limit-chip ${studyConfig.wordLimit === num ? 'active' : ''}" data-limit="${num}">
                  ${num === 0 ? 'Tất cả' : `${num} từ`}
                </button>
              `
                )
                .join('')}
              <input type="number" id="study-cfg-limit" class="input input-num" min="1" max="200" value="${studyConfig.wordLimit || deckPool.length}" aria-label="Số từ tuỳ chỉnh" />
            </div>
          </div>

          ${
            studyConfig.scope === 'unlearned'
              ? `
            <label class="hw-check-pill" style="margin-bottom:12px;">
              <input type="checkbox" id="study-cfg-intro" ${studyConfig.includeIntro ? 'checked' : ''} />
              <span>Hiện thẻ làm quen &amp; thứ tự nét trước khi kiểm tra</span>
            </label>
          `
              : ''
          }

          ${
            !hasAnyType
              ? '<div class="alert-box alert-error">Vui lòng chọn ít nhất 1 dạng bài học (Flashcard, Viết chữ, Nối nghĩa hoặc Nghe).</div>'
              : scopeCount === 0
                ? `<div class="alert-box alert-error">${
                    studyConfig.scope === 'unlearned'
                      ? 'Bạn đã học hết các từ trong bộ này rồi! Hãy chọn "Ôn tập (đã học)" để ôn lại.'
                      : studyConfig.scope === 'learned'
                        ? 'Chưa có từ nào đã học trong bộ này. Hãy chọn "Học tiếp (chưa học)" trước nhé.'
                        : 'Không có từ nào phù hợp với lựa chọn hiện tại.'
                  }</div>`
                : ''
          }

          <button type="button" class="btn btn-primary btn-lg btn-block" id="study-start-custom" ${
            !hasAnyType || previewQueue.length === 0 ? 'disabled' : ''
          }>
            ▶ Bắt đầu học (${effectiveWordCount} từ · ${previewQueue.length} lượt)
          </button>
        </section>
      </div>
    `;

    container.querySelector('#study-cfg-deck')?.addEventListener('change', (e) => {
      studyConfig.deckId = e.target.value;
      renderSetupScreen();
    });

    container.querySelectorAll('[data-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        studyConfig.scope = btn.dataset.scope;
        renderSetupScreen();
      });
    });

    container.querySelectorAll('.cfg-type-chk').forEach((chk) => {
      chk.addEventListener('change', () => {
        studyConfig.types[chk.dataset.type] = chk.checked;
        renderSetupScreen();
      });
    });

    container.querySelectorAll('[data-limit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        studyConfig.wordLimit = Number(btn.dataset.limit);
        renderSetupScreen();
      });
    });

    container.querySelector('#study-cfg-limit')?.addEventListener('change', (e) => {
      const v = Math.max(1, Math.min(200, Number(e.target.value) || 10));
      studyConfig.wordLimit = v;
      renderSetupScreen();
    });

    container.querySelector('#study-cfg-intro')?.addEventListener('change', (e) => {
      studyConfig.includeIntro = e.target.checked;
      renderSetupScreen();
    });

    container.querySelector('#study-start-custom')?.addEventListener('click', async () => {
      const q = buildCustomStudyQueue(allCards, getSelectedDeckIds(), settings, dailyLog, studyConfig);
      if (!q.length) return;
      await runStudySession(q);
    });
  }

  async function runStudySession(queue) {
    const targetDeckIds = getSelectedDeckIds();
    const targetDeck = studyConfig.deckId !== 'active' ? decks.find((d) => d.id === studyConfig.deckId) : null;
    const activePool = allCards.filter((c) => targetDeckIds.has(c.deckId));
    const sessionStartTime = Date.now();
    let currentIndex = 0;
    let initialTotal = queue.length;
    let sessionXp = 0;
    let correctCount = 0;
    let attemptCount = 0;
    let activeWidget = null;
    let currentSettings = latestSettings;
    const countedNewCardIds = new Set();

  function cleanupWidget() {
    if (activeWidget && activeWidget.destroy) {
      activeWidget.destroy();
      activeWidget = null;
    }
  }

  /**
   * Lưu kết quả đánh giá SM-2 (1..4) cho thẻ & kỹ năng tương ứng, đồng thời cộng XP / streak / nhật ký.
   */
  async function commitCardGrade(item, grade, wasCorrect, xpGain, extra = {}) {
    const card = allCards.find((c) => c.id === item.card.id) || item.card;
    const skill = item.skill || 'reading';
    const nextSched = computeNextSchedule(card[skill], grade);

    const updatedCard = {
      ...card,
      [skill]: nextSched,
      needPractice:
        skill === 'writing'
          ? grade === 1 || nextSched.recentMistakes >= 3
            ? true
            : grade >= 3 && nextSched.recentMistakes === 0
              ? false
              : card.needPractice
          : card.needPractice,
      updatedAt: Date.now(),
    };
    await saveCard(updatedCard);
    // Đồng bộ bản mới trong bộ nhớ phiên
    Object.assign(card, updatedCard);

    await addReviewRecord({
      cardId: card.id,
      hanzi: card.hanzi,
      skill,
      grade,
      correct: wasCorrect,
      date: todayStr,
      timestamp: Date.now(),
    });

    sessionXp += xpGain;
    attemptCount++;
    if (wasCorrect) correctCount++;

    let newLearnedInc = 0;
    if (item.isNew && !countedNewCardIds.has(card.id)) {
      countedNewCardIds.add(card.id);
      newLearnedInc = 1;
    }

    dailyLog = {
      ...dailyLog,
      xp: (dailyLog.xp || 0) + xpGain,
      cardsReviewed: (dailyLog.cardsReviewed || 0) + 1,
      newLearned: (dailyLog.newLearned || 0) + newLearnedInc,
      writtenChars: (dailyLog.writtenChars || 0) + (extra.writtenChars || 0),
      listeningExercises: (dailyLog.listeningExercises || 0) + (extra.listening ? 1 : 0),
      correctCount: (dailyLog.correctCount || 0) + (wasCorrect ? 1 : 0),
      totalAttempts: (dailyLog.totalAttempts || 0) + 1,
    };

    // Kiểm tra thưởng XP nếu vừa hoàn thành nhiệm vụ hằng ngày
    const questCheck = claimCompletedQuests(dailyLog);
    dailyLog = questCheck.dailyLog;
    if (questCheck.bonusXp > 0) {
      sessionXp += questCheck.bonusXp;
      questCheck.newlyCompleted.forEach((q) =>
        showToast(`🎯 Hoàn thành nhiệm vụ "${q.title}" (+${q.rewardXp} XP thưởng)!`, 'ok', 3800)
      );
    }
    await saveDailyLog(dailyLog);

    const streakRes = recordStudyForStreak(currentSettings, todayStr);
    currentSettings = {
      ...streakRes.settings,
      totalXp: (currentSettings.totalXp || 0) + xpGain + questCheck.bonusXp,
    };
    latestSettings = currentSettings;
    await saveSettings(currentSettings);

    if (streakRes.earnedFreeze) {
      showToast('🎉 Đạt chuỗi 7 ngày! Bạn nhận thêm 1 băng bảo vệ streak.', 'ok', 4200);
    }

    // Câu sai lặp lại ở cuối phiên (mỗi câu tối đa lặp lại 1 lần để tránh vòng lặp vô tận)
    if (!wasCorrect && !item.requeued && item.kind !== 'intro') {
      queue.push({ ...item, requeued: true });
    }

    app.refreshBadges();
  }

  function renderTopBar(subtitle) {
    const pct = Math.min(100, Math.round((currentIndex / Math.max(1, queue.length)) * 100));
    const scopePrefix = targetDeck ? `Bộ: ${escapeHtml(targetDeck.name)} · ` : '';
    return `
      <div class="study-topbar">
        <button type="button" class="btn btn-sm btn-soft" id="study-exit-btn">✕ Thoát</button>
        <div class="study-progress-wrap">
          <div class="progress-track md">
            <div class="progress-fill" style="width:${pct}%"></div>
          </div>
          <div class="study-progress-meta">
            <span>${scopePrefix}${subtitle}</span>
            <span>+${sessionXp} XP · ${currentIndex + 1}/${queue.length}</span>
          </div>
        </div>
      </div>
    `;
  }

  function renderSm2Buttons(schedule, suggestedGrade = null) {
    const labels = previewIntervalLabels(schedule);
    return `
      <div class="sm2-prompt">Chọn mức độ nhớ để xếp lịch ôn kế tiếp:</div>
      <div class="sm2-grid">
        <button type="button" class="btn sm2-btn sm2-1 ${suggestedGrade === 1 ? 'is-suggested' : ''}" data-grade="1">
          <strong>Lại</strong><span>${labels[1]}</span>
        </button>
        <button type="button" class="btn sm2-btn sm2-2 ${suggestedGrade === 2 ? 'is-suggested' : ''}" data-grade="2">
          <strong>Khó</strong><span>${labels[2]}</span>
        </button>
        <button type="button" class="btn sm2-btn sm2-3 ${suggestedGrade === 3 ? 'is-suggested' : ''}" data-grade="3">
          <strong>Tốt</strong><span>${labels[3]}</span>
        </button>
        <button type="button" class="btn sm2-btn sm2-4 ${suggestedGrade === 4 ? 'is-suggested' : ''}" data-grade="4">
          <strong>Dễ</strong><span>${labels[4]}</span>
        </button>
      </div>
    `;
  }

  function nextStep() {
    cleanupWidget();
    currentIndex++;
    if (currentIndex >= queue.length) {
      renderSummary();
    } else {
      renderCurrentStep();
    }
  }

  async function renderSummary() {
    cleanupWidget();
    playFeedbackSound('complete');
    const elapsedSec = Math.max(1, Math.round((Date.now() - sessionStartTime) / 1000));
    const mins = Math.floor(elapsedSec / 60);
    const secs = elapsedSec % 60;
    const accuracy = attemptCount > 0 ? Math.round((correctCount / attemptCount) * 100) : 100;

    dailyLog = {
      ...dailyLog,
      studySeconds: (dailyLog.studySeconds || 0) + elapsedSec,
    };
    await saveDailyLog(dailyLog);

    container.innerHTML = `
      <div class="view-stack">
        <section class="card summary-card card-illustrated">
          <div class="summary-art">${renderTrophySvg(96)}</div>
          <div class="summary-badge">🎉 Hoàn thành phiên học!</div>
          <h1>Tuyệt vời lắm!</h1>
          <p class="muted-label">Bạn vừa hoàn tất ${initialTotal} lượt luyện tập ${
            targetDeck
              ? `(bộ "${escapeHtml(targetDeck.name)}")`
              : studyConfig.scope === 'wrong'
                ? '(từ hay sai)'
                : studyConfig.scope === 'unlearned'
                  ? '(học tiếp từ chưa học)'
                  : studyConfig.scope === 'learned'
                    ? '(ôn tập từ đã học)'
                    : ''
          }.</p>

          <div class="summary-stats-grid">
            <div class="summary-stat">
              <div class="summary-val">+${sessionXp}</div>
              <div class="summary-lbl">XP nhận được</div>
            </div>
            <div class="summary-stat">
              <div class="summary-val">${accuracy}%</div>
              <div class="summary-lbl">Độ chính xác</div>
            </div>
            <div class="summary-stat">
              <div class="summary-val">${mins}:${String(secs).padStart(2, '0')}</div>
              <div class="summary-lbl">Thời gian</div>
            </div>
          </div>

          <div class="summary-actions">
            <button type="button" class="btn btn-primary btn-lg" id="sum-again">🔁 Học thêm phiên nữa</button>
            <button type="button" class="btn btn-soft btn-lg" id="sum-config">⚙️ Đổi dạng bài / Số từ</button>
            <button type="button" class="btn btn-soft btn-lg" id="sum-home">🏠 Về Trang chủ</button>
          </div>
        </section>
      </div>
    `;

    container.querySelector('#sum-again')?.addEventListener('click', async () => {
      const nextQ = buildCustomStudyQueue(allCards, getSelectedDeckIds(), currentSettings, dailyLog, studyConfig);
      if (nextQ.length) {
        await runStudySession(nextQ);
      } else {
        renderSetupScreen();
      }
    });
    container.querySelector('#sum-config')?.addEventListener('click', () => renderSetupScreen());
    container.querySelector('#sum-home')?.addEventListener('click', () => app.navigate('home'));
  }

  async function renderCurrentStep() {
    cleanupWidget();
    const item = queue[currentIndex];
    const card = item.card;

    // 1) Giới thiệu từ mới (chữ, pinyin, nghĩa, ví dụ, phát âm, animation thứ tự nét)
    if (item.kind === 'intro') {
      const chars = extractHanziChars(card.hanzi);
      container.innerHTML = `
        <div class="view-stack">
          ${renderTopBar('Từ mới · Làm quen')}
          <section class="card study-card">
            <div class="badge badge-accent">Từ mới</div>
            <div class="intro-hanzi hanzi-font">${escapeHtml(card.hanzi)}</div>
            <div class="intro-pinyin">${escapeHtml(card.pinyin)}</div>
            <div class="intro-meaning">${escapeHtml(card.meaning)}</div>

            <div class="audio-btn-row">
              <button type="button" class="btn btn-soft" id="intro-speak-normal">🔊 Nghe thường</button>
              <button type="button" class="btn btn-soft" id="intro-speak-slow">🐢 Nghe chậm</button>
            </div>

            ${card.example ? `<div class="example-box"><strong>Ví dụ:</strong> ${escapeHtml(card.example)}</div>` : ''}

            <div class="stroke-anim-section">
              <div class="muted-label">Thứ tự nét chữ Hán (bấm từng ô để xem lại):</div>
              <div class="stroke-anim-strip" id="intro-anim-strip"></div>
            </div>

            <button type="button" class="btn btn-primary btn-lg btn-block" id="intro-next-btn">
              Đã nắm từ này → Tiếp tục
            </button>
          </section>
        </div>
      `;

      speakChinese(card.hanzi, currentSettings.speechRate);
      container.querySelector('#intro-speak-normal')?.addEventListener('click', () => speakChinese(card.hanzi, 'normal'));
      container.querySelector('#intro-speak-slow')?.addEventListener('click', () => speakChinese(card.hanzi, 'slow'));

      const strip = container.querySelector('#intro-anim-strip');
      for (const ch of chars) {
        const box = document.createElement('div');
        box.className = 'stroke-anim-tile';
        strip.appendChild(box);
        try {
          await loadHanziWriterData(ch);
          const writer = HanziWriter.create(box, ch, {
            width: 88,
            height: 88,
            padding: 6,
            showOutline: true,
            strokeColor: '#0f766e',
            radicalColor: '#d97706',
            strokeAnimationSpeed: 1.4,
            delayBetweenStrokes: 200,
            charDataLoader: (c, onLoad, onError) => loadHanziWriterData(c).then(onLoad).catch(onError),
          });
          writer.animateCharacter();
          box.addEventListener('click', () => writer.animateCharacter());
        } catch {
          box.innerHTML = `<span class="hanzi-font" style="font-size:44px;">${escapeHtml(ch)}</span>`;
        }
      }

      container.querySelector('#intro-next-btn')?.addEventListener('click', () => {
        sessionXp += 5;
        nextStep();
      });
    }

    // 2) Flashcard lật (vuốt phải = nhớ, vuốt trái = chưa nhớ)
    else if (item.kind === 'flashcard') {
      let flipped = false;
      container.innerHTML = `
        <div class="view-stack">
          ${renderTopBar('Thẻ ghi nhớ · Vuốt hoặc lật')}
          <section class="card study-card">
            <div class="flashcard-stage" id="fc-stage">
              <div class="flashcard-box" id="fc-box">
                <div class="fc-swipe-stamp fc-stamp-ok" id="fc-stamp-ok">NHỚ ✓</div>
                <div class="fc-swipe-stamp fc-stamp-no" id="fc-stamp-no">CHƯA NHỚ ✕</div>
                <div class="fc-front">
                  <div class="muted-label">Chạm để lật · Vuốt phải: Nhớ · Vuốt trái: Chưa nhớ</div>
                  <div class="fc-hanzi hanzi-font">${escapeHtml(card.hanzi)}</div>
                  <button type="button" class="btn btn-soft" id="fc-speak">🔊 Nghe phát âm</button>
                </div>
                <div class="fc-back" style="display:none;">
                  <div class="fc-pinyin">${escapeHtml(card.pinyin)}</div>
                  <div class="fc-meaning">${escapeHtml(card.meaning)}</div>
                  ${card.example ? `<div class="example-box">${escapeHtml(card.example)}</div>` : ''}
                </div>
              </div>
            </div>

            <div class="fc-quick-actions" id="fc-quick-actions">
              <button type="button" class="btn btn-danger-soft btn-lg" id="fc-btn-forgot">← Chưa nhớ</button>
              <button type="button" class="btn btn-primary btn-lg" id="fc-btn-flip">🔄 Lật thẻ</button>
              <button type="button" class="btn btn-ok-soft btn-lg" id="fc-btn-remember">Đã nhớ →</button>
            </div>
            <div id="fc-sm2-slot" style="display:none;">
              ${renderSm2Buttons(card.reading)}
            </div>
          </section>
        </div>
      `;

      const fcBox = container.querySelector('#fc-box');
      const front = container.querySelector('.fc-front');
      const back = container.querySelector('.fc-back');
      const sm2Slot = container.querySelector('#fc-sm2-slot');

      const revealCard = () => {
        flipped = true;
        back.style.display = 'block';
        sm2Slot.style.display = 'block';
        speakChinese(card.hanzi, currentSettings.speechRate);
      };

      container.querySelector('#fc-speak')?.addEventListener('click', (e) => {
        e.stopPropagation();
        speakChinese(card.hanzi, currentSettings.speechRate);
      });

      container.querySelector('#fc-btn-flip')?.addEventListener('click', () => {
        if (!flipped) revealCard();
      });

      const quickGrade = async (remembered) => {
        if (remembered) {
          playFeedbackSound('success');
          await commitCardGrade(item, 3, true, 10);
        } else {
          playFeedbackSound('error');
          triggerVibration(30);
          await commitCardGrade(item, 1, false, 4);
        }
        nextStep();
      };

      container.querySelector('#fc-btn-forgot')?.addEventListener('click', () => quickGrade(false));
      container.querySelector('#fc-btn-remember')?.addEventListener('click', () => quickGrade(true));

      sm2Slot.querySelectorAll('.sm2-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const grade = Number(btn.dataset.grade);
          const ok = grade >= 2;
          playFeedbackSound(ok ? 'success' : 'error');
          await commitCardGrade(item, grade, ok, ok ? 10 : 4);
          nextStep();
        });
      });

      const stampOk = container.querySelector('#fc-stamp-ok');
      const stampNo = container.querySelector('#fc-stamp-no');
      // Hỗ trợ vuốt trái / phải bằng Pointer Events kèm nhãn trực quan
      let startX = 0;
      let deltaX = 0;
      let dragging = false;
      fcBox.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        dragging = true;
        startX = e.clientX;
        deltaX = 0;
      });
      fcBox.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        deltaX = e.clientX - startX;
        fcBox.style.transform = `translateX(${deltaX}px) rotate(${deltaX * 0.03}deg)`;
        if (stampOk) stampOk.style.opacity = deltaX > 20 ? String(Math.min(1, deltaX / 90)) : '0';
        if (stampNo) stampNo.style.opacity = deltaX < -20 ? String(Math.min(1, -deltaX / 90)) : '0';
      });
      const finishSwipe = () => {
        if (!dragging) return;
        dragging = false;
        fcBox.style.transform = '';
        if (stampOk) stampOk.style.opacity = '0';
        if (stampNo) stampNo.style.opacity = '0';
        if (deltaX > 85) {
          quickGrade(true);
        } else if (deltaX < -85) {
          quickGrade(false);
        } else if (Math.abs(deltaX) < 12 && !flipped) {
          revealCard();
        }
      };
      fcBox.addEventListener('pointerup', finishSwipe);
      fcBox.addEventListener('pointercancel', finishSwipe);
    }

    // 3) Trắc nghiệm 4 đáp án (Hán->Nghĩa | Nghĩa->Hán | Pinyin/Thanh điệu | Nghe->Nghĩa)
    else if (
      item.kind === 'mcq_hanzi_meaning' ||
      item.kind === 'mcq_meaning_hanzi' ||
      item.kind === 'mcq_pinyin' ||
      item.kind === 'listen_meaning'
    ) {
      let promptHtml = '';
      let options = [];
      let title = 'Trắc nghiệm';

      if (item.kind === 'mcq_hanzi_meaning') {
        title = 'Chọn nghĩa đúng';
        promptHtml = `
          <div class="mcq-hanzi hanzi-font">${escapeHtml(card.hanzi)}</div>
          <div class="muted-label">${escapeHtml(card.pinyin)}</div>
          <button type="button" class="btn btn-sm btn-soft mcq-speak">🔊 Nghe</button>
        `;
        const distractors = shuffle(activePool.filter((c) => c.id !== card.id)).slice(0, 3);
        options = shuffle([
          { label: card.meaning, isCorrect: true },
          ...distractors.map((d) => ({ label: d.meaning, isCorrect: false })),
        ]);
      } else if (item.kind === 'mcq_meaning_hanzi') {
        title = 'Nghĩa → Chọn chữ Hán';
        promptHtml = `<div class="mcq-meaning-prompt">${escapeHtml(card.meaning)}</div>`;
        const distractors = shuffle(activePool.filter((c) => c.id !== card.id)).slice(0, 3);
        options = shuffle([
          { label: card.hanzi, isCorrect: true, hanzi: true },
          ...distractors.map((d) => ({ label: d.hanzi, isCorrect: false, hanzi: true })),
        ]);
      } else if (item.kind === 'mcq_pinyin') {
        title = 'Chọn Pinyin & thanh điệu đúng';
        promptHtml = `
          <div class="mcq-hanzi hanzi-font">${escapeHtml(card.hanzi)}</div>
          <div class="muted-label">${escapeHtml(card.meaning)}</div>
          <button type="button" class="btn btn-sm btn-soft mcq-speak">🔊 Nghe</button>
        `;
        const toneFakes = buildToneDistractors(card.pinyin, 3);
        const fallbackFakes = shuffle(activePool.filter((c) => c.id !== card.id && c.pinyin !== card.pinyin))
          .slice(0, 3)
          .map((d) => d.pinyin);
        const mergedFakes = [...toneFakes, ...fallbackFakes].slice(0, 3);
        options = shuffle([
          { label: card.pinyin, isCorrect: true },
          ...mergedFakes.map((p) => ({ label: p, isCorrect: false })),
        ]);
      } else {
        title = 'Nghe → Chọn nghĩa đúng';
        promptHtml = `
          <button type="button" class="btn btn-primary btn-lg mcq-speak">🔊 Bấm để nghe lại</button>
          <button type="button" class="btn btn-soft btn-sm mcq-speak-slow">🐢 Nghe chậm</button>
        `;
        const distractors = shuffle(activePool.filter((c) => c.id !== card.id)).slice(0, 3);
        options = shuffle([
          { label: card.meaning, isCorrect: true },
          ...distractors.map((d) => ({ label: d.meaning, isCorrect: false })),
        ]);
      }

      container.innerHTML = `
        <div class="view-stack">
          ${renderTopBar(title)}
          <section class="card study-card">
            <div class="mcq-prompt">${promptHtml}</div>
            <div class="mcq-options-grid">
              ${options
                .map(
                  (opt, idx) => `
                <button type="button" class="btn mcq-option ${opt.hanzi ? 'hanzi-font mcq-opt-hanzi' : ''}" data-idx="${idx}">
                  ${escapeHtml(opt.label)}
                </button>
              `
                )
                .join('')}
            </div>
            <div id="mcq-feedback-slot" style="display:none;"></div>
          </section>
        </div>
      `;

      if (item.kind === 'listen_meaning') {
        speakChinese(card.hanzi, currentSettings.speechRate);
      }
      container.querySelector('.mcq-speak')?.addEventListener('click', () => speakChinese(card.hanzi, 'normal'));
      container.querySelector('.mcq-speak-slow')?.addEventListener('click', () => speakChinese(card.hanzi, 'slow'));

      let answered = false;
      const optBtns = container.querySelectorAll('.mcq-option');
      const fbSlot = container.querySelector('#mcq-feedback-slot');

      optBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          if (answered) return;
          answered = true;
          const idx = Number(btn.dataset.idx);
          const chosen = options[idx];
          const isOk = Boolean(chosen?.isCorrect);

          optBtns.forEach((b, bIdx) => {
            b.disabled = true;
            if (options[bIdx].isCorrect) b.classList.add('is-correct');
            else if (bIdx === idx && !isOk) b.classList.add('is-wrong');
          });

          playFeedbackSound(isOk ? 'success' : 'error');
          if (!isOk) triggerVibration(35);
          speakChinese(card.hanzi, currentSettings.speechRate);

          const suggested = isOk ? 3 : 1;
          fbSlot.style.display = 'block';
          fbSlot.innerHTML = `
            <div class="alert-box ${isOk ? 'alert-ok' : 'alert-error'}">
              ${isOk ? '✓ Chính xác!' : `✕ Chưa đúng. Đáp án: <strong>${escapeHtml(card.hanzi)}</strong> (${escapeHtml(card.pinyin)}) — ${escapeHtml(card.meaning)}`}
            </div>
            ${renderSm2Buttons(card.reading, suggested)}
          `;

          fbSlot.querySelectorAll('.sm2-btn').forEach((sBtn) => {
            sBtn.addEventListener('click', async () => {
              const grade = Number(sBtn.dataset.grade);
              await commitCardGrade(item, grade, isOk, isOk ? 12 : 4, {
                listening: item.kind === 'listen_meaning',
              });
              nextStep();
            });
          });
        });
      });
    }

    // 4) Ghép cặp Hán tự ↔ Nghĩa tiếng Việt
    else if (item.kind === 'match_pairs') {
      const pairs = item.pairCards;
      const leftItems = shuffle(pairs.map((p) => ({ id: p.id, text: p.hanzi })));
      const rightItems = shuffle(pairs.map((p) => ({ id: p.id, text: p.meaning })));
      let selectedLeft = null;
      let selectedRight = null;
      const matchedIds = new Set();
      let mistakes = 0;

      container.innerHTML = `
        <div class="view-stack">
          ${renderTopBar('Ghép cặp từ vựng')}
          <section class="card study-card">
            <p class="muted-label">Chạm một chữ Hán và một nghĩa tiếng Việt tương ứng.</p>
            <div class="match-columns">
              <div class="match-col" id="match-left">
                ${leftItems
                  .map(
                    (l) =>
                      `<button type="button" class="btn match-tile hanzi-font" data-id="${l.id}">${escapeHtml(l.text)}</button>`
                  )
                  .join('')}
              </div>
              <div class="match-col" id="match-right">
                ${rightItems
                  .map(
                    (r) =>
                      `<button type="button" class="btn match-tile" data-id="${r.id}">${escapeHtml(r.text)}</button>`
                  )
                  .join('')}
              </div>
            </div>
            <div id="match-done-slot" style="display:none;">
              <div class="alert-box alert-ok">🎉 Hoàn thành ghép cặp!</div>
              <button type="button" class="btn btn-primary btn-lg btn-block" id="match-continue-btn">Tiếp tục →</button>
            </div>
          </section>
        </div>
      `;

      const leftBtns = container.querySelectorAll('#match-left .match-tile');
      const rightBtns = container.querySelectorAll('#match-right .match-tile');

      const tryResolvePair = () => {
        if (!selectedLeft || !selectedRight) return;
        const lId = selectedLeft.dataset.id;
        const rId = selectedRight.dataset.id;
        if (lId === rId) {
          matchedIds.add(lId);
          selectedLeft.classList.remove('selected');
          selectedRight.classList.remove('selected');
          selectedLeft.classList.add('matched');
          selectedRight.classList.add('matched');
          selectedLeft.disabled = true;
          selectedRight.disabled = true;
          playFeedbackSound('success');
          const matchedCard = pairs.find((p) => p.id === lId);
          if (matchedCard) speakChinese(matchedCard.hanzi, currentSettings.speechRate);
          selectedLeft = null;
          selectedRight = null;

          if (matchedIds.size === pairs.length) {
            container.querySelector('#match-done-slot').style.display = 'block';
          }
        } else {
          mistakes++;
          playFeedbackSound('error');
          triggerVibration(30);
          const lEl = selectedLeft;
          const rEl = selectedRight;
          lEl.classList.add('wrong');
          rEl.classList.add('wrong');
          selectedLeft = null;
          selectedRight = null;
          setTimeout(() => {
            lEl.classList.remove('wrong', 'selected');
            rEl.classList.remove('wrong', 'selected');
          }, 420);
        }
      };

      leftBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          if (matchedIds.has(btn.dataset.id)) return;
          leftBtns.forEach((b) => b.classList.remove('selected'));
          selectedLeft = btn;
          btn.classList.add('selected');
          tryResolvePair();
        });
      });

      rightBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          if (matchedIds.has(btn.dataset.id)) return;
          rightBtns.forEach((b) => b.classList.remove('selected'));
          selectedRight = btn;
          btn.classList.add('selected');
          tryResolvePair();
        });
      });

      container.querySelector('#match-continue-btn')?.addEventListener('click', async () => {
        const ok = mistakes <= 1;
        const grade = ok ? 3 : 2;
        // Cập nhật lịch ôn đọc cho toàn bộ các từ đã nối cặp trong lượt này
        await commitCardGrade(item, grade, ok, 15);
        for (const extraCard of pairs.slice(1)) {
          const liveCard = allCards.find((c) => c.id === extraCard.id) || extraCard;
          const nextSched = computeNextSchedule(liveCard.reading, grade);
          const updated = { ...liveCard, reading: nextSched, updatedAt: Date.now() };
          await saveCard(updated);
          Object.assign(liveCard, updated);
        }
        nextStep();
      });
    }

    // 5) Nghe → Viết (viết tay chữ Hán hoặc gõ pinyin)
    else if (item.kind === 'listen_write') {
      const chars = extractHanziChars(card.hanzi);
      let inputMode = 'pinyin'; // 'pinyin' | 'handwrite'
      let charIdx = 0;

      container.innerHTML = `
        <div class="view-stack">
          ${renderTopBar('Nghe → Viết lại từ')}
          <section class="card study-card">
            <div class="audio-btn-row">
              <button type="button" class="btn btn-primary btn-lg" id="lw-play">🔊 Nghe từ</button>
              <button type="button" class="btn btn-soft btn-lg" id="lw-play-slow">🐢 Chậm</button>
            </div>
            <div class="muted-label" style="text-align:center;">Nghĩa gợi ý: <strong>${escapeHtml(card.meaning)}</strong></div>

            <div class="tab-pills">
              <button type="button" class="tab-pill active" data-lw="pinyin">⌨️ Gõ Pinyin</button>
              <button type="button" class="tab-pill" data-lw="handwrite">✍️ Viết tay chữ Hán</button>
            </div>

            <div id="lw-pinyin-pane">
              <div class="field-group">
                <input type="text" id="lw-pinyin-input" class="input input-lg" placeholder="Nhập pinyin (vd: an1 quan2 hoặc ān quán)" />
                <button type="button" class="btn btn-primary btn-lg btn-block" id="lw-check-pinyin">Kiểm tra Pinyin</button>
              </div>
            </div>

            <div id="lw-hw-pane" style="display:none;">
              <div class="char-stepper" id="lw-char-stepper"></div>
              <div id="lw-hw-mount"></div>
            </div>

            <div id="lw-result-slot" style="display:none;"></div>
          </section>
        </div>
      `;

      speakChinese(card.hanzi, currentSettings.speechRate);
      container.querySelector('#lw-play')?.addEventListener('click', () => speakChinese(card.hanzi, 'normal'));
      container.querySelector('#lw-play-slow')?.addEventListener('click', () => speakChinese(card.hanzi, 'slow'));

      const pinyinPane = container.querySelector('#lw-pinyin-pane');
      const hwPane = container.querySelector('#lw-hw-pane');
      const resSlot = container.querySelector('#lw-result-slot');

      const showGradeSlot = (isOk, suggestedGrade, msg) => {
        playFeedbackSound(isOk ? 'success' : 'error');
        if (!isOk) triggerVibration(35);
        resSlot.style.display = 'block';
        resSlot.innerHTML = `
          <div class="alert-box ${isOk ? 'alert-ok' : 'alert-error'}">
            ${msg} · Đáp án: <strong class="hanzi-font">${escapeHtml(card.hanzi)}</strong> (${escapeHtml(card.pinyin)})
          </div>
          ${renderSm2Buttons(card.writing, suggestedGrade)}
        `;
        resSlot.querySelectorAll('.sm2-btn').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const g = Number(btn.dataset.grade);
            await commitCardGrade(item, g, isOk, isOk ? 18 : 6, {
              listening: true,
              writtenChars: inputMode === 'handwrite' ? chars.length : 0,
            });
            nextStep();
          });
        });
      };

      container.querySelector('#lw-check-pinyin')?.addEventListener('click', () => {
        const val = container.querySelector('#lw-pinyin-input')?.value || '';
        const ok = isPinyinMatch(val, card.pinyin);
        showGradeSlot(ok, ok ? 3 : 1, ok ? 'Nghe & gõ Pinyin chính xác!' : 'Pinyin chưa khớp.');
      });

      const mountLwHw = () => {
        cleanupWidget();
        const stepper = container.querySelector('#lw-char-stepper');
        stepper.innerHTML = chars
          .map(
            (ch, idx) =>
              `<span class="step-pill ${idx === charIdx ? 'active' : idx < charIdx ? 'done' : ''}">Chữ ${idx + 1}/${chars.length}</span>`
          )
          .join('');
        activeWidget = createHanziPracticeWidget(container.querySelector('#lw-hw-mount'), {
          char: chars[charIdx],
          wordText: card.hanzi,
          meaning: card.meaning,
          pinyin: '',
          showMeaningHeader: false,
          initialMode: 'recall',
          stylusOnly: currentSettings.stylusOnly,
          templateOpacity: currentSettings.templateOpacity,
          autoCheck: currentSettings.autoCheckHandwriting,
          topN: currentSettings.topNCandidates,
          useOnlineFallback: currentSettings.useOnlineRecognizeFallback,
          speechRate: currentSettings.speechRate,
          onCharacterResult: (res) => {
            if (res.passed) {
              if (charIdx + 1 < chars.length) {
                charIdx++;
                setTimeout(() => mountLwHw(), 650);
              } else {
                showGradeSlot(true, res.autoGrade, 'Nghe & viết đúng toàn bộ từ!');
              }
            }
          },
        });
      };

      container.querySelectorAll('[data-lw]').forEach((tab) => {
        tab.addEventListener('click', () => {
          inputMode = tab.dataset.lw;
          container.querySelectorAll('[data-lw]').forEach((t) => t.classList.toggle('active', t === tab));
          pinyinPane.style.display = inputMode === 'pinyin' ? 'block' : 'none';
          hwPane.style.display = inputMode === 'handwrite' ? 'block' : 'none';
          if (inputMode === 'handwrite' && chars.length) {
            mountLwHw();
          } else {
            cleanupWidget();
          }
        });
      });
    }

    // 6) Luyện viết tay chữ Hán (từng chữ trong từ, tự dùng Chế độ 1 hoặc Chế độ 2)
    else if (item.kind === 'handwrite') {
      const chars = extractHanziChars(card.hanzi);
      let charIdx = 0;
      let worstGrade = 4;
      let totalWrittenMistakes = 0;
      let anyFailed = false;

      container.innerHTML = `
        <div class="view-stack">
          ${renderTopBar('Luyện viết chữ Hán (+20 XP)')}
          <section class="card study-card">
            <div class="char-stepper" id="hw-study-stepper"></div>
            <div id="hw-study-mount"></div>
            <div id="hw-study-grade-slot" style="display:none;"></div>
          </section>
        </div>
      `;

      const renderStepper = () => {
        const stepper = container.querySelector('#hw-study-stepper');
        if (!stepper) return;
        stepper.innerHTML = chars
          .map(
            (ch, idx) =>
              `<button type="button" class="step-pill ${idx === charIdx ? 'active' : idx < charIdx ? 'done' : ''}" data-cidx="${idx}">
                Chữ ${idx + 1}/${chars.length} ${idx < charIdx ? `(${ch})` : ''}
              </button>`
          )
          .join('');
      };

      const mountCharAt = (idx) => {
        charIdx = idx;
        renderStepper();
        cleanupWidget();
        activeWidget = createHanziPracticeWidget(container.querySelector('#hw-study-mount'), {
          char: chars[charIdx],
          wordText: card.hanzi,
          meaning: card.meaning,
          pinyin: card.pinyin,
          initialMode: item.preferredMode || 'trace',
          stylusOnly: currentSettings.stylusOnly,
          templateOpacity: currentSettings.templateOpacity,
          autoCheck: currentSettings.autoCheckHandwriting,
          topN: currentSettings.topNCandidates,
          useOnlineFallback: currentSettings.useOnlineRecognizeFallback,
          speechRate: currentSettings.speechRate,
          onSettingChange: async (partial) => {
            currentSettings = await saveSettings(partial);
          },
          onCharacterResult: (res) => {
            totalWrittenMistakes += res.mistakes || 0;
            if (!res.passed) anyFailed = true;
            worstGrade = Math.min(worstGrade, res.autoGrade || 3);

            if (res.passed) {
              if (charIdx + 1 < chars.length) {
                setTimeout(() => mountCharAt(charIdx + 1), 700);
              } else {
                const slot = container.querySelector('#hw-study-grade-slot');
                slot.style.display = 'block';
                const suggested = anyFailed ? 1 : worstGrade;
                slot.innerHTML = `
                  <div class="alert-box alert-ok">
                    ✓ Đã viết xong từ <strong class="hanzi-font">${escapeHtml(card.hanzi)}</strong>!
                    Tổng lỗi nét: ${totalWrittenMistakes}.
                  </div>
                  ${renderSm2Buttons(card.writing, suggested)}
                `;
                slot.querySelectorAll('.sm2-btn').forEach((btn) => {
                  btn.addEventListener('click', async () => {
                    const grade = Number(btn.dataset.grade);
                    await commitCardGrade(item, grade, grade >= 2, grade >= 2 ? 20 : 8, {
                      writtenChars: chars.length,
                    });
                    nextStep();
                  });
                });
              }
            }
          },
        });
      };

      mountCharAt(0);
    }

    container.querySelector('#study-exit-btn')?.addEventListener('click', () => {
      cleanupWidget();
      if (routeParams.autoStart) {
        app.navigate('home');
      } else {
        renderSetupScreen();
      }
    });
  }

  await renderCurrentStep();
  }
}
