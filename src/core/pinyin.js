/**
 * Tiện ích xử lý Pinyin và thanh điệu tiếng Trung:
 * - Sinh pinyin tự động bằng pinyin-pro khi dữ liệu nhập vào bị thiếu.
 * - Chuẩn hoá pinyin dạng số thanh ("ni3" -> "nǐ", "lv3" -> "lǚ").
 * - Tách thanh điệu (1, 2, 3, 4, 5-nhẹ) để phục vụ bài tập nghe thanh điệu.
 */

import { pinyin } from 'pinyin-pro';

// Bảng ánh xạ nguyên âm kèm dấu thanh 1..4
const TONE_MAP = {
  a: ['ā', 'á', 'ǎ', 'à'],
  e: ['ē', 'é', 'ě', 'è'],
  i: ['ī', 'í', 'ǐ', 'ì'],
  o: ['ō', 'ó', 'ǒ', 'ò'],
  u: ['ū', 'ú', 'ǔ', 'ù'],
  ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ'],
  A: ['Ā', 'Á', 'Ǎ', 'À'],
  E: ['Ē', 'É', 'Ě', 'È'],
  I: ['Ī', 'Í', 'Ǐ', 'Ì'],
  O: ['Ō', 'Ó', 'Ǒ', 'Ò'],
  U: ['Ū', 'Ú', 'Ǔ', 'Ù'],
  Ü: ['Ǖ', 'Ǘ', 'Ǚ', 'Ǜ'],
};

// Ánh xạ ngược từ ký tự có dấu thanh về (chữ gốc, số thanh 1..4)
const MARK_TO_BASE = {};
for (const [base, marks] of Object.entries(TONE_MAP)) {
  marks.forEach((mark, idx) => {
    MARK_TO_BASE[mark] = { base, tone: idx + 1 };
  });
}

/**
 * Đặt dấu thanh vào đúng nguyên âm theo quy tắc chuẩn của Hanyu Pinyin:
 * 1) Ưu tiên 'a' hoặc 'e'.
 * 2) Nếu có 'ou', đặt lên 'o'.
 * 3) Ngược lại đặt lên nguyên âm cuối cùng (như 'iu' -> 'u', 'ui' -> 'i').
 */
function applyToneToSyllable(rawSyllable, toneNum) {
  let syl = rawSyllable.replace(/u:|v/gi, (m) => (m === 'V' || m === 'U:' ? 'Ü' : 'ü'));
  const tone = Number(toneNum);
  if (!tone || tone < 1 || tone > 4) return syl; // Thanh 5 (thanh nhẹ) không đặt dấu

  const lower = syl.toLowerCase();
  let targetIndex = -1;

  if (lower.includes('a')) {
    targetIndex = lower.indexOf('a');
  } else if (lower.includes('e')) {
    targetIndex = lower.indexOf('e');
  } else if (lower.includes('ou')) {
    targetIndex = lower.indexOf('o');
  } else {
    for (let i = syl.length - 1; i >= 0; i--) {
      if ('aeiouüAEIOUÜ'.includes(syl[i])) {
        targetIndex = i;
        break;
      }
    }
  }

  if (targetIndex === -1) return syl;
  const ch = syl[targetIndex];
  const mapped = TONE_MAP[ch]?.[tone - 1];
  if (!mapped) return syl;
  return syl.slice(0, targetIndex) + mapped + syl.slice(targetIndex + 1);
}

/**
 * Chuẩn hoá chuỗi pinyin đầu vào:
 * - Chuyển dạng số ("ni3 hao3", "ni3hao3", "lv4", "nu:3") thành có dấu thanh chuẩn ("nǐ hǎo", "lǜ", "nǚ").
 * - Không làm biến dạng các mã như "HSK4" (chỉ khớp âm tiết có chứa nguyên âm).
 */
export function normalizePinyin(input) {
  if (!input || typeof input !== 'string') return '';
  const cleaned = input.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  // Khớp cả trường hợp dính liền ("ni3hao3") lẫn tách rời ("ni3 hao3")
  return cleaned
    .replace(
      /([bcdfghjklmnpqrstwxyzBCDFGHJKLMNPQRSTWXYZ]*[aeiouüAEIOUÜvV:]+[ngrhNGRH]*)([1-5])(?![a-zA-Z0-9])/g,
      (_, syl, tone) => applyToneToSyllable(syl, tone)
    )
    .replace(
      /([bcdfghjklmnpqrstwxyzBCDFGHJKLMNPQRSTWXYZ]*[aeiouüAEIOUÜvV:]+[ngrhNGRH]*)([1-5])(?=[a-zA-ZüÜ])/g,
      (_, syl, tone) => `${applyToneToSyllable(syl, tone)} `
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Tự động sinh pinyin có dấu thanh cho chuỗi Hán tự khi file nhập thiếu cột Pinyin.
 */
export function generatePinyin(hanzi) {
  if (!hanzi) return '';
  try {
    const res = pinyin(hanzi, { toneType: 'symbol', separator: ' ', type: 'string' });
    return (res || '').trim();
  } catch {
    return '';
  }
}

/**
 * Đảm bảo từ vựng luôn có Pinyin hợp lệ (chuẩn hoá nếu có, sinh mới nếu thiếu).
 */
export function ensurePinyin(hanzi, rawPinyin) {
  const norm = normalizePinyin(rawPinyin);
  if (norm) return norm;
  return generatePinyin(hanzi);
}

/**
 * Tách từng âm tiết từ chuỗi pinyin kèm thanh điệu (1..4, 5 = thanh nhẹ).
 * Ví dụ: "ài qíng" -> [{ syllable: "ài", base: "ai", tone: 4 }, { syllable: "qíng", base: "qing", tone: 2 }]
 */
export function parsePinyinSyllables(pinyinStr) {
  if (!pinyinStr) return [];
  const norm = normalizePinyin(pinyinStr);
  return norm
    .split(/[\s\-']+/)
    .filter(Boolean)
    .map((syl) => {
      let tone = 5;
      let base = '';
      for (const ch of syl) {
        if (MARK_TO_BASE[ch]) {
          tone = MARK_TO_BASE[ch].tone;
          base += MARK_TO_BASE[ch].base;
        } else {
          base += ch;
        }
      }
      return { syllable: syl, base: base.toLowerCase(), tone };
    });
}

/**
 * Tạo chuỗi pinyin với các thanh điệu bị đổi sai để làm phương án nhiễu cho câu hỏi trắc nghiệm.
 */
export function buildToneDistractors(pinyinStr, count = 3) {
  const syllables = parsePinyinSyllables(pinyinStr);
  if (!syllables.length) return [];

  const results = new Set();
  const maxAttempts = 24;
  let attempts = 0;

  while (results.size < count && attempts < maxAttempts) {
    attempts++;
    // Đổi ngẫu nhiên thanh điệu của 1 âm tiết trong từ
    const idx = attempts % syllables.length;
    const alt = syllables.map((s, i) => {
      if (i !== idx) return s.syllable;
      const tones = [1, 2, 3, 4].filter((t) => t !== s.tone);
      const nextTone = tones[(attempts + i) % tones.length];
      return applyToneToSyllable(s.base, nextTone);
    });
    const candidate = alt.join(' ');
    if (candidate !== normalizePinyin(pinyinStr)) {
      results.add(candidate);
    }
  }
  return Array.from(results);
}

/**
 * So sánh 2 chuỗi pinyin theo dạng chuẩn hoá (không phân biệt hoa/thường và khoảng trắng thừa).
 */
export function isPinyinMatch(input, expected) {
  const clean = (s) =>
    normalizePinyin(s || '')
      .toLowerCase()
      .replace(/[^a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]/g, '');
  const a = clean(input);
  const b = clean(expected);
  return Boolean(a && b && a === b);
}

/**
 * Trích xuất các ký tự chữ Hán (CJK Unified Ideographs) từ một từ hoặc câu.
 */
export function extractHanziChars(text) {
  if (!text) return [];
  const matches = text.match(/[\u4e00-\u9fff]/g);
  return matches || [];
}

/**
 * Tên tiếng Việt của thanh điệu.
 */
export function getToneLabel(tone) {
  switch (Number(tone)) {
    case 1:
      return 'Thanh 1 (ngang)';
    case 2:
      return 'Thanh 2 (sắc)';
    case 3:
      return 'Thanh 3 (hỏi/ngã)';
    case 4:
      return 'Thanh 4 (nặng)';
    default:
      return 'Thanh nhẹ';
  }
}
