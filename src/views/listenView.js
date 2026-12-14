/**
 * Màn hình Nghe & Phát âm:
 * 1) Nghe - chép (Dictation): đọc từ hoặc câu ví dụ (chậm/thường), người học viết tay chữ Hán hoặc gõ pinyin.
 * 2) Luyện thanh điệu: nghe phát âm từ trong bộ từ đang bật và chọn thanh 1/2/3/4/nhẹ cho từng âm tiết.
 * 3) Đọc nhại (Shadowing, tuỳ chọn): chỉ hiển thị khi trình duyệt hỗ trợ SpeechRecognition (zh-CN),
 *    ẩn hoàn toàn nếu không hỗ trợ để không gây lỗi.
 */

import { getAllCards, getAllDecks, getDailyLog, getSettings, saveDailyLog, saveSettings } from '../core/db.js';
import {
  isSpeechRecognitionSupported,
  listenChineseSpeech,
  playFeedbackSound,
  scoreShadowingSimilarity,
  speakChinese,
  triggerVibration,
} from '../core/audio.js';
import { extractHanziChars, getToneLabel, isPinyinMatch, parsePinyinSyllables } from '../core/pinyin.js';
import { claimCompletedQuests, getLocalDateStr, recordStudyForStreak } from '../core/srs.js';
import { createHanziPracticeWidget } from '../components/hanziCanvas.js';
import { escapeHtml } from './decksView.js';

export async function renderListenView(container, app) {
  const [decks, allCards, initialSettings] = await Promise.all([
    getAllDecks(),
    getAllCards(),
    getSettings(),
  ]);
  let settings = initialSettings;

  const activeDeckIds = new Set(decks.filter((d) => d.enabled !== false).map((d) => d.id));
  const pool = allCards.filter((c) => activeDeckIds.has(c.deckId));

  if (!pool.length) {
    container.innerHTML = `
      <div class="view-stack">
        <section class="card empty-study-card">
          <h1>Chưa có từ vựng để luyện nghe</h1>
          <p>Hãy nạp hoặc bật ít nhất một bộ từ trước khi luyện nghe &amp; thanh điệu.</p>
          <button type="button" class="btn btn-primary btn-lg" id="listen-go-decks">📥 Tới Bộ từ &amp; Nhập</button>
        </section>
      </div>
    `;
    container.querySelector('#listen-go-decks')?.addEventListener('click', () => app.navigate('decks'));
    return;
  }

  const shadowingSupported = isSpeechRecognitionSupported();
  let subMode = 'dictation'; // 'dictation' | 'tones' | 'shadowing'
  let cardIdx = 0;
  let widget = null;

  function cleanup() {
    if (widget && widget.destroy) {
      widget.destroy();
      widget = null;
    }
  }

  async function rewardListening(xp = 12) {
    const todayStr = getLocalDateStr();
    const log = await getDailyLog(todayStr);
    const questRes = claimCompletedQuests({
      ...log,
      xp: (log.xp || 0) + xp,
      listeningExercises: (log.listeningExercises || 0) + 1,
      correctCount: (log.correctCount || 0) + 1,
      totalAttempts: (log.totalAttempts || 0) + 1,
    });
    await saveDailyLog(questRes.dailyLog);
    const streakRes = recordStudyForStreak(settings, todayStr);
    settings = {
      ...streakRes.settings,
      totalXp: (settings.totalXp || 0) + xp + questRes.bonusXp,
    };
    await saveSettings(settings);
    app.refreshBadges();
  }

  function render() {
    cleanup();
    const card = pool[cardIdx % pool.length];

    container.innerHTML = `
      <div class="view-stack">
        <section class="card">
          <h1>Nghe &amp; Phát âm (zh-CN)</h1>
          <div class="tab-pills">
            <button type="button" class="tab-pill ${subMode === 'dictation' ? 'active' : ''}" data-lmode="dictation">✍️ Nghe - chép</button>
            <button type="button" class="tab-pill ${subMode === 'tones' ? 'active' : ''}" data-lmode="tones">🎵 Luyện thanh điệu</button>
            ${
              shadowingSupported
                ? `<button type="button" class="tab-pill ${subMode === 'shadowing' ? 'active' : ''}" data-lmode="shadowing">🎙 Đọc nhại</button>`
                : ''
            }
          </div>
          <div id="listen-stage"></div>
        </section>
      </div>
    `;

    container.querySelectorAll('[data-lmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        subMode = btn.dataset.lmode;
        render();
      });
    });

    const stage = container.querySelector('#listen-stage');
    if (subMode === 'dictation') {
      renderDictation(stage, card);
    } else if (subMode === 'tones') {
      renderTones(stage, card);
    } else if (shadowingSupported) {
      renderShadowing(stage, card);
    }
  }

  function renderDictation(stage, card) {
    const hasExample = Boolean(card.example && extractHanziChars(card.example).length > 0);
    let readExample = false;
    let answerMode = 'pinyin'; // 'pinyin' | 'handwrite'
    let charIdx = 0;

    stage.innerHTML = `
      <div class="listen-box">
        <div class="audio-btn-row">
          <button type="button" class="btn btn-primary btn-lg" id="dic-play-normal">🔊 Nghe thường</button>
          <button type="button" class="btn btn-soft btn-lg" id="dic-play-slow">🐢 Nghe chậm</button>
        </div>

        ${
          hasExample
            ? `
          <label class="hw-check-pill" style="justify-content:center;margin:8px auto;">
            <input type="checkbox" id="dic-use-example" />
            <span>Đọc cả câu ví dụ</span>
          </label>
        `
            : ''
        }

        <div class="tab-pills" style="margin-top:12px;">
          <button type="button" class="tab-pill active" data-dtab="pinyin">⌨️ Gõ Pinyin</button>
          <button type="button" class="tab-pill" data-dtab="handwrite">✍️ Viết tay chữ Hán</button>
        </div>

        <div id="dic-pinyin-pane">
          <input type="text" id="dic-pinyin-input" class="input input-lg" placeholder="Nhập pinyin nghe được (vd: ni3 hao3)" />
          <button type="button" class="btn btn-primary btn-lg btn-block" id="dic-check-pinyin" style="margin-top:10px;">Kiểm tra</button>
        </div>

        <div id="dic-hw-pane" style="display:none;">
          <div class="char-stepper" id="dic-char-stepper"></div>
          <div id="dic-hw-mount"></div>
        </div>

        <div id="dic-result" style="display:none;"></div>

        <div class="listen-footer">
          <button type="button" class="btn btn-soft" id="dic-reveal">👁 Hiện đáp án</button>
          <button type="button" class="btn btn-soft" id="dic-next">Từ tiếp theo ▶</button>
        </div>
      </div>
    `;

    const currentText = () => (readExample && card.example ? card.example : card.hanzi);
    speakChinese(currentText(), settings.speechRate);

    stage.querySelector('#dic-play-normal')?.addEventListener('click', () => speakChinese(currentText(), 'normal'));
    stage.querySelector('#dic-play-slow')?.addEventListener('click', () => speakChinese(currentText(), 'slow'));
    stage.querySelector('#dic-use-example')?.addEventListener('change', (e) => {
      readExample = e.target.checked;
      speakChinese(currentText(), settings.speechRate);
    });

    const resEl = stage.querySelector('#dic-result');
    const showAnswer = (isOk, prefix) => {
      resEl.style.display = 'block';
      resEl.innerHTML = `
        <div class="alert-box ${isOk ? 'alert-ok' : 'alert-error'}">
          ${prefix} <strong class="hanzi-font">${escapeHtml(card.hanzi)}</strong> (${escapeHtml(card.pinyin)}) — ${escapeHtml(card.meaning)}
          ${card.example ? `<div class="muted-label" style="margin-top:4px;">${escapeHtml(card.example)}</div>` : ''}
        </div>
      `;
    };

    stage.querySelector('#dic-check-pinyin')?.addEventListener('click', async () => {
      const val = stage.querySelector('#dic-pinyin-input')?.value || '';
      const ok = isPinyinMatch(val, card.pinyin);
      playFeedbackSound(ok ? 'success' : 'error');
      if (!ok) triggerVibration(30);
      if (ok) await rewardListening(12);
      showAnswer(ok, ok ? '✓ Chính xác!' : '✕ Chưa khớp.');
    });

    stage.querySelector('#dic-reveal')?.addEventListener('click', () => {
      showAnswer(true, 'Đáp án:');
    });

    stage.querySelector('#dic-next')?.addEventListener('click', () => {
      cardIdx = (cardIdx + 1) % pool.length;
      render();
    });

    const mountHw = () => {
      cleanup();
      const chars = extractHanziChars(card.hanzi);
      if (!chars.length) return;
      stage.querySelector('#dic-char-stepper').innerHTML = chars
        .map(
          (ch, idx) =>
            `<span class="step-pill ${idx === charIdx ? 'active' : idx < charIdx ? 'done' : ''}">Chữ ${idx + 1}/${chars.length}</span>`
        )
        .join('');
      widget = createHanziPracticeWidget(stage.querySelector('#dic-hw-mount'), {
        char: chars[charIdx],
        wordText: card.hanzi,
        meaning: '',
        pinyin: '',
        showMeaningHeader: false,
        initialMode: 'recall',
        stylusOnly: settings.stylusOnly,
        templateOpacity: settings.templateOpacity,
        autoCheck: settings.autoCheckHandwriting,
        topN: settings.topNCandidates,
        useOnlineFallback: settings.useOnlineRecognizeFallback,
        onCharacterResult: async (res) => {
          if (res.passed) {
            if (charIdx + 1 < chars.length) {
              charIdx++;
              setTimeout(() => mountHw(), 650);
            } else {
              await rewardListening(18);
              showAnswer(true, '✓ Viết tay nghe-chép chính xác!');
            }
          }
        },
      });
    };

    stage.querySelectorAll('[data-dtab]').forEach((tab) => {
      tab.addEventListener('click', () => {
        answerMode = tab.dataset.dtab;
        stage.querySelectorAll('[data-dtab]').forEach((t) => t.classList.toggle('active', t === tab));
        stage.querySelector('#dic-pinyin-pane').style.display = answerMode === 'pinyin' ? 'block' : 'none';
        stage.querySelector('#dic-hw-pane').style.display = answerMode === 'handwrite' ? 'block' : 'none';
        if (answerMode === 'handwrite') mountHw();
        else cleanup();
      });
    });
  }

  function renderTones(stage, card) {
    const syllables = parsePinyinSyllables(card.pinyin);
    if (!syllables.length) {
      cardIdx = (cardIdx + 1) % pool.length;
      render();
      return;
    }

    const pickedTones = new Array(syllables.length).fill(null);

    stage.innerHTML = `
      <div class="listen-box">
        <p class="muted-label">Nghe từ vựng trích từ bộ từ của bạn, sau đó chọn đúng thanh điệu cho từng âm tiết.</p>
        <div class="audio-btn-row">
          <button type="button" class="btn btn-primary btn-lg" id="tone-play">🔊 Nghe phát âm</button>
          <button type="button" class="btn btn-soft btn-lg" id="tone-play-slow">🐢 Nghe chậm</button>
        </div>

        <div class="tone-syllable-list">
          ${syllables
            .map(
              (s, sIdx) => `
            <div class="tone-syllable-card">
              <div class="tone-syl-base">Âm tiết ${sIdx + 1}: <strong>${escapeHtml(s.base)}</strong></div>
              <div class="tone-btn-row" data-sidx="${sIdx}">
                ${[1, 2, 3, 4, 5]
                  .map(
                    (t) =>
                      `<button type="button" class="btn btn-soft tone-choice" data-sidx="${sIdx}" data-tone="${t}">
                        ${t === 5 ? 'Nhẹ' : `Thanh ${t}`}
                      </button>`
                  )
                  .join('')}
              </div>
            </div>
          `
            )
            .join('')}
        </div>

        <button type="button" class="btn btn-primary btn-lg btn-block" id="tone-check-btn">Kiểm tra thanh điệu</button>
        <div id="tone-result" style="display:none;"></div>
        <div class="listen-footer">
          <button type="button" class="btn btn-soft" id="tone-next">Từ tiếp theo ▶</button>
        </div>
      </div>
    `;

    speakChinese(card.hanzi, settings.speechRate);
    stage.querySelector('#tone-play')?.addEventListener('click', () => speakChinese(card.hanzi, 'normal'));
    stage.querySelector('#tone-play-slow')?.addEventListener('click', () => speakChinese(card.hanzi, 'slow'));

    stage.querySelectorAll('.tone-choice').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sIdx = Number(btn.dataset.sidx);
        const tone = Number(btn.dataset.tone);
        pickedTones[sIdx] = tone;
        stage.querySelectorAll(`.tone-choice[data-sidx="${sIdx}"]`).forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
      });
    });

    stage.querySelector('#tone-check-btn')?.addEventListener('click', async () => {
      const allAnswered = pickedTones.every((t) => t !== null);
      if (!allAnswered) {
        stage.querySelector('#tone-result').style.display = 'block';
        stage.querySelector('#tone-result').innerHTML =
          '<div class="alert-box alert-error">Hãy chọn thanh điệu cho tất cả các âm tiết trước khi kiểm tra.</div>';
        return;
      }
      const allOk = syllables.every((s, idx) => s.tone === pickedTones[idx]);
      playFeedbackSound(allOk ? 'success' : 'error');
      if (!allOk) triggerVibration(35);
      if (allOk) await rewardListening(12);

      const expectedDesc = syllables.map((s) => `${s.syllable} (${getToneLabel(s.tone)})`).join(' · ');
      stage.querySelector('#tone-result').style.display = 'block';
      stage.querySelector('#tone-result').innerHTML = `
        <div class="alert-box ${allOk ? 'alert-ok' : 'alert-error'}">
          ${allOk ? '✓ Chính xác hoàn toàn!' : '✕ Chưa đúng hết.'}
          <div><strong class="hanzi-font">${escapeHtml(card.hanzi)}</strong> · ${escapeHtml(expectedDesc)} — ${escapeHtml(card.meaning)}</div>
        </div>
      `;
    });

    stage.querySelector('#tone-next')?.addEventListener('click', () => {
      cardIdx = (cardIdx + 1) % pool.length;
      render();
    });
  }

  function renderShadowing(stage, card) {
    const sentence = card.example || card.hanzi;
    stage.innerHTML = `
      <div class="listen-box">
        <p class="muted-label">Đọc nhại (Shadowing): nghe câu mẫu rồi đọc lại qua micro để so khớp văn bản (không chấm thanh điệu chi tiết như app native).</p>
        <div class="shadow-card">
          <div class="shadow-hanzi hanzi-font">${escapeHtml(sentence)}</div>
          <div class="muted-label">${escapeHtml(card.pinyin)} — ${escapeHtml(card.meaning)}</div>
        </div>

        <div class="audio-btn-row">
          <button type="button" class="btn btn-soft btn-lg" id="shad-play">🔊 Nghe câu mẫu</button>
          <button type="button" class="btn btn-primary btn-lg" id="shad-rec">🎙 Bấm để đọc theo</button>
        </div>

        <div id="shad-result" style="display:none;"></div>
        <div class="listen-footer">
          <button type="button" class="btn btn-soft" id="shad-next">Câu tiếp theo ▶</button>
        </div>
      </div>
    `;

    stage.querySelector('#shad-play')?.addEventListener('click', () => speakChinese(sentence, settings.speechRate));

    const recBtn = stage.querySelector('#shad-rec');
    const resEl = stage.querySelector('#shad-result');

    recBtn?.addEventListener('click', async () => {
      recBtn.disabled = true;
      recBtn.textContent = '🎙 Đang nghe... Hãy nói tiếng Trung';
      resEl.style.display = 'none';
      try {
        const res = await listenChineseSpeech();
        const { score, matchedText } = scoreShadowingSimilarity(sentence, res.alternatives);
        const passed = score >= 60;
        playFeedbackSound(passed ? 'success' : 'error');
        if (passed) await rewardListening(15);
        resEl.style.display = 'block';
        resEl.innerHTML = `
          <div class="alert-box ${passed ? 'alert-ok' : 'alert-error'}">
            Điểm khớp văn bản: <strong>${score}%</strong><br/>
            Máy nghe được: <span class="hanzi-font">${escapeHtml(matchedText || '(không nhận ra tiếng nói)')}</span>
          </div>
        `;
      } catch (err) {
        resEl.style.display = 'block';
        resEl.innerHTML = `<div class="alert-box alert-error">${escapeHtml(err.message)}</div>`;
      } finally {
        recBtn.disabled = false;
        recBtn.textContent = '🎙 Bấm để đọc theo';
      }
    });

    stage.querySelector('#shad-next')?.addEventListener('click', () => {
      cardIdx = (cardIdx + 1) % pool.length;
      render();
    });
  }

  render();
}
