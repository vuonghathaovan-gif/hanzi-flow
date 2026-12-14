/**
 * Mô-đun nhập & đồng bộ từ vựng đa nguồn:
 * - Link Google Sheet (tự tách ID + gid, thử gviz CSV rồi export?format=csv).
 * - Dán trực tiếp (TSV từ Google Sheet / Excel / Quizlet / Anki).
 * - Tải tệp (.csv, .tsv, .txt, .xlsx, .json) qua PapaParse và SheetJS.
 * - Link trực tiếp tới file CSV/JSON trên mạng.
 * Hỗ trợ UTF-8 BOM, tự nhận dấu phân cách, xem trước 10 dòng, tự đoán cột & ghép tay,
 * tự sinh pinyin khi thiếu, chuẩn hoá pinyin số thanh, và đồng bộ lại không mất tiến độ học.
 */

import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { ensurePinyin } from './pinyin.js';
import { createCardRecord } from './srs.js';
import { getCardsByDeck, getDeck, saveCardsBulk, saveDeck } from './db.js';

// Các trường chuẩn của ứng dụng
export const FIELD_DEFS = [
  { key: 'hanzi', label: 'Hán tự (bắt buộc)', required: true },
  { key: 'pinyin', label: 'Pinyin (tự sinh nếu thiếu)', required: false },
  { key: 'meaning', label: 'Nghĩa tiếng Việt (bắt buộc)', required: true },
  { key: 'example', label: 'Ví dụ', required: false },
  { key: 'hsk', label: 'Cấp HSK', required: false },
  { key: 'topic', label: 'Chủ đề', required: false },
];

/**
 * Loại bỏ UTF-8 BOM nếu có ở đầu văn bản.
 */
export function stripBOM(text) {
  if (!text) return '';
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Tách ID và gid từ đường link Google Sheet bất kỳ.
 */
export function parseGoogleSheetUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  const idMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!idMatch) return null;
  const sheetId = idMatch[1];
  const gidMatch = trimmed.match(/[#&?]gid=(\d+)/);
  const gid = gidMatch ? gidMatch[1] : '0';
  return { sheetId, gid };
}

/**
 * Kiểm tra nội dung trả về có phải trang HTML đăng nhập/báo lỗi quyền của Google hay không.
 */
function looksLikeHtml(text) {
  const head = (text || '').trim().slice(0, 300).toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html') || head.includes('<title>google sheets');
}

/**
 * Tải CSV từ Google Sheet bằng cách thử lần lượt endpoint gviz rồi export?format=csv.
 */
export async function fetchGoogleSheetCsv(url) {
  const parsed = parseGoogleSheetUrl(url);
  if (!parsed) {
    throw new Error('Link Google Sheet không hợp lệ. Vui lòng dán link có dạng https://docs.google.com/spreadsheets/d/...');
  }

  const endpoints = [
    `https://docs.google.com/spreadsheets/d/${parsed.sheetId}/gviz/tq?tqx=out:csv&gid=${parsed.gid}`,
    `https://docs.google.com/spreadsheets/d/${parsed.sheetId}/export?format=csv&gid=${parsed.gid}`,
  ];

  let lastReason = '';
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, { method: 'GET', mode: 'cors' });
      if (!res.ok) {
        lastReason = `HTTP ${res.status}`;
        continue;
      }
      const text = stripBOM(await res.text());
      if (looksLikeHtml(text)) {
        lastReason = 'Trang tính chưa bật chia sẻ công khai ("Bất kỳ ai có đường liên kết đều xem được").';
        continue;
      }
      if (!text.trim()) {
        lastReason = 'Trang tính không có dữ liệu.';
        continue;
      }
      return { text, endpoint, ...parsed };
    } catch (err) {
      lastReason = err?.message || 'Lỗi mạng hoặc bị trình duyệt chặn CORS';
    }
  }

  throw new Error(
    `Không thể tải trực tiếp từ Google Sheet (${lastReason}). ` +
      'Hãy kiểm tra quyền chia sẻ "Bất kỳ ai có đường liên kết đều xem được", hoặc chọn toàn bộ ô trên Google Sheet rồi copy/dán trực tiếp sang tab "Dán trực tiếp".'
  );
}

/**
 * Tải nội dung từ một URL trực tiếp tới tệp CSV/TSV/JSON trên mạng.
 */
export async function fetchDirectUrl(url) {
  const trimmed = (url || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error('URL phải bắt đầu bằng http:// hoặc https://');
  }
  try {
    const res = await fetch(trimmed, { method: 'GET', mode: 'cors' });
    if (!res.ok) {
      throw new Error(`Máy chủ trả về mã lỗi HTTP ${res.status}`);
    }
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const text = stripBOM(await res.text());
    if (looksLikeHtml(text)) {
      throw new Error('URL trả về trang HTML thay vì tệp dữ liệu CSV/JSON.');
    }
    return { text, contentType, isJson: contentType.includes('json') || trimmed.toLowerCase().endsWith('.json') };
  } catch (err) {
    const msg = err?.message || 'Bị chặn CORS hoặc mất kết nối';
    throw new Error(
      `Không tải được dữ liệu từ link (${msg}). Nguồn này có thể chặn CORS từ trình duyệt — bạn hãy tải tệp về máy rồi dùng mục "Tải file", hoặc copy nội dung dán vào mục "Dán trực tiếp".`
    );
  }
}

/**
 * Tự nhận dạng dấu phân cách phổ biến trong chuỗi văn bản bảng.
 */
export function detectDelimiter(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .slice(0, 8);
  const sample = lines.join('\n');
  const candidates = ['\t', ',', ';', '|'];
  let best = ',';
  let bestScore = -1;
  for (const delim of candidates) {
    const counts = lines.map((l) => l.split(delim).length - 1);
    const total = counts.reduce((a, b) => a + b, 0);
    if (total === 0) continue;
    // Ưu tiên dấu phân cách có số cột đều nhau giữa các dòng
    const avg = total / counts.length;
    const variance = counts.reduce((acc, c) => acc + Math.abs(c - avg), 0);
    const score = total * 10 - variance * 3;
    if (score > bestScore && sample.includes(delim)) {
      bestScore = score;
      best = delim;
    }
  }
  return best;
}

/**
 * Phân tích văn bản CSV/TSV/TXT (bao gồm cả export từ Anki/Pleco/Quizlet).
 * - Anki/Pleco thường có dòng metadata bắt đầu bằng '#' ở đầu tệp -> tự bỏ qua.
 */
export function parseTextTable(rawText) {
  const text = stripBOM(rawText || '').trim();
  if (!text) return { rows: [], delimiter: ',' };

  // Lọc các dòng chú thích metadata của Anki (#separator:tab, #html:false...) hoặc Pleco (//)
  const cleanedLines = text
    .split(/\r?\n/)
    .filter((line) => {
      const t = line.trim();
      if (!t) return false;
      if (t.startsWith('#separator:') || t.startsWith('#html:') || t.startsWith('#notetype:') || t.startsWith('#deck:') || t.startsWith('#tags column:')) {
        return false;
      }
      if (t.startsWith('//')) return false;
      return true;
    });

  const cleanText = cleanedLines.join('\n');
  if (!cleanText.trim()) return { rows: [], delimiter: ',' };

  const delimiter = detectDelimiter(cleanText);
  const parsed = Papa.parse(cleanText, {
    delimiter,
    skipEmptyLines: 'greedy',
  });

  const rows = (parsed.data || [])
    .map((r) => (Array.isArray(r) ? r.map((cell) => String(cell ?? '').trim()) : []))
    .filter((r) => r.some((cell) => cell !== ''));

  return { rows, delimiter };
}

/**
 * Phân tích dữ liệu JSON (mảng đối tượng hoặc mảng mảng).
 */
export function parseJsonTable(rawText) {
  const clean = stripBOM(rawText || '').trim();
  const data = JSON.parse(clean);
  if (!Array.isArray(data)) {
    throw new Error('File JSON cần là một mảng danh sách từ vựng.');
  }
  if (!data.length) return { rows: [] };

  if (Array.isArray(data[0])) {
    return {
      rows: data.map((r) => r.map((c) => String(c ?? '').trim())),
    };
  }

  // Tập hợp tất cả khoá từ các phần tử đối tượng
  const keys = [];
  const seen = new Set();
  for (const item of data) {
    if (item && typeof item === 'object') {
      for (const k of Object.keys(item)) {
        if (!seen.has(k)) {
          seen.add(k);
          keys.push(k);
        }
      }
    }
  }
  const rows = [keys];
  for (const item of data) {
    rows.push(keys.map((k) => String(item?.[k] ?? '').trim()));
  }
  return { rows };
}

/**
 * Phân tích tệp người dùng tải lên (.csv, .tsv, .txt, .xlsx, .json).
 */
export async function parseUploadedFile(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const firstSheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[firstSheetName];
    const aoa = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    const rows = aoa
      .map((r) => r.map((c) => String(c ?? '').trim()))
      .filter((r) => r.some((c) => c !== ''));
    return { rows, format: 'xlsx' };
  }

  // Đọc UTF-8 cho các tệp văn bản
  const text = await file.text();
  if (name.endsWith('.json')) {
    const { rows } = parseJsonTable(text);
    return { rows, format: 'json' };
  }

  const { rows } = parseTextTable(text);
  return { rows, format: 'text' };
}

/**
 * Kiểm tra xem dòng đầu tiên có phải dòng tiêu đề cột hay không.
 */
export function detectHeaderRow(rows) {
  if (!rows || !rows.length) return false;
  const first = rows[0].map((c) => c.toLowerCase());
  const headerKeywords = [
    'hán', 'hanzi', 'từ', 'word', 'chinese', 'character', 'chữ', '简体', '汉字', '词语',
    'pinyin', 'phiên âm', 'meaning', 'nghĩa', 'vietnamese', 'definition', 'ví dụ', 'example',
    'hsk', 'topic', 'chủ đề', 'front', 'back',
  ];
  return first.some((cell) => headerKeywords.some((kw) => cell.includes(kw)));
}

/**
 * Tự động đoán ánh xạ cột từ tiêu đề hoặc nội dung dữ liệu mẫu.
 * Trả về mapping { hanzi: colIndex, pinyin: colIndex, meaning: colIndex, ... } (-1 nếu không có).
 */
export function autoGuessMapping(rows, hasHeader) {
  const mapping = {
    hanzi: -1,
    pinyin: -1,
    meaning: -1,
    example: -1,
    hsk: -1,
    topic: -1,
  };
  if (!rows || !rows.length) return mapping;

  const colCount = Math.max(...rows.slice(0, 10).map((r) => r.length));

  if (hasHeader) {
    const headers = rows[0].map((h) => h.toLowerCase().trim());
    headers.forEach((h, idx) => {
      if (mapping.hanzi === -1 && /(hán|hanzi|chinese|汉字|简体|词语|từ vựng|word|front|char)/.test(h)) {
        mapping.hanzi = idx;
      } else if (mapping.pinyin === -1 && /(pinyin|bính âm|phiên âm|reading)/.test(h)) {
        mapping.pinyin = idx;
      } else if (mapping.meaning === -1 && /(nghĩa|meaning|việt|definition|translation|back|explain)/.test(h)) {
        mapping.meaning = idx;
      } else if (mapping.example === -1 && /(ví dụ|example|sentence|câu|例句)/.test(h)) {
        mapping.example = idx;
      } else if (mapping.hsk === -1 && /(hsk|level|cấp|trình độ)/.test(h)) {
        mapping.hsk = idx;
      } else if (mapping.topic === -1 && /(chủ đề|topic|tag|nhóm|category)/.test(h)) {
        mapping.topic = idx;
      }
    });
  }

  // Nếu tiêu đề chưa đoán đủ, phân tích nội dung 10 dòng dữ liệu đầu
  const sampleRows = rows.slice(hasHeader ? 1 : 0, hasHeader ? 11 : 10);
  const hasHanziChar = (s) => /[\u4e00-\u9fff]/.test(s || '');
  const looksLikePinyin = (s) =>
    Boolean(s) &&
    !/[\u4e00-\u9fff]/.test(s) &&
    (/([āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ])/.test(s) || /^[a-zA-ZüÜ\s1-5',.-]+$/.test(s)) &&
    !/[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i.test(s);
  const looksLikeHsk = (s) => /^(hsk\s*)?[1-9]$/i.test((s || '').trim());

  for (let col = 0; col < colCount; col++) {
    const vals = sampleRows.map((r) => r[col] || '').filter(Boolean);
    if (!vals.length) continue;

    const hanziRatio = vals.filter(hasHanziChar).length / vals.length;
    const avgLen = vals.reduce((a, v) => a + v.length, 0) / vals.length;

    if (mapping.hanzi === -1 && hanziRatio >= 0.5 && avgLen <= 8) {
      mapping.hanzi = col;
      continue;
    }
    if (mapping.pinyin === -1 && vals.filter(looksLikePinyin).length / vals.length >= 0.5 && !Object.values(mapping).includes(col)) {
      mapping.pinyin = col;
      continue;
    }
    if (mapping.hsk === -1 && vals.filter(looksLikeHsk).length / vals.length >= 0.5 && !Object.values(mapping).includes(col)) {
      mapping.hsk = col;
      continue;
    }
  }

  // Đoán nghĩa tiếng Việt cho cột chưa ghép đầu tiên không phải chữ Hán thuần
  for (let col = 0; col < colCount; col++) {
    if (Object.values(mapping).includes(col)) continue;
    const vals = sampleRows.map((r) => r[col] || '').filter(Boolean);
    if (!vals.length) continue;
    if (mapping.meaning === -1) {
      mapping.meaning = col;
    } else if (mapping.example === -1 && vals.some((v) => /[\u4e00-\u9fff]/.test(v) && v.length > 5)) {
      mapping.example = col;
    } else if (mapping.topic === -1) {
      mapping.topic = col;
    }
  }

  // Fallback tối thiểu nếu bảng có 2 cột trở lên
  if (mapping.hanzi === -1 && colCount >= 1) mapping.hanzi = 0;
  if (mapping.meaning === -1 && colCount >= 2) mapping.meaning = mapping.hanzi === 0 ? 1 : 0;

  return mapping;
}

/**
 * Chuẩn bị bản xem trước tối đa 10 dòng dữ liệu kèm tiêu đề và gợi ý ghép cột.
 */
export function prepareImportPreview(rows) {
  const hasHeader = detectHeaderRow(rows);
  const headers = hasHeader
    ? rows[0]
    : Array.from({ length: Math.max(1, ...(rows.slice(0, 10).map((r) => r.length))) }, (_, i) => `Cột ${i + 1}`);
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const mapping = autoGuessMapping(rows, hasHeader);
  return {
    hasHeader,
    headers,
    dataRows,
    previewRows: dataRows.slice(0, 10),
    totalRows: dataRows.length,
    mapping,
  };
}

/**
 * Nhập danh sách dòng đã ghép cột thành một Bộ từ mới trong IndexedDB.
 */
export async function importRowsAsDeck({
  deckName,
  sourceType, // 'gsheet' | 'paste' | 'file' | 'url' | 'sample'
  sourceUrl = '',
  mapping,
  dataRows,
}) {
  const deckId = `deck_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const now = Date.now();
  const seenHanzi = new Set();
  const cardsToSave = [];
  let duplicateCount = 0;
  let errorCount = 0;
  const errors = [];

  dataRows.forEach((row, idx) => {
    const hanzi = (mapping.hanzi >= 0 ? row[mapping.hanzi] : '')?.trim() || '';
    const rawPinyin = (mapping.pinyin >= 0 ? row[mapping.pinyin] : '')?.trim() || '';
    const meaning = (mapping.meaning >= 0 ? row[mapping.meaning] : '')?.trim() || '';
    const example = (mapping.example >= 0 ? row[mapping.example] : '')?.trim() || '';
    const hsk = (mapping.hsk >= 0 ? row[mapping.hsk] : '')?.trim() || '';
    const topic = (mapping.topic >= 0 ? row[mapping.topic] : '')?.trim() || '';

    if (!hanzi || !meaning) {
      errorCount++;
      if (errors.length < 10) {
        errors.push(`Dòng ${idx + 1}: thiếu ${!hanzi ? 'Hán tự' : 'Nghĩa tiếng Việt'}`);
      }
      return;
    }

    if (seenHanzi.has(hanzi)) {
      duplicateCount++;
      return;
    }
    seenHanzi.add(hanzi);

    const finalPinyin = ensurePinyin(hanzi, rawPinyin);
    cardsToSave.push(
      createCardRecord({
        deckId,
        hanzi,
        pinyin: finalPinyin,
        meaning,
        example,
        hsk,
        topic,
      })
    );
  });

  const deck = {
    id: deckId,
    name: (deckName || 'Bộ từ mới').trim(),
    sourceType,
    sourceUrl,
    mapping,
    enabled: true,
    createdAt: now,
    lastSyncedAt: now,
  };

  await saveDeck(deck);
  await saveCardsBulk(cardsToSave);

  return {
    deck,
    addedCount: cardsToSave.length,
    duplicateCount,
    errorCount,
    errors,
  };
}

/**
 * Trích xuất các trường từ vựng từ một dòng dữ liệu theo bản đồ ghép cột.
 */
function extractRowFields(row, mapping) {
  return {
    hanzi: (mapping.hanzi >= 0 ? row[mapping.hanzi] : '')?.trim() || '',
    rawPinyin: (mapping.pinyin >= 0 ? row[mapping.pinyin] : '')?.trim() || '',
    meaning: (mapping.meaning >= 0 ? row[mapping.meaning] : '')?.trim() || '',
    example: (mapping.example >= 0 ? row[mapping.example] : '')?.trim() || '',
    hsk: (mapping.hsk >= 0 ? row[mapping.hsk] : '')?.trim() || '',
    topic: (mapping.topic >= 0 ? row[mapping.topic] : '')?.trim() || '',
  };
}

/**
 * Gộp thêm danh sách dòng đã ghép cột vào một Bộ từ có sẵn:
 * - Ghép theo Hán tự: thêm từ mới, cập nhật nghĩa/pinyin/ví dụ nếu có thay đổi.
 * - Tuyệt đối KHÔNG làm mất tiến độ học (reading, writing, needPractice).
 * - Có thể lưu kèm link nguồn Google Sheet / URL nếu người dùng muốn dùng cho nút Đồng bộ lại.
 */
export async function mergeRowsIntoDeck({
  deckId,
  mapping,
  dataRows,
  updateExisting = true,
  sourceType,
  sourceUrl,
}) {
  const deck = await getDeck(deckId);
  if (!deck) {
    throw new Error('Không tìm thấy bộ từ đích.');
  }

  const existingCards = await getCardsByDeck(deckId);
  const byHanzi = new Map(existingCards.map((c) => [c.hanzi, c]));
  const toSave = [];
  const seenInFeed = new Set();
  const errors = [];

  let addedCount = 0;
  let updatedCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;

  dataRows.forEach((row, idx) => {
    const { hanzi, rawPinyin, meaning, example, hsk, topic } = extractRowFields(row, mapping);

    if (!hanzi || !meaning) {
      errorCount++;
      if (errors.length < 10) {
        errors.push(`Dòng ${idx + 1}: thiếu ${!hanzi ? 'Hán tự' : 'Nghĩa tiếng Việt'}`);
      }
      return;
    }

    if (seenInFeed.has(hanzi)) {
      duplicateCount++;
      return;
    }
    seenInFeed.add(hanzi);

    const finalPinyin = ensurePinyin(hanzi, rawPinyin);
    const existing = byHanzi.get(hanzi);

    if (existing) {
      if (updateExisting) {
        const changed =
          existing.meaning !== meaning ||
          existing.pinyin !== finalPinyin ||
          existing.example !== example ||
          existing.hsk !== hsk ||
          existing.topic !== topic;
        if (changed) {
          toSave.push({
            ...existing,
            pinyin: finalPinyin,
            meaning,
            example,
            hsk,
            topic,
            updatedAt: Date.now(),
          });
          updatedCount++;
          return;
        }
      }
      duplicateCount++;
    } else {
      toSave.push(
        createCardRecord({
          deckId,
          hanzi,
          pinyin: finalPinyin,
          meaning,
          example,
          hsk,
          topic,
        })
      );
      addedCount++;
    }
  });

  await saveCardsBulk(toSave);
  const updatedDeck = {
    ...deck,
    ...(sourceType ? { sourceType } : {}),
    ...(sourceUrl ? { sourceUrl, mapping } : {}),
    lastSyncedAt: Date.now(),
  };
  await saveDeck(updatedDeck);

  return {
    deck: updatedDeck,
    addedCount,
    updatedCount,
    duplicateCount,
    errorCount,
    errors,
  };
}

/**
 * Tự động tải, nhận diện cột từ link Google Sheet và thêm thẳng từ vào bộ từ có sẵn.
 */
export async function quickImportGoogleSheetToDeck({ deckId, url, saveSyncSource = true }) {
  const { text } = await fetchGoogleSheetCsv(url);
  const { rows } = parseTextTable(text);
  if (!rows.length) {
    throw new Error('Google Sheet không có dòng dữ liệu nào.');
  }
  const preview = prepareImportPreview(rows);
  if (preview.mapping.hanzi < 0 || preview.mapping.meaning < 0) {
    throw new Error(
      'Chưa tự nhận diện được đủ cột Hán tự và Nghĩa tiếng Việt. Hãy bấm "Xem trước & chỉnh cột" để ghép thủ công.'
    );
  }
  const res = await mergeRowsIntoDeck({
    deckId,
    mapping: preview.mapping,
    dataRows: preview.dataRows,
    updateExisting: true,
    sourceType: saveSyncSource ? 'gsheet' : undefined,
    sourceUrl: saveSyncSource ? url.trim() : undefined,
  });
  return {
    ...res,
    headers: preview.headers,
    mapping: preview.mapping,
  };
}

/**
 * Đồng bộ lại bộ từ từ link Google Sheet hoặc link trực tiếp:
 * - Ghép theo Hán tự.
 * - Chỉ thêm từ mới và cập nhật nghĩa/pinyin/ví dụ/HSK/chủ đề.
 * - Tuyệt đối KHÔNG làm mất tiến độ ôn tập (reading, writing, needPractice).
 */
export async function resyncDeckFromSource(deck) {
  if (!deck || !deck.sourceUrl) {
    throw new Error('Bộ từ này không có link nguồn để đồng bộ lại.');
  }

  let rows = [];
  if (deck.sourceType === 'gsheet') {
    const { text } = await fetchGoogleSheetCsv(deck.sourceUrl);
    rows = parseTextTable(text).rows;
  } else if (deck.sourceType === 'url') {
    const { text, isJson } = await fetchDirectUrl(deck.sourceUrl);
    rows = isJson ? parseJsonTable(text).rows : parseTextTable(text).rows;
  } else {
    throw new Error('Chỉ hỗ trợ đồng bộ lại với bộ từ nhập từ Google Sheet hoặc link trực tiếp.');
  }

  const preview = prepareImportPreview(rows);
  const mapping = deck.mapping && deck.mapping.hanzi >= 0 ? deck.mapping : preview.mapping;
  return mergeRowsIntoDeck({
    deckId: deck.id,
    mapping,
    dataRows: preview.dataRows,
    updateExisting: true,
  });
}
