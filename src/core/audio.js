/**
 * Mô-đun âm thanh & giọng nói:
 * - Phát âm tiếng Trung (zh-CN) qua Web Speech API với tuỳ chọn tốc độ chậm/thường.
 * - Tạo âm báo nhẹ khi trả lời đúng/sai/hoàn thành bằng Web Audio API (chạy offline hoàn toàn).
 * - Hỗ trợ rung nhẹ phản hồi trên thiết bị cảm ứng.
 * - Hỗ trợ nhận diện giọng nói (SpeechRecognition zh-CN) cho bài Đọc nhại nếu trình duyệt hỗ trợ.
 */

let audioCtx = null;

function getAudioContext() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) audioCtx = new Ctx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Phát âm thanh phản hồi nhẹ nhàng bằng bộ dao động Web Audio API.
 */
export function playFeedbackSound(type = 'success') {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const playTone = (freq, startOffset, duration, gainVal = 0.08, wave = 'sine') => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainVal, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (type === 'success') {
      playTone(587.33, 0, 0.11, 0.07); // D5
      playTone(880, 0.08, 0.18, 0.07); // A5
    } else if (type === 'error') {
      playTone(260, 0, 0.14, 0.07, 'triangle');
      playTone(210, 0.1, 0.16, 0.06, 'triangle');
    } else if (type === 'complete') {
      playTone(523.25, 0, 0.12, 0.07);
      playTone(659.25, 0.1, 0.12, 0.07);
      playTone(783.99, 0.2, 0.25, 0.08);
    }
  } catch {
    // Bỏ qua nếu trình duyệt chặn tự phát âm thanh
  }
}

/**
 * Rung nhẹ phản hồi trên điện thoại / máy tính bảng (nếu hỗ trợ).
 */
export function triggerVibration(pattern = 25) {
  try {
    if (navigator.vibrate) {
      navigator.vibrate(pattern);
    }
  } catch {
    // Không cần xử lý lỗi khi thiết bị không hỗ trợ rung
  }
}

/**
 * Kiểm tra trình duyệt có hỗ trợ đọc văn bản (Web Speech TTS) hay không.
 */
export function isSpeechSynthesisSupported() {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

/**
 * Đọc từ hoặc câu tiếng Trung bằng giọng zh-CN.
 * @param {string} text - Văn bản tiếng Trung cần đọc
 * @param {'slow'|'normal'} speedMode - Tốc độ đọc chậm (0.65) hoặc thường (0.95)
 */
export function speakChinese(text, speedMode = 'normal') {
  return new Promise((resolve) => {
    if (!text || !isSpeechSynthesisSupported()) {
      resolve(false);
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'zh-CN';
      utter.rate = speedMode === 'slow' ? 0.65 : 0.95;

      const voices = window.speechSynthesis.getVoices();
      const zhVoice =
        voices.find((v) => v.lang === 'zh-CN') ||
        voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('zh'));
      if (zhVoice) utter.voice = zhVoice;

      utter.onend = () => resolve(true);
      utter.onerror = () => resolve(false);
      window.speechSynthesis.speak(utter);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Kiểm tra trình duyệt có hỗ trợ SpeechRecognition cho tính năng Đọc nhại hay không.
 */
export function getSpeechRecognitionClass() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported() {
  return Boolean(getSpeechRecognitionClass());
}

/**
 * Lắng nghe người dùng đọc tiếng Trung và trả về văn bản nhận diện được.
 */
export function listenChineseSpeech({ timeoutMs = 6000 } = {}) {
  const Rec = getSpeechRecognitionClass();
  if (!Rec) {
    return Promise.reject(new Error('Trình duyệt không hỗ trợ nhận diện giọng nói.'));
  }

  return new Promise((resolve, reject) => {
    const recognition = new Rec();
    recognition.lang = 'zh-CN';
    recognition.interimResults = false;
    recognition.maxAlternatives = 3;

    let finished = false;
    const timer = setTimeout(() => {
      if (!finished) {
        finished = true;
        try {
          recognition.stop();
        } catch {
          // Bỏ qua
        }
        reject(new Error('Hết thời gian chờ giọng nói. Hãy thử nói lại gần mic hơn.'));
      }
    }, timeoutMs);

    recognition.onresult = (event) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      const alternatives = [];
      const first = event.results?.[0];
      if (first) {
        for (let i = 0; i < first.length; i++) {
          alternatives.push(first[i].transcript);
        }
      }
      resolve({
        transcript: alternatives[0] || '',
        alternatives,
      });
    };

    recognition.onerror = (event) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(new Error(event.error === 'not-allowed' ? 'Chưa cấp quyền micro.' : `Lỗi micro: ${event.error}`));
    };

    recognition.onend = () => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        resolve({ transcript: '', alternatives: [] });
      }
    };

    try {
      recognition.start();
    } catch (err) {
      clearTimeout(timer);
      reject(err);
    }
  });
}

/**
 * Tính độ tương đồng ký tự Hán giữa câu gốc và câu SpeechRecognition nghe được.
 */
export function scoreShadowingSimilarity(expectedText, spokenAlternatives = []) {
  const cleanHanzi = (s) => (s || '').replace(/[^\u4e00-\u9fff]/g, '');
  const target = cleanHanzi(expectedText);
  if (!target) return { score: 0, matchedText: spokenAlternatives[0] || '' };

  let bestScore = 0;
  let bestText = spokenAlternatives[0] || '';

  for (const alt of spokenAlternatives) {
    const spoken = cleanHanzi(alt);
    if (!spoken) continue;
    // Tính LCS đơn giản để chịu được sai lệch thứ tự nhẹ
    const m = target.length;
    const n = spoken.length;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        if (target[i - 1] === spoken[j - 1]) {
          dp[i][j] = dp[i - 1][j - 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
    }
    const lcs = dp[m][n];
    const ratio = Math.round((lcs / Math.max(m, n)) * 100);
    if (ratio > bestScore) {
      bestScore = ratio;
      bestText = alt;
    }
  }

  return { score: bestScore, matchedText: bestText };
}
