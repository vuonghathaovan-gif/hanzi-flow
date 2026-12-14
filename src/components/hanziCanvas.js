/**
 * Thành phần Luyện viết chữ Hán cốt lõi (ưu tiên màn hình cảm ứng & bút):
 * Hỗ trợ 2 chế độ chuyển đổi nhanh ngay trên màn hình:
 * - Chế độ 1 (Có chữ mẫu): chữ mẫu mờ nằm bên dưới (chỉnh độ mờ 10-40%), kiểm tra từng nét
 *   đúng hướng & thứ tự qua hanzi-writer, rung nhẹ & gợi ý khi sai, tự tính số nét sai ra đánh giá SM-2.
 * - Chế độ 2 (Không chữ mẫu): lưới 田字格 trống, vẽ nét mượt bằng Pointer Events (DPR sắc nét,
 *   touch-action: none, tuỳ chọn chỉ nhận bút), tự kiểm tra sau ~1.5s hoặc bấm "Kiểm tra",
 *   nhận diện ứng viên Top-N, gợi ý mờ 2 giây, và luôn hiện animation thứ tự nét đối chiếu sau khi kiểm tra.
 */

import HanziWriter from 'hanzi-writer';
import { recognizeHandwriting } from '../core/recognizer.js';
import { playFeedbackSound, speakChinese, triggerVibration } from '../core/audio.js';
import { mapWritingMistakesToGrade } from '../core/srs.js';

// Bộ nạp dữ liệu nét chữ từ thư mục /hanzi-data/ (được phục vụ offline bởi Vite & Service Worker)
const charDataCache = new Map();

export async function loadHanziWriterData(char) {
  if (charDataCache.has(char)) {
    const cached = charDataCache.get(char);
    if (!cached) throw new Error('Không có dữ liệu nét chữ');
    return cached;
  }
  const res = await fetch(`${import.meta.env.BASE_URL}hanzi-data/${encodeURIComponent(char)}.json`);
  if (!res.ok) {
    charDataCache.set(char, null);
    throw new Error(`Chưa có dữ liệu nét cho chữ ${char}`);
  }
  const data = await res.json();
  charDataCache.set(char, data);
  return data;
}

/**
 * Vẽ lưới ô vuông chữ điền (田字格) sắc nét theo devicePixelRatio lên canvas.
 */
function drawTianZiGeGrid(canvas, cssSize, isDark) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cssSize * dpr);
  canvas.height = Math.round(cssSize * dpr);
  canvas.style.width = `${cssSize}px`;
  canvas.style.height = `${cssSize}px`;

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssSize, cssSize);

  const lineColor = isDark ? 'rgba(148, 163, 184, 0.34)' : 'rgba(249, 115, 22, 0.28)';
  const diagColor = isDark ? 'rgba(148, 163, 184, 0.18)' : 'rgba(251, 146, 60, 0.16)';
  const cornerColor = isDark ? 'rgba(45, 212, 191, 0.45)' : 'rgba(16, 185, 129, 0.45)';

  // Đường chéo mờ (chữ Mễ) giúp căn bố cục cân đối hơn
  ctx.save();
  ctx.strokeStyle = diagColor;
  ctx.lineWidth = 1.25;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(cssSize, cssSize);
  ctx.moveTo(cssSize, 0);
  ctx.lineTo(0, cssSize);
  ctx.stroke();

  // Đường chữ thập (chữ Điền) kiểu vở luyện viết 2D
  ctx.strokeStyle = lineColor;
  ctx.lineWidth = 1.6;
  ctx.setLineDash([7, 5]);
  ctx.beginPath();
  ctx.moveTo(cssSize / 2, 0);
  ctx.lineTo(cssSize / 2, cssSize);
  ctx.moveTo(0, cssSize / 2);
  ctx.lineTo(cssSize, cssSize / 2);
  ctx.stroke();

  // Góc khung trang trí nhẹ kiểu tranh vẽ sổ tay
  ctx.setLineDash([]);
  ctx.strokeStyle = cornerColor;
  ctx.lineWidth = 2.5;
  const pad = 10;
  const arm = 14;
  ctx.beginPath();
  ctx.moveTo(pad, pad + arm);
  ctx.lineTo(pad, pad);
  ctx.lineTo(pad + arm, pad);
  ctx.moveTo(cssSize - pad - arm, pad);
  ctx.lineTo(cssSize - pad, pad);
  ctx.lineTo(cssSize - pad, pad + arm);
  ctx.moveTo(pad, cssSize - pad - arm);
  ctx.lineTo(pad, cssSize - pad);
  ctx.lineTo(pad + arm, cssSize - pad);
  ctx.moveTo(cssSize - pad - arm, cssSize - pad);
  ctx.lineTo(cssSize - pad, cssSize - pad);
  ctx.lineTo(cssSize - pad, cssSize - pad - arm);
  ctx.stroke();
  ctx.restore();
}

/**
 * Vẽ toàn bộ danh sách nét bút mượt mà bằng đường cong bậc 2 trên canvas viết tay.
 */
function renderUserStrokes(canvas, cssSize, strokes, activeStroke, strokeColor) {
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(cssSize * dpr)) {
    canvas.width = Math.round(cssSize * dpr);
    canvas.height = Math.round(cssSize * dpr);
    canvas.style.width = `${cssSize}px`;
    canvas.style.height = `${cssSize}px`;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssSize, cssSize);

  const all = activeStroke && activeStroke.length ? [...strokes, activeStroke] : strokes;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = strokeColor;
  ctx.fillStyle = strokeColor;
  const baseWidth = Math.max(7, Math.round(cssSize * 0.036));

  for (const pts of all) {
    if (!pts.length) continue;
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0][0], pts[0][1], baseWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.lineWidth = baseWidth;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i++) {
      const midX = (pts[i][0] + pts[i + 1][0]) / 2;
      const midY = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
  }
}

/**
 * Khởi tạo widget luyện viết đầy đủ tính năng vào một phần tử DOM.
 */
export function createHanziPracticeWidget(container, options = {}) {
  let currentChar = options.char || '学';
  let mode = options.initialMode || 'trace'; // 'trace' (Chế độ 1 - Có mẫu) | 'recall' (Chế độ 2 - Không mẫu)
  let stylusOnly = Boolean(options.stylusOnly);
  let templateOpacity = Number(options.templateOpacity ?? 0.2);
  let autoCheck = options.autoCheck !== false;
  let topN = Number(options.topN || 3);
  let useOnlineFallback = options.useOnlineFallback !== false;
  let showMeaningHeader = options.showMeaningHeader !== false;

  const meaningText = options.meaning || '';
  const pinyinText = options.pinyin || '';
  const speechRate = options.speechRate || 'normal';
  const onCharacterResult = options.onCharacterResult || (() => {});
  const onSettingChange = options.onSettingChange || (() => {});

  // Trạng thái nội bộ
  let destroyed = false;
  let traceWriter = null;
  let compareWriter = null;
  let hasStrokeData = true;
  let completedTraceStrokes = 0;
  let totalMistakes = 0;
  let sessionMistakesOffset = 0;
  let finishedCurrentChar = false;

  // Dữ liệu nét vẽ cho chế độ 2 (Không chữ mẫu)
  let recallStrokes = [];
  let activeRecallStroke = null;
  let activePointerId = null;
  let autoCheckTimer = null;
  let usedHintInRecall = false;
  let hintTimeout = null;
  let lastPointerType = 'mouse';

  // Kích thước bảng viết phản hồi theo màn hình (ưu tiên rộng rãi cho cảm ứng)
  const computeBoardSize = () => {
    const maxW = Math.min(container.clientWidth || 320, 340);
    return Math.max(240, Math.min(320, maxW - 8));
  };

  let boardSize = computeBoardSize();

  container.innerHTML = `
    <div class="hw-widget">
      ${
        showMeaningHeader
          ? `
        <div class="hw-prompt-bar">
          <div class="hw-prompt-info">
            <span class="hw-pinyin">${pinyinText || ''}</span>
            <span class="hw-meaning">${meaningText || ''}</span>
          </div>
          <button type="button" class="btn btn-icon btn-soft hw-speak-btn" title="Nghe phát âm" aria-label="Nghe phát âm">
            🔊
          </button>
        </div>
      `
          : ''
      }

      <div class="hw-mode-switch" role="tablist" aria-label="Chế độ luyện viết">
        <button type="button" class="hw-mode-btn" data-mode="trace">1. Có chữ mẫu</button>
        <button type="button" class="hw-mode-btn" data-mode="recall">2. Không chữ mẫu</button>
      </div>

      <div class="hw-toggles-row">
        <label class="hw-check-pill">
          <input type="checkbox" class="hw-stylus-toggle" ${stylusOnly ? 'checked' : ''} />
          <span>Chỉ nhận bút</span>
        </label>
        <label class="hw-opacity-wrap" style="display:flex;">
          <span>Độ mờ: <strong class="hw-opacity-val">${Math.round(templateOpacity * 100)}%</strong></span>
          <input type="range" class="hw-opacity-slider" min="10" max="40" step="1" value="${Math.round(templateOpacity * 100)}" />
        </label>
        <label class="hw-check-pill hw-autocheck-wrap" style="display:none;">
          <input type="checkbox" class="hw-autocheck-toggle" ${autoCheck ? 'checked' : ''} />
          <span>Tự kiểm tra (1.5s)</span>
        </label>
      </div>

      <div class="hw-stage-area">
        <div class="hw-board-wrap" style="width:${boardSize}px;height:${boardSize}px;">
          <canvas class="hw-grid-canvas" aria-hidden="true"></canvas>
          <div class="hw-hint-overlay" style="display:none;"></div>
          <div class="hw-trace-layer"></div>
          <canvas class="hw-draw-canvas"></canvas>
        </div>

        <div class="hw-compare-box" style="display:none;">
          <div class="hw-compare-label">Thứ tự nét chuẩn</div>
          <div class="hw-compare-writer"></div>
          <button type="button" class="btn btn-sm btn-soft hw-replay-compare">▶ Xem lại nét</button>
        </div>
      </div>

      <div class="hw-status-msg" aria-live="polite"></div>
      <div class="hw-candidates-row" style="display:none;"></div>

      <div class="hw-actions-row">
        <button type="button" class="btn btn-soft hw-undo-btn">↩ Hoàn tác nét</button>
        <button type="button" class="btn btn-soft hw-clear-btn">🗑 Xoá</button>
        <button type="button" class="btn btn-soft hw-hint-btn">💡 Gợi ý</button>
        <button type="button" class="btn btn-primary hw-check-btn">✓ Kiểm tra</button>
      </div>
    </div>
  `;

  const gridCanvas = container.querySelector('.hw-grid-canvas');
  const drawCanvas = container.querySelector('.hw-draw-canvas');
  const traceLayer = container.querySelector('.hw-trace-layer');
  const hintOverlay = container.querySelector('.hw-hint-overlay');
  const modeBtns = container.querySelectorAll('.hw-mode-btn');
  const stylusToggle = container.querySelector('.hw-stylus-toggle');
  const opacityWrap = container.querySelector('.hw-opacity-wrap');
  const opacitySlider = container.querySelector('.hw-opacity-slider');
  const opacityVal = container.querySelector('.hw-opacity-val');
  const autoCheckWrap = container.querySelector('.hw-autocheck-wrap');
  const autoCheckToggle = container.querySelector('.hw-autocheck-toggle');
  const statusMsg = container.querySelector('.hw-status-msg');
  const candidatesRow = container.querySelector('.hw-candidates-row');
  const undoBtn = container.querySelector('.hw-undo-btn');
  const clearBtn = container.querySelector('.hw-clear-btn');
  const hintBtn = container.querySelector('.hw-hint-btn');
  const checkBtn = container.querySelector('.hw-check-btn');
  const compareBox = container.querySelector('.hw-compare-box');
  const compareWriterEl = container.querySelector('.hw-compare-writer');
  const replayCompareBtn = container.querySelector('.hw-replay-compare');
  const speakBtn = container.querySelector('.hw-speak-btn');

  const isDarkTheme = () => document.documentElement.getAttribute('data-theme') === 'dark';
  const getInkColor = () => (isDarkTheme() ? '#f1f5f9' : '#0f172a');
  const getOutlineRgba = () =>
    isDarkTheme()
      ? `rgba(226, 232, 240, ${templateOpacity})`
      : `rgba(71, 85, 105, ${templateOpacity})`;

  const setStatus = (msg, tone = 'neutral') => {
    statusMsg.textContent = msg;
    statusMsg.className = `hw-status-msg tone-${tone}`;
  };

  if (speakBtn) {
    speakBtn.addEventListener('click', () => {
      speakChinese(options.wordText || currentChar, speechRate);
    });
  }

  // Chống chạm nhầm lòng bàn tay ở Chế độ 1 (hanzi-writer dùng mousedown/touchstart nên chặn ở capture phase)
  traceLayer.addEventListener(
    'pointerdown',
    (e) => {
      lastPointerType = e.pointerType || 'mouse';
      if (stylusOnly && lastPointerType !== 'pen') {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true
  );

  ['touchstart', 'mousedown'].forEach((evtName) => {
    traceLayer.addEventListener(
      evtName,
      (e) => {
        if (stylusOnly && lastPointerType !== 'pen') {
          e.stopPropagation();
          e.preventDefault();
        }
      },
      true
    );
  });

  /**
   * Khởi tạo Chế độ 1 (Có chữ mẫu) bằng hanzi-writer.
   */
  async function initTraceMode(startStrokeNum = 0) {
    if (destroyed) return;
    traceLayer.innerHTML = '';
    traceWriter = null;
    finishedCurrentChar = false;

    if (startStrokeNum === 0) {
      completedTraceStrokes = 0;
      totalMistakes = 0;
      sessionMistakesOffset = 0;
    } else {
      sessionMistakesOffset = totalMistakes;
    }

    try {
      await loadHanziWriterData(currentChar);
      hasStrokeData = true;
    } catch {
      hasStrokeData = false;
      mode = 'recall';
      updateModeUI();
      setStatus(`Chữ "${currentChar}" chưa có dữ liệu nét mẫu. Đã tự chuyển sang nhận diện nét viết.`, 'info');
      initRecallMode();
      return;
    }

    if (destroyed) return;
    setStatus('Viết đè lên chữ mẫu theo đúng thứ tự và chiều nét.', 'neutral');

    traceWriter = HanziWriter.create(traceLayer, currentChar, {
      width: boardSize,
      height: boardSize,
      padding: 16,
      showOutline: true,
      showCharacter: false,
      outlineColor: getOutlineRgba(),
      strokeColor: isDarkTheme() ? '#2dd4bf' : '#0f766e',
      drawingColor: getInkColor(),
      highlightColor: '#f59e0b',
      drawingWidth: 16,
      strokeAnimationSpeed: 1.5,
      charDataLoader: (ch, onLoad, onError) => {
        loadHanziWriterData(ch).then(onLoad).catch(onError);
      },
    });

    traceWriter.quiz({
      leniency: 1.15,
      showHintAfterMisses: 2,
      highlightOnComplete: true,
      quizStartStrokeNum: startStrokeNum,
      onMistake(strokeData) {
        totalMistakes = sessionMistakesOffset + strokeData.totalMistakes;
        triggerVibration(35);
        playFeedbackSound('error');
        const msg =
          strokeData.mistakesOnStroke >= 2
            ? 'Sai nét rồi! Hãy nhìn nét màu cam gợi ý hướng viết.'
            : 'Chưa đúng hướng hoặc thứ tự nét, thử lại nhẹ nhàng nhé.';
        setStatus(msg, 'warn');
      },
      onCorrectStroke(strokeData) {
        completedTraceStrokes = strokeData.strokeNum + 1;
        setStatus(
          strokeData.strokesRemaining > 0
            ? `Đúng nét! Còn ${strokeData.strokesRemaining} nét nữa.`
            : 'Hoàn tất chữ!',
          'ok'
        );
      },
      onComplete(summary) {
        finishedCurrentChar = true;
        const mistakes = sessionMistakesOffset + (summary.totalMistakes ?? 0);
        totalMistakes = mistakes;
        const autoGrade = mapWritingMistakesToGrade(mistakes, false);
        const gradeLabel = { 1: 'Lại', 2: 'Khó', 3: 'Tốt', 4: 'Dễ' }[autoGrade];
        playFeedbackSound('success');
        triggerVibration([20, 40, 20]);
        setStatus(`Hoàn thành "${currentChar}" · Sai ${mistakes} nét → Tự xếp mức: ${gradeLabel}`, 'ok');
        onCharacterResult({
          char: currentChar,
          mode: 'trace',
          passed: true,
          mistakes,
          autoGrade,
          usedHint: false,
        });
      },
    });
  }

  /**
   * Khởi tạo Chế độ 2 (Không chữ mẫu) trên Canvas Pointer Events sắc nét.
   */
  function initRecallMode() {
    if (autoCheckTimer) {
      clearTimeout(autoCheckTimer);
      autoCheckTimer = null;
    }
    recallStrokes = [];
    activeRecallStroke = null;
    usedHintInRecall = false;
    finishedCurrentChar = false;
    compareBox.style.display = 'none';
    compareWriterEl.innerHTML = '';
    candidatesRow.style.display = 'none';
    candidatesRow.innerHTML = '';
    renderUserStrokes(drawCanvas, boardSize, recallStrokes, null, getInkColor());
    setStatus('Nhớ lại và viết chữ Hán vào ô lưới bên trên.', 'neutral');
  }

  /**
   * Hiển thị animation thứ tự nét chuẩn cạnh bên để người học đối chiếu sau khi kiểm tra.
   */
  async function showCompareStrokeAnimation() {
    compareWriterEl.innerHTML = '';
    compareBox.style.display = 'flex';
    const smallSize = Math.min(130, Math.round(boardSize * 0.44));

    try {
      await loadHanziWriterData(currentChar);
      compareWriter = HanziWriter.create(compareWriterEl, currentChar, {
        width: smallSize,
        height: smallSize,
        padding: 8,
        showOutline: true,
        outlineColor: isDarkTheme() ? '#475569' : '#cbd5e1',
        strokeColor: isDarkTheme() ? '#2dd4bf' : '#0f766e',
        radicalColor: '#d97706',
        strokeAnimationSpeed: 1.2,
        delayBetweenStrokes: 250,
        charDataLoader: (ch, onLoad, onError) => {
          loadHanziWriterData(ch).then(onLoad).catch(onError);
        },
      });
      compareWriter.animateCharacter();
    } catch {
      compareWriterEl.innerHTML = `<div class="hw-fallback-char">${currentChar}</div>`;
    }
  }

  /**
   * Thực hiện nhận diện chữ viết tay ở Chế độ 2 và chấm đạt nếu nằm trong top N.
   */
  async function checkRecallWriting() {
    if (autoCheckTimer) {
      clearTimeout(autoCheckTimer);
      autoCheckTimer = null;
    }
    if (!recallStrokes.length) {
      setStatus('Bạn chưa viết nét nào trên bảng.', 'warn');
      return;
    }
    setStatus('Đang nhận diện nét viết...', 'info');

    try {
      const candidates = await recognizeHandwriting({
        strokes: recallStrokes,
        width: boardSize,
        height: boardSize,
        targetChar: currentChar,
        topN,
        useOnlineFallback,
      });

      const topSlice = candidates.slice(0, topN);
      const passed = topSlice.some((c) => c.character === currentChar);
      const exactRank = candidates.findIndex((c) => c.character === currentChar) + 1;

      candidatesRow.style.display = 'flex';
      candidatesRow.innerHTML = `
        <span class="hw-cand-title">Ứng viên nhận diện:</span>
        ${
          candidates.slice(0, 6).length
            ? candidates
                .slice(0, 6)
                .map(
                  (c, idx) => `
                <span class="hw-cand-chip ${c.character === currentChar ? 'is-target' : ''} ${
                    idx < topN ? 'in-top' : ''
                  }">${c.character}</span>
              `
                )
                .join('')
            : '<span class="muted">Không nhận diện được chữ phù hợp</span>'
        }
      `;

      await showCompareStrokeAnimation();

      if (passed) {
        playFeedbackSound('success');
        triggerVibration(25);
        finishedCurrentChar = true;
        const autoGrade = usedHintInRecall ? 2 : exactRank === 1 ? 4 : 3;
        setStatus(
          `Chính xác! Chữ "${currentChar}" đứng hạng #${exactRank} (Top ${topN})${
            usedHintInRecall ? ' · Đã dùng gợi ý' : ''
          }.`,
          'ok'
        );
        onCharacterResult({
          char: currentChar,
          mode: 'recall',
          passed: true,
          rank: exactRank,
          mistakes: usedHintInRecall ? 2 : exactRank === 1 ? 0 : 1,
          autoGrade,
          usedHint: usedHintInRecall,
        });
      } else {
        playFeedbackSound('error');
        triggerVibration(40);
        setStatus(
          `Chưa khớp chữ "${currentChar}" trong Top ${topN}. Hãy đối chiếu với thứ tự nét chuẩn bên cạnh và viết lại nhé.`,
          'warn'
        );
        onCharacterResult({
          char: currentChar,
          mode: 'recall',
          passed: false,
          rank: exactRank || 0,
          mistakes: 4,
          autoGrade: 1,
          usedHint: usedHintInRecall,
        });
      }
    } catch (err) {
      setStatus(`Lỗi nhận diện: ${err?.message || 'Không rõ'}`, 'warn');
    }
  }

  // Sự kiện Pointer Events trên Canvas chế độ 2 (ngón tay, bút cảm ứng, chuột)
  const getLocalPoint = (e) => {
    const rect = drawCanvas.getBoundingClientRect();
    return [
      Math.max(0, Math.min(boardSize, e.clientX - rect.left)),
      Math.max(0, Math.min(boardSize, e.clientY - rect.top)),
    ];
  };

  drawCanvas.addEventListener('pointerdown', (e) => {
    if (mode !== 'recall') return;
    if (stylusOnly && e.pointerType !== 'pen') return;
    e.preventDefault();
    if (autoCheckTimer) {
      clearTimeout(autoCheckTimer);
      autoCheckTimer = null;
    }
    activePointerId = e.pointerId;
    try {
      drawCanvas.setPointerCapture(e.pointerId);
    } catch {
      // Bỏ qua nếu trình duyệt giả lập không hỗ trợ
    }
    activeRecallStroke = [getLocalPoint(e)];
    renderUserStrokes(drawCanvas, boardSize, recallStrokes, activeRecallStroke, getInkColor());
  });

  drawCanvas.addEventListener('pointermove', (e) => {
    if (mode !== 'recall' || activePointerId !== e.pointerId || !activeRecallStroke) return;
    e.preventDefault();
    const pt = getLocalPoint(e);
    const last = activeRecallStroke[activeRecallStroke.length - 1];
    const dx = pt[0] - last[0];
    const dy = pt[1] - last[1];
    // Lọc bớt điểm quá dày để nét mượt và nhẹ bộ nhớ
    if (dx * dx + dy * dy >= 4) {
      activeRecallStroke.push(pt);
      renderUserStrokes(drawCanvas, boardSize, recallStrokes, activeRecallStroke, getInkColor());
    }
  });

  const endRecallStroke = (e) => {
    if (mode !== 'recall' || activePointerId !== e.pointerId || !activeRecallStroke) return;
    e.preventDefault();
    recallStrokes.push(activeRecallStroke);
    activeRecallStroke = null;
    activePointerId = null;
    renderUserStrokes(drawCanvas, boardSize, recallStrokes, null, getInkColor());

    if (autoCheck && !finishedCurrentChar) {
      if (autoCheckTimer) clearTimeout(autoCheckTimer);
      autoCheckTimer = setTimeout(() => {
        checkRecallWriting();
      }, 1500);
    }
  };

  drawCanvas.addEventListener('pointerup', endRecallStroke);
  drawCanvas.addEventListener('pointercancel', endRecallStroke);

  // Đồng bộ giao diện theo chế độ đang chọn
  function updateModeUI() {
    modeBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    const isTrace = mode === 'trace';
    traceLayer.style.display = isTrace ? 'block' : 'none';
    drawCanvas.style.display = isTrace ? 'none' : 'block';
    opacityWrap.style.display = isTrace ? 'flex' : 'none';
    autoCheckWrap.style.display = isTrace ? 'none' : 'flex';
    checkBtn.style.display = isTrace ? 'none' : 'inline-flex';
    hintBtn.style.display = 'inline-flex';
    if (!isTrace) {
      candidatesRow.style.display = 'none';
    } else {
      compareBox.style.display = 'none';
    }
  }

  // Các nút điều khiển
  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetMode = btn.dataset.mode;
      if (targetMode === mode) return;
      mode = targetMode;
      updateModeUI();
      if (mode === 'trace') {
        initTraceMode(0);
      } else {
        initRecallMode();
      }
    });
  });

  stylusToggle.addEventListener('change', () => {
    stylusOnly = stylusToggle.checked;
    onSettingChange({ stylusOnly });
  });

  opacitySlider.addEventListener('input', () => {
    templateOpacity = Number(opacitySlider.value) / 100;
    opacityVal.textContent = `${opacitySlider.value}%`;
    if (traceWriter) {
      traceWriter.updateColor('outlineColor', getOutlineRgba(), { duration: 40 });
    }
    onSettingChange({ templateOpacity });
  });

  autoCheckToggle.addEventListener('change', () => {
    autoCheck = autoCheckToggle.checked;
    onSettingChange({ autoCheckHandwriting: autoCheck });
  });

  undoBtn.addEventListener('click', () => {
    if (mode === 'trace') {
      if (completedTraceStrokes > 0) {
        completedTraceStrokes = Math.max(0, completedTraceStrokes - 1);
        initTraceMode(completedTraceStrokes);
      } else {
        initTraceMode(0);
      }
    } else {
      if (autoCheckTimer) clearTimeout(autoCheckTimer);
      recallStrokes.pop();
      finishedCurrentChar = false;
      renderUserStrokes(drawCanvas, boardSize, recallStrokes, null, getInkColor());
    }
  });

  clearBtn.addEventListener('click', () => {
    if (mode === 'trace') {
      initTraceMode(0);
    } else {
      initRecallMode();
    }
  });

  hintBtn.addEventListener('click', () => {
    if (mode === 'trace') {
      if (traceWriter) {
        traceWriter.highlightStroke(completedTraceStrokes);
        setStatus('Đã phát gợi ý nét tiếp theo.', 'info');
      }
    } else {
      usedHintInRecall = true;
      hintOverlay.textContent = currentChar;
      hintOverlay.style.display = 'flex';
      if (hintTimeout) clearTimeout(hintTimeout);
      hintTimeout = setTimeout(() => {
        hintOverlay.style.display = 'none';
      }, 2000);
      setStatus('Đã hiện chữ mẫu mờ trong 2 giây (tính là có dùng gợi ý).', 'info');
    }
  });

  checkBtn.addEventListener('click', () => {
    checkRecallWriting();
  });

  replayCompareBtn.addEventListener('click', () => {
    if (compareWriter) {
      compareWriter.animateCharacter();
    }
  });

  // Khởi tạo lần đầu
  drawTianZiGeGrid(gridCanvas, boardSize, isDarkTheme());
  updateModeUI();
  if (mode === 'trace') {
    initTraceMode(0);
  } else {
    initRecallMode();
  }

  return {
    setCharacter(nextChar, nextMode) {
      currentChar = nextChar;
      if (nextMode) mode = nextMode;
      boardSize = computeBoardSize();
      const wrap = container.querySelector('.hw-board-wrap');
      if (wrap) {
        wrap.style.width = `${boardSize}px`;
        wrap.style.height = `${boardSize}px`;
      }
      drawTianZiGeGrid(gridCanvas, boardSize, isDarkTheme());
      updateModeUI();
      if (mode === 'trace') {
        initTraceMode(0);
      } else {
        initRecallMode();
      }
    },
    destroy() {
      destroyed = true;
      if (autoCheckTimer) clearTimeout(autoCheckTimer);
      if (hintTimeout) clearTimeout(hintTimeout);
      traceWriter = null;
      compareWriter = null;
    },
  };
}
