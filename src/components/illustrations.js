/**
 * Bộ tranh minh hoạ 2D phong cách vẽ tay nhiều màu sắc (SVG nội tuyến, chạy 100% offline):
 * - Linh vật gấu trúc Tiểu Mặc cầm bút lông viết chữ Hán.
 * - Các huy hiệu & minh hoạ 2D cho Chuỗi ngày, Băng bảo vệ, Cúp hoàn thành, Sổ tay từ vựng, Tai nghe.
 */

/**
 * Tranh minh hoạ 2D: Gấu trúc Tiểu Mặc đang viết thư pháp chữ Hán.
 */
export function renderPandaMascotSvg(size = 96) {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <!-- Hào quang nền màu pastel -->
      <circle cx="60" cy="62" r="50" fill="#FEF3C7" stroke="#1E293B" stroke-width="3"/>
      <path d="M18 46C22 30 35 20 48 16" stroke="#F59E0B" stroke-width="3" stroke-linecap="round" stroke-dasharray="4 5"/>
      <!-- Tai gấu trúc -->
      <circle cx="34" cy="34" r="12" fill="#1E293B"/>
      <circle cx="86" cy="34" r="12" fill="#1E293B"/>
      <circle cx="34" cy="34" r="5" fill="#FDBA74"/>
      <circle cx="86" cy="34" r="5" fill="#FDBA74"/>
      <!-- Thân tròn -->
      <ellipse cx="60" cy="88" rx="28" ry="20" fill="#FFFFFF" stroke="#1E293B" stroke-width="3"/>
      <path d="M36 80C44 74 76 74 84 80" fill="#10B981" stroke="#1E293B" stroke-width="3" stroke-linejoin="round"/>
      <!-- Đầu tròn -->
      <ellipse cx="60" cy="56" rx="31" ry="26" fill="#FFFFFF" stroke="#1E293B" stroke-width="3"/>
      <!-- Vết đen quanh mắt -->
      <ellipse cx="46" cy="54" rx="9" ry="11" transform="rotate(-14 46 54)" fill="#1E293B"/>
      <ellipse cx="74" cy="54" rx="9" ry="11" transform="rotate(14 74 54)" fill="#1E293B"/>
      <!-- Mắt lấp lánh -->
      <circle cx="47" cy="53" r="3.4" fill="#FFFFFF"/>
      <circle cx="73" cy="53" r="3.4" fill="#FFFFFF"/>
      <circle cx="48" cy="52" r="1.3" fill="#1E293B"/>
      <circle cx="72" cy="52" r="1.3" fill="#1E293B"/>
      <!-- Má hồng 2D -->
      <ellipse cx="36" cy="64" rx="5.5" ry="3.2" fill="#FB7185" opacity="0.7"/>
      <ellipse cx="84" cy="64" rx="5.5" ry="3.2" fill="#FB7185" opacity="0.7"/>
      <!-- Mũi & nụ cười -->
      <ellipse cx="60" cy="62" rx="4.5" ry="3" fill="#1E293B"/>
      <path d="M54 67C56.5 70 63.5 70 66 67" stroke="#1E293B" stroke-width="2.6" stroke-linecap="round"/>
      <!-- Cuộn giấy chữ Hán + bút lông -->
      <rect x="74" y="72" width="32" height="26" rx="5" fill="#FFFBEB" stroke="#1E293B" stroke-width="2.6"/>
      <text x="90" y="91" text-anchor="middle" font-family="'Noto Sans SC','KaiTi',sans-serif" font-size="16" font-weight="700" fill="#EF4444">写</text>
      <path d="M22 92L38 72" stroke="#D97706" stroke-width="4" stroke-linecap="round"/>
      <path d="M36 74L42 66" stroke="#1E293B" stroke-width="4.5" stroke-linecap="round"/>
    </svg>
  `;
}

/**
 * Tranh minh hoạ 2D: Cúp & pháo giấy chúc mừng hoàn thành phiên học.
 */
export function renderTrophySvg(size = 92) {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="60" cy="60" r="50" fill="#DCFCE7" stroke="#1E293B" stroke-width="3"/>
      <!-- Pháo giấy màu sắc -->
      <circle cx="24" cy="36" r="4" fill="#FB7185"/>
      <circle cx="96" cy="32" r="4.5" fill="#38BDF8"/>
      <rect x="20" y="72" width="8" height="8" rx="2" transform="rotate(20 20 72)" fill="#A78BFA"/>
      <rect x="92" y="70" width="8" height="8" rx="2" transform="rotate(-18 92 70)" fill="#FBBF24"/>
      <!-- Cúp vàng 2D -->
      <path d="M38 34H82V54C82 68 72 78 60 78C48 78 38 68 38 54V34Z" fill="#FBBF24" stroke="#1E293B" stroke-width="3" stroke-linejoin="round"/>
      <path d="M38 40H26C26 52 31 58 38 58" stroke="#1E293B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M82 40H94C94 52 89 58 82 58" stroke="#1E293B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="54" y="78" width="12" height="12" fill="#F59E0B" stroke="#1E293B" stroke-width="3"/>
      <rect x="42" y="90" width="36" height="10" rx="4" fill="#F97316" stroke="#1E293B" stroke-width="3"/>
      <!-- Ngôi sao trên cúp -->
      <path d="M60 44L63.5 51L71 52L65.5 57.5L66.8 65L60 61.5L53.2 65L54.5 57.5L49 52L56.5 51L60 44Z" fill="#FFFBEB" stroke="#1E293B" stroke-width="2" stroke-linejoin="round"/>
    </svg>
  `;
}

/**
 * Tranh minh hoạ 2D: Cuốn sổ tay từ vựng đầy màu sắc.
 */
export function renderNotebookSvg(size = 72) {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 96 96" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="18" y="14" width="60" height="70" rx="10" fill="#38BDF8" stroke="#1E293B" stroke-width="3"/>
      <rect x="24" y="14" width="54" height="70" rx="10" fill="#FEF9C3" stroke="#1E293B" stroke-width="3"/>
      <rect x="14" y="24" width="10" height="8" rx="3" fill="#FB7185" stroke="#1E293B" stroke-width="2.2"/>
      <rect x="14" y="44" width="10" height="8" rx="3" fill="#34D399" stroke="#1E293B" stroke-width="2.2"/>
      <rect x="14" y="64" width="10" height="8" rx="3" fill="#A78BFA" stroke="#1E293B" stroke-width="2.2"/>
      <text x="52" y="52" text-anchor="middle" font-family="'Noto Sans SC','KaiTi',sans-serif" font-size="26" font-weight="700" fill="#0F766E">词</text>
      <path d="M35 64H68" stroke="#1E293B" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M35 72H58" stroke="#64748B" stroke-width="2.6" stroke-linecap="round"/>
    </svg>
  `;
}

/**
 * Tranh minh hoạ 2D: Bút lông & nghiên mực luyện viết.
 */
export function renderBrushSvg(size = 64) {
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 96 96" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <circle cx="48" cy="48" r="40" fill="#FFE4E6" stroke="#1E293B" stroke-width="3"/>
      <rect x="24" y="60" width="48" height="14" rx="6" fill="#334155" stroke="#1E293B" stroke-width="2.6"/>
      <ellipse cx="48" cy="60" rx="16" ry="5" fill="#0F172A"/>
      <path d="M32 52L62 20L70 28L40 60L30 62L32 52Z" fill="#FB923C" stroke="#1E293B" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M30 62L36 56L40 60L30 62Z" fill="#1E293B"/>
    </svg>
  `;
}
