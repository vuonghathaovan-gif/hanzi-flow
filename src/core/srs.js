/**
 * Bộ máy Lặp lại ngắt quãng (SM-2 rút gọn) và hệ thống động lực học tập nhẹ nhàng.
 * - Mỗi từ vựng có 2 lịch ôn hoàn toàn độc lập:
 *   1) reading: Đọc / nhớ nghĩa & pinyin
 *   2) writing: Nhớ cách viết chữ Hán
 * - Trạng thái từ: 'new' (Mới) | 'learning' (Đang học) | 'mastered' (Đã thuộc)
 * - Streak + tối đa 2 băng bảo vệ streak (tự dùng khi lỡ 1 ngày, nhận thêm khi đạt mốc 7 ngày liên tiếp).
 */

export const DAY_MS = 24 * 60 * 60 * 1000;

export const GOAL_LEVELS = {
  nhe: { label: 'Nhẹ', xp: 30, cards: 10, desc: 'Phù hợp duy trì thói quen 5 phút/ngày' },
  vua: { label: 'Vừa', xp: 60, cards: 20, desc: 'Ôn đều mỗi ngày 10 phút' },
  nghiem_tuc: { label: 'Nghiêm túc', xp: 100, cards: 35, desc: 'Tiến bộ nhanh cả đọc và viết' },
  cuc_manh: { label: 'Cực mạnh', xp: 160, cards: 55, desc: 'Tập trung cao độ ôn thi HSK' },
};

/**
 * Trả về chuỗi ngày YYYY-MM-DD theo múi giờ địa phương của thiết bị.
 */
export function getLocalDateStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysToDateStr(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + deltaDays);
  return getLocalDateStr(dt);
}

/**
 * Khởi tạo cấu trúc lịch ôn mặc định cho một kỹ năng ('reading' hoặc 'writing').
 */
export function createEmptySkillSchedule() {
  return {
    reps: 0,
    intervalDays: 0,
    ease: 2.5,
    lapses: 0,
    dueAt: 0, // 0 nghĩa là chưa học (từ mới) hoặc sẵn sàng học ngay
    lastReviewedAt: 0,
    correctCount: 0,
    wrongCount: 0,
    recentMistakes: 0, // Số lần sai gần đây để gắn cờ "cần luyện"
  };
}

/**
 * Tạo đối tượng thẻ từ vựng chuẩn để lưu IndexedDB.
 */
export function createCardRecord({
  id,
  deckId,
  hanzi,
  pinyin,
  meaning,
  example = '',
  hsk = '',
  topic = '',
}) {
  const now = Date.now();
  return {
    id: id || `card_${now}_${Math.random().toString(36).slice(2, 8)}`,
    deckId,
    hanzi: hanzi.trim(),
    pinyin: pinyin.trim(),
    meaning: meaning.trim(),
    example: (example || '').trim(),
    hsk: (hsk || '').trim(),
    topic: (topic || '').trim(),
    createdAt: now,
    updatedAt: now,
    needPractice: false, // Đánh dấu "cần luyện" khi viết sai nhiều
    reading: createEmptySkillSchedule(),
    writing: createEmptySkillSchedule(),
  };
}

/**
 * Thuật toán SM-2 rút gọn với 4 mức đánh giá:
 * - grade 1: Lại (Again) -> reset về 10 phút / 1 ngày
 * - grade 2: Khó (Hard)  -> tăng nhẹ khoảng ôn
 * - grade 3: Tốt (Good)  -> chuẩn SM-2
 * - grade 4: Dễ (Easy)   -> tăng nhanh hơn
 */
export function computeNextSchedule(currentSchedule, grade, now = Date.now()) {
  const s = { ...createEmptySkillSchedule(), ...(currentSchedule || {}) };
  let { reps, intervalDays, ease, lapses, correctCount, wrongCount, recentMistakes } = s;

  if (grade === 1) {
    // Lại: ôn lại sớm trong ngày / ngày mai
    reps = 0;
    intervalDays = 0; // Đánh dấu 0 ngày -> có thể lặp lại sớm hoặc ngày mai
    lapses += 1;
    ease = Math.max(1.3, ease - 0.2);
    wrongCount += 1;
    recentMistakes = Math.min(10, recentMistakes + 2);
    return {
      ...s,
      reps,
      intervalDays,
      ease: Number(ease.toFixed(2)),
      lapses,
      correctCount,
      wrongCount,
      recentMistakes,
      lastReviewedAt: now,
      dueAt: now + 10 * 60 * 1000, // 10 phút sau ôn lại
    };
  }

  correctCount += 1;
  recentMistakes = Math.max(0, recentMistakes - 1);

  if (reps === 0) {
    intervalDays = grade === 2 ? 1 : grade === 3 ? 1 : 4;
  } else if (reps === 1) {
    intervalDays = grade === 2 ? 3 : grade === 3 ? 6 : 8;
  } else {
    if (grade === 2) {
      intervalDays = Math.max(1, Math.round(intervalDays * 1.2));
    } else if (grade === 3) {
      intervalDays = Math.max(1, Math.round(intervalDays * ease));
    } else {
      intervalDays = Math.max(2, Math.round(intervalDays * ease * 1.3));
    }
  }

  reps += 1;
  if (grade === 2) {
    ease = Math.max(1.3, ease - 0.14);
  } else if (grade === 4) {
    ease = Math.min(3.0, ease + 0.15);
  }

  return {
    ...s,
    reps,
    intervalDays,
    ease: Number(ease.toFixed(2)),
    lapses,
    correctCount,
    wrongCount,
    recentMistakes,
    lastReviewedAt: now,
    dueAt: now + intervalDays * DAY_MS,
  };
}

/**
 * Dự đoán nhãn khoảng thời gian cho 4 nút Lại / Khó / Tốt / Dễ.
 */
export function previewIntervalLabels(schedule) {
  const now = Date.now();
  const formatDelta = (dueAt) => {
    const mins = Math.round((dueAt - now) / 60000);
    if (mins < 60) return `${Math.max(1, mins)} phút`;
    const days = Math.round((dueAt - now) / DAY_MS);
    if (days < 30) return `${days} ngày`;
    const months = Math.round(days / 30);
    return `${months} tháng`;
  };
  return {
    1: formatDelta(computeNextSchedule(schedule, 1, now).dueAt),
    2: formatDelta(computeNextSchedule(schedule, 2, now).dueAt),
    3: formatDelta(computeNextSchedule(schedule, 3, now).dueAt),
    4: formatDelta(computeNextSchedule(schedule, 4, now).dueAt),
  };
}

/**
 * Quy đổi số nét sai ở Chế độ luyện viết Có chữ mẫu sang mức đánh giá SM-2.
 */
export function mapWritingMistakesToGrade(mistakes, usedHint = false) {
  if (usedHint) return mistakes <= 1 ? 2 : 1;
  if (mistakes === 0) return 4; // Dễ
  if (mistakes <= 2) return 3; // Tốt
  if (mistakes <= 4) return 2; // Khó
  return 1; // Lại
}

/**
 * Tính trạng thái tổng thể của một từ:
 * - 'new' (Mới): chưa học kỹ năng nào
 * - 'mastered' (Đã thuộc): đã ôn đạt ngưỡng tốt ở cả đọc & viết (hoặc kỹ năng đang có interval >= 14 ngày và reps >= 3)
 * - 'learning' (Đang học): các trường hợp còn lại
 */
export function getCardStatus(card) {
  const r = card.reading || {};
  const w = card.writing || {};
  if ((r.reps || 0) === 0 && (w.reps || 0) === 0 && !r.lastReviewedAt && !w.lastReviewedAt) {
    return 'new';
  }
  const rOk = (r.intervalDays || 0) >= 14 && (r.reps || 0) >= 3;
  const wOk = (w.intervalDays || 0) >= 7 && (w.reps || 0) >= 2;
  if (rOk && wOk) return 'mastered';
  if ((r.intervalDays || 0) >= 21 && (w.lastReviewedAt === 0 || wOk)) return 'mastered';
  return 'learning';
}

export function getStatusLabel(status) {
  if (status === 'new') return 'Mới';
  if (status === 'mastered') return 'Đã thuộc';
  return 'Đang học';
}

/**
 * Kiểm tra xem thẻ có đến hạn ôn theo kỹ năng ('reading' | 'writing') không.
 */
export function isSkillDue(card, skill, now = Date.now()) {
  const sched = card[skill];
  if (!sched || !sched.lastReviewedAt) return false; // Chưa từng học -> là từ mới
  return (sched.dueAt || 0) <= now;
}

/**
 * Kiểm tra thẻ có phải "mới tinh" với kỹ năng này hay không.
 */
export function isSkillNew(card, skill) {
  const sched = card[skill];
  return !sched || !sched.lastReviewedAt;
}

/**
 * Đếm số thẻ đến hạn hôm nay (gộp reading và writing nhưng đếm theo lượt kỹ năng đến hạn).
 */
export function getDueSummary(cards, activeDeckIds, dailyNewLimit, newLearnedToday = 0) {
  const now = Date.now();
  const activeCards = cards.filter((c) => activeDeckIds.has(c.deckId));
  let dueReading = 0;
  let dueWriting = 0;
  let newAvailable = 0;

  for (const c of activeCards) {
    if (isSkillDue(c, 'reading', now)) dueReading++;
    if (isSkillDue(c, 'writing', now)) dueWriting++;
    if (isSkillNew(c, 'reading') || isSkillNew(c, 'writing')) newAvailable++;
  }

  const remainingNewQuota = Math.max(0, dailyNewLimit - newLearnedToday);
  const newTodayCount = Math.min(newAvailable, remainingNewQuota);

  return {
    dueReading,
    dueWriting,
    totalDueReviews: dueReading + dueWriting,
    newAvailable,
    newTodayCount,
    totalPending: dueReading + dueWriting + newTodayCount,
  };
}

/**
 * Cập nhật streak đầu ngày:
 * - Nếu người dùng bỏ lỡ đúng 1 ngày và còn băng bảo vệ -> tự động dùng 1 băng, giữ nguyên streak.
 * - Nếu bỏ lỡ nhiều hơn 1 ngày (hoặc hết băng) -> đặt streak về 0 (nhẹ nhàng, không phạt XP hay khoá tính năng).
 */
export function reconcileStreakOnOpen(settings, todayStr = getLocalDateStr()) {
  const next = { ...settings };
  if (!next.lastStudyDate) {
    next.lastStreakCheckDate = todayStr;
    return { settings: next, usedFreeze: false, lostStreak: false };
  }

  if (next.lastStreakCheckDate === todayStr) {
    return { settings: next, usedFreeze: false, lostStreak: false };
  }

  const yesterday = addDaysToDateStr(todayStr, -1);
  const twoDaysAgo = addDaysToDateStr(todayStr, -2);
  let usedFreeze = false;
  let lostStreak = false;

  if (next.lastStudyDate === todayStr || next.lastStudyDate === yesterday) {
    // Chuỗi vẫn liên tục
  } else if (next.lastStudyDate === twoDaysAgo && (next.streakFreezes || 0) > 0 && (next.streak || 0) > 0) {
    // Lỡ đúng 1 ngày (hôm qua) -> tự dùng 1 băng bảo vệ streak
    next.streakFreezes = Math.max(0, (next.streakFreezes || 0) - 1);
    next.lastStudyDate = yesterday; // Coi như hôm qua được bảo vệ
    usedFreeze = true;
  } else if ((next.streak || 0) > 0) {
    next.streak = 0;
    lostStreak = true;
  }

  next.lastStreakCheckDate = todayStr;
  return { settings: next, usedFreeze, lostStreak };
}

/**
 * Ghi nhận hoàn thành hoạt động học trong ngày để tăng streak và thưởng băng bảo vệ khi đạt mốc 7 ngày.
 */
export function recordStudyForStreak(settings, todayStr = getLocalDateStr()) {
  const next = { ...settings };
  const yesterday = addDaysToDateStr(todayStr, -1);
  let earnedFreeze = false;

  if (next.lastStudyDate === todayStr) {
    return { settings: next, earnedFreeze: false };
  }

  if (next.lastStudyDate === yesterday) {
    next.streak = (next.streak || 0) + 1;
  } else {
    next.streak = 1;
  }

  next.lastStudyDate = todayStr;
  next.lastStreakCheckDate = todayStr;
  next.longestStreak = Math.max(next.longestStreak || 0, next.streak);

  // Mỗi 7 ngày liên tiếp thưởng 1 băng bảo vệ (tối đa 2)
  if (next.streak > 0 && next.streak % 7 === 0 && (next.streakFreezes || 0) < 2) {
    next.streakFreezes = Math.min(2, (next.streakFreezes || 0) + 1);
    earnedFreeze = true;
  }

  return { settings: next, earnedFreeze };
}

/**
 * Kiểm tra mục tiêu hằng ngày đã đạt hay chưa.
 */
export function getGoalProgress(dailyLog, settings) {
  const cfg = GOAL_LEVELS[settings.goalLevel] || GOAL_LEVELS.nhe;
  const unit = settings.goalUnit === 'cards' ? 'cards' : 'xp';
  const target = unit === 'cards' ? cfg.cards : cfg.xp;
  const current = unit === 'cards' ? dailyLog.cardsReviewed || 0 : dailyLog.xp || 0;
  const pct = Math.min(100, Math.round((current / Math.max(1, target)) * 100));
  return {
    label: cfg.label,
    unit,
    unitLabel: unit === 'cards' ? 'thẻ' : 'XP',
    current,
    target,
    pct,
    achieved: current >= target,
  };
}

/**
 * Sinh danh sách 3 nhiệm vụ nhỏ mỗi ngày dựa trên nhật ký hôm nay.
 */
export function getDailyQuests(dailyLog) {
  const cards = dailyLog.cardsReviewed || 0;
  const written = dailyLog.writtenChars || 0;
  const listening = dailyLog.listeningExercises || 0;
  const claimed = new Set(dailyLog.claimedQuests || []);

  return [
    {
      id: 'quest_cards',
      title: 'Ôn 15 thẻ từ vựng',
      current: Math.min(15, cards),
      target: 15,
      done: cards >= 15,
      claimed: claimed.has('quest_cards'),
      rewardXp: 15,
    },
    {
      id: 'quest_write',
      title: 'Viết 5 chữ Hán',
      current: Math.min(5, written),
      target: 5,
      done: written >= 5,
      claimed: claimed.has('quest_write'),
      rewardXp: 20,
    },
    {
      id: 'quest_listen',
      title: 'Làm 3 bài nghe hoặc thanh điệu',
      current: Math.min(3, listening),
      target: 3,
      done: listening >= 3,
      claimed: claimed.has('quest_listen'),
      rewardXp: 15,
    },
  ];
}

/**
 * Tự động cộng XP thưởng cho các nhiệm vụ vừa hoàn thành trong ngày (mỗi nhiệm vụ nhận 1 lần).
 */
export function claimCompletedQuests(dailyLog) {
  const quests = getDailyQuests(dailyLog);
  const claimedSet = new Set(dailyLog.claimedQuests || []);
  let bonusXp = 0;
  const newlyCompleted = [];

  for (const q of quests) {
    if (q.done && !claimedSet.has(q.id)) {
      claimedSet.add(q.id);
      bonusXp += q.rewardXp;
      newlyCompleted.push(q);
    }
  }

  return {
    bonusXp,
    newlyCompleted,
    dailyLog: {
      ...dailyLog,
      xp: (dailyLog.xp || 0) + bonusXp,
      claimedQuests: Array.from(claimedSet),
    },
  };
}
