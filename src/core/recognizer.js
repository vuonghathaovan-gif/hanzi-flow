/**
 * Bộ nhận diện chữ Hán viết tay offline + dự phòng online:
 * - Mặc định chạy hoàn toàn offline bằng hanzilookup-js với bộ dữ liệu Make Me A Hanzi (/data/mmah.json).
 * - Khi người dùng bật tuỳ chọn dự phòng và đang có mạng, có thể gọi thêm Google Input Tools
 *   nếu kết quả offline chưa chứa chữ mong muốn hoặc không rõ ràng.
 */

import { AnalyzedCharacter, Matcher, data as hlData, decodeCompact } from 'hanzilookup-js';

let initPromise = null;
let matcherInstance = null;

/**
 * Tải và giải mã bộ dữ liệu nhận diện mmah.json (chỉ tải một lần duy nhất).
 */
export async function ensureRecognizerReady() {
  if (matcherInstance) return matcherInstance;
  if (!initPromise) {
    initPromise = (async () => {
      const res = await fetch(`${import.meta.env.BASE_URL}data/mmah.json`);
      if (!res.ok) {
        throw new Error('Không thể tải dữ liệu nhận diện chữ viết tay mmah.json');
      }
      const json = await res.json();
      hlData.mmah = {
        ...json,
        substrokes: decodeCompact(json.substrokes),
      };
      matcherInstance = new Matcher('mmah', 0.25);
      return matcherInstance;
    })();
  }
  return initPromise;
}

/**
 * Chuẩn hoá toạ độ nét vẽ từ kích thước canvas (width x height) sang không gian 256x256 của hanzilookup-js.
 * Đảm bảo mỗi nét có ít nhất 2 điểm để các nét chấm (丶) vẫn được phân tích.
 */
function normalizeStrokesForLookup(strokes, width, height) {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  return strokes
    .filter((st) => Array.isArray(st) && st.length > 0)
    .map((st) => {
      const scaled = st.map(([x, y]) => [
        Math.max(0, Math.min(256, Math.round((x / w) * 256))),
        Math.max(0, Math.min(256, Math.round((y / h) * 256))),
      ]);
      if (scaled.length === 1) {
        const [x, y] = scaled[0];
        scaled.push([Math.min(256, x + 2), Math.min(256, y + 2)]);
      }
      return scaled;
    });
}

/**
 * Nhận diện offline bằng hanzilookup-js, trả về danh sách tối đa `limit` chữ ứng viên.
 */
export async function recognizeOffline(strokes, width, height, limit = 8) {
  if (!strokes || strokes.length === 0) return [];
  const matcher = await ensureRecognizerReady();
  const norm = normalizeStrokesForLookup(strokes, width, height);
  if (!norm.length) return [];

  const analyzed = new AnalyzedCharacter(norm);
  if (!analyzed.analyzedStrokes || analyzed.analyzedStrokes.length === 0) {
    return [];
  }

  return new Promise((resolve) => {
    matcher.match(analyzed, limit, (matches) => {
      resolve(
        (matches || []).map((m) => ({
          character: m.character,
          score: m.score,
          source: 'offline',
        }))
      );
    });
  });
}

/**
 * Dự phòng nhận diện online qua Google Input Tools (chỉ dùng khi có mạng và được cho phép).
 */
export async function recognizeGoogleOnline(strokes, width, height) {
  if (!navigator.onLine || !strokes || !strokes.length) return [];

  const ink = strokes.map((st) => {
    const xs = [];
    const ys = [];
    for (const [x, y] of st) {
      xs.push(Math.round((x / Math.max(1, width)) * 256));
      ys.push(Math.round((y / Math.max(1, height)) * 256));
    }
    return [xs, ys, []];
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);

  try {
    const res = await fetch(
      'https://inputtools.google.com/request?ime=handwriting&app=autodraw&dbg=1&cs=1&oe=UTF-8',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          options: 'enable_pre_space',
          requests: [
            {
              writing_guide: { writing_area_width: 256, writing_area_height: 256 },
              ink,
              language: 'zh-Hans',
            },
          ],
        }),
      }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const json = await res.json();
    const candidates = json?.[1]?.[0]?.[1];
    if (!Array.isArray(candidates)) return [];
    return candidates
      .filter((c) => /[\u4e00-\u9fff]/.test(c))
      .map((ch) => ({ character: ch, score: 1, source: 'online' }));
  } catch {
    clearTimeout(timer);
    return [];
  }
}

/**
 * Hàm nhận diện tổng hợp:
 * 1) Chạy offline trước (nhanh, hoạt động mọi lúc).
 * 2) Nếu bật dự phòng online và chữ mục tiêu chưa nằm trong topN (hoặc offline ít ứng viên),
 *    thử hỏi thêm Google Input Tools và gộp danh sách ứng viên không trùng lặp.
 */
export async function recognizeHandwriting({
  strokes,
  width,
  height,
  targetChar = '',
  topN = 3,
  useOnlineFallback = true,
}) {
  const offlineList = await recognizeOffline(strokes, width, height, Math.max(8, topN + 4));
  const merged = [...offlineList];

  const foundInTopOffline =
    targetChar && offlineList.slice(0, topN).some((item) => item.character === targetChar);

  if (useOnlineFallback && navigator.onLine && (!foundInTopOffline || offlineList.length < 3)) {
    const onlineList = await recognizeGoogleOnline(strokes, width, height);
    const seen = new Set(merged.map((m) => m.character));
    for (const item of onlineList) {
      // Giữ lại chữ Hán đơn lẻ từ ứng viên online
      const single = item.character.slice(0, 1);
      if (/[\u4e00-\u9fff]/.test(single) && !seen.has(single)) {
        seen.add(single);
        merged.push({ ...item, character: single });
      }
    }
  }

  return merged;
}
