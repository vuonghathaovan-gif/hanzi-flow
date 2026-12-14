/**
 * Màn hình Bộ từ & Nhập từ vựng:
 * - Quản lý các bộ từ: bật/tắt khi học, xem danh sách từ, đồng bộ lại Google Sheet/URL
 *   (ghép theo Hán tự, không mất tiến độ), xoá bộ từ.
 * - Nhập từ 4 nguồn: Link Google Sheet, Dán trực tiếp (TSV), Tải file (.csv/.tsv/.txt/.xlsx/.json),
 *   Link trực tiếp file trên mạng + nút nạp nhanh file mẫu HSK4.
 * - Xem trước 10 dòng, tự đoán cột & cho phép ghép lại thủ công, báo cáo chi tiết sau khi nhập.
 */

import {
  deleteDeckAndCards,
  getAllCards,
  getAllDecks,
  getCardsByDeck,
  saveDeck,
} from '../core/db.js';
import {
  FIELD_DEFS,
  fetchDirectUrl,
  fetchGoogleSheetCsv,
  importRowsAsDeck,
  mergeRowsIntoDeck,
  parseJsonTable,
  parseTextTable,
  parseUploadedFile,
  prepareImportPreview,
  quickImportGoogleSheetToDeck,
  resyncDeckFromSource,
} from '../core/importer.js';
import { getCardStatus, getStatusLabel } from '../core/srs.js';
import { speakChinese } from '../core/audio.js';
import { renderNotebookSvg } from '../components/illustrations.js';
import { showToast } from '../components/toast.js';

export async function renderDecksView(container, app) {
  let activeTab = 'gsheet'; // 'gsheet' | 'paste' | 'file' | 'url'
  let previewState = null; // Lưu dữ liệu xem trước trước khi xác nhận nhập
  let lastImportReport = null;
  let inspectedDeckId = null;
  let renamingDeckId = null;
  let addToDeckId = null;
  let currentDecks = [];

  async function render() {
    const [decks, cards] = await Promise.all([getAllDecks(), getAllCards()]);
    currentDecks = decks;
    const countsByDeck = new Map();
    for (const c of cards) {
      countsByDeck.set(c.deckId, (countsByDeck.get(c.deckId) || 0) + 1);
    }

    container.innerHTML = `
      <div class="view-stack">
        <section class="card">
          <div class="section-head">
            <div class="head-with-art">
              <div class="mini-art-badge">${renderNotebookSvg(56)}</div>
              <div>
                <h1>Bộ từ &amp; Nhập từ vựng</h1>
                <p class="muted-label">Mỗi nguồn nhập là một bộ từ riêng. Bật/tắt bộ từ bất kỳ lúc nào.</p>
              </div>
            </div>
            <button type="button" class="btn btn-soft" id="btn-import-sample">✨ Nạp mẫu HSK4</button>
          </div>

          ${
            decks.length === 0
              ? '<div class="empty-box">Chưa có bộ từ nào. Hãy nhập từ Google Sheet, dán bảng hoặc nạp bộ mẫu HSK4 ở trên.</div>'
              : `
            <div class="deck-list">
              ${decks
                .map((d) => {
                  const total = countsByDeck.get(d.id) || 0;
                  const canSync = Boolean(d.sourceUrl && (d.sourceType === 'gsheet' || d.sourceType === 'url'));
                  const sourceLabel =
                    d.sourceType === 'gsheet'
                      ? 'Google Sheet'
                      : d.sourceType === 'paste'
                        ? 'Dán trực tiếp'
                        : d.sourceType === 'file'
                          ? 'Tải tệp'
                          : d.sourceType === 'url'
                            ? 'Link trực tiếp'
                            : 'Bộ mẫu';
                  const isRenaming = renamingDeckId === d.id;
                  return `
                    <div class="deck-card ${d.enabled !== false ? '' : 'is-disabled'}">
                      <div class="deck-main">
                        ${
                          isRenaming
                            ? `
                          <form class="deck-rename-form" data-id="${d.id}">
                            <input type="text" class="input deck-rename-input" value="${escapeHtml(d.name)}" maxlength="80" aria-label="Tên bộ từ mới" required />
                            <button type="submit" class="btn btn-sm btn-primary">💾 Lưu</button>
                            <button type="button" class="btn btn-sm btn-soft deck-rename-cancel">Huỷ</button>
                          </form>
                        `
                            : `
                          <label class="switch-label">
                            <input type="checkbox" class="deck-toggle" data-id="${d.id}" ${d.enabled !== false ? 'checked' : ''} />
                            <span class="deck-name">${escapeHtml(d.name)}</span>
                          </label>
                        `
                        }
                        <div class="deck-meta">
                          <span class="badge">${total} từ</span>
                          <span class="badge badge-soft">${sourceLabel}</span>
                          ${d.lastSyncedAt ? `<span class="muted-label">Cập nhật: ${new Date(d.lastSyncedAt).toLocaleDateString('vi-VN')}</span>` : ''}
                        </div>
                      </div>
                      <div class="deck-actions">
                        <button type="button" class="btn btn-sm btn-primary deck-study-btn" data-id="${d.id}" ${total === 0 ? 'disabled' : ''}>⚡ Ôn bộ này</button>
                        <button type="button" class="btn btn-sm btn-ok-soft deck-add-btn" data-id="${d.id}">➕ Thêm từ</button>
                        <button type="button" class="btn btn-sm btn-soft deck-inspect-btn" data-id="${d.id}">👁 Xem từ</button>
                        <button type="button" class="btn btn-sm btn-soft deck-rename-btn" data-id="${d.id}">✏️ Đổi tên</button>
                        ${canSync ? `<button type="button" class="btn btn-sm btn-soft deck-sync-btn" data-id="${d.id}">🔄 Đồng bộ lại</button>` : ''}
                        <button type="button" class="btn btn-sm btn-danger-soft deck-del-btn" data-id="${d.id}">🗑 Xoá</button>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
          }
        </section>

        <div id="deck-add-slot"></div>
        <div id="deck-inspector-slot"></div>

        <section class="card">
          <h2>Nhập bộ từ mới (hoặc ghép vào bộ sẵn có)</h2>
          <div class="tab-pills" role="tablist">
            <button type="button" class="tab-pill ${activeTab === 'gsheet' ? 'active' : ''}" data-tab="gsheet">📊 Google Sheet</button>
            <button type="button" class="tab-pill ${activeTab === 'paste' ? 'active' : ''}" data-tab="paste">📋 Dán trực tiếp</button>
            <button type="button" class="tab-pill ${activeTab === 'file' ? 'active' : ''}" data-tab="file">📁 Tải file</button>
            <button type="button" class="tab-pill ${activeTab === 'url' ? 'active' : ''}" data-tab="url">🌐 Link CSV/JSON</button>
          </div>

          <div class="import-panel">
            ${renderTabContent(activeTab)}
          </div>

          <div id="import-error-box" class="alert-box alert-error" style="display:none;"></div>
          <div id="import-preview-slot"></div>
          ${
            lastImportReport
              ? `
            <div class="alert-box alert-ok" style="margin-top:12px;">
              <strong>Kết quả nhập vào bộ "${escapeHtml(lastImportReport.deck.name)}":</strong>
              Thêm mới <strong>${lastImportReport.addedCount}</strong> từ ·
              ${lastImportReport.updatedCount ? `Cập nhật <strong>${lastImportReport.updatedCount}</strong> từ · ` : ''}
              Trùng bỏ qua <strong>${lastImportReport.duplicateCount}</strong> ·
              Dòng lỗi <strong>${lastImportReport.errorCount}</strong>.
              ${
                lastImportReport.errors?.length
                  ? `<div class="muted-label" style="margin-top:4px;">${lastImportReport.errors.map(escapeHtml).join(' | ')}</div>`
                  : ''
              }
            </div>
          `
              : ''
          }
        </section>
      </div>
    `;

    bindEvents(decks);
    if (addToDeckId) {
      renderAddToDeckPanel(decks.find((d) => d.id === addToDeckId));
    }
    if (inspectedDeckId) {
      await renderInspector(inspectedDeckId);
    }
    if (previewState) {
      renderPreviewBox();
    }
  }

  /**
   * Bảng "Thêm từ vào bộ từ" (hỗ trợ tự nhận diện cột từ link Google Sheet hoặc thêm nhanh 1 từ).
   */
  function renderAddToDeckPanel(deck) {
    const slot = container.querySelector('#deck-add-slot');
    if (!slot || !deck) return;

    const prefillUrl = deck.sourceType === 'gsheet' && deck.sourceUrl ? deck.sourceUrl : '';
    slot.innerHTML = `
      <section class="card card-illustrated">
        <div class="section-head">
          <div>
            <h3>➕ Thêm từ vào bộ "${escapeHtml(deck.name)}"</h3>
            <p class="muted-label">Dán link Google Sheet để máy tự nhận diện cột và gộp từ mới (giữ nguyên tiến độ học), hoặc nhập nhanh từng từ.</p>
          </div>
          <button type="button" class="btn btn-sm btn-soft" id="btn-close-add-panel">Đóng</button>
        </div>

        <div class="field-group">
          <label class="field-label" for="deck-add-gsheet-url">📊 Dán link Google Sheet (tự nhận diện Hán tự / Pinyin / Nghĩa / Ví dụ)</label>
          <input type="url" id="deck-add-gsheet-url" class="input" placeholder="https://docs.google.com/spreadsheets/d/..." value="${escapeHtml(prefillUrl)}" />
          <label class="hw-check-pill" style="width:fit-content;">
            <input type="checkbox" id="deck-add-save-link" checked />
            <span>Lưu link này để dùng nút Đồng bộ lại sau này</span>
          </label>
          <div class="quick-grid-2">
            <button type="button" class="btn btn-primary" id="btn-deck-auto-gsheet">🤖 Tự nhận diện &amp; Thêm ngay</button>
            <button type="button" class="btn btn-soft" id="btn-deck-preview-gsheet">👁 Xem trước &amp; chỉnh cột</button>
          </div>
          <div id="deck-add-gsheet-status" class="alert-box" style="display:none;"></div>
        </div>

        <hr style="border:none;border-top:2px dashed var(--border);margin:14px 0;" />

        <form id="deck-quick-word-form">
          <div class="field-label" style="margin-bottom:8px;">✍️ Hoặc thêm nhanh 1 từ mới</div>
          <div class="mapping-grid">
            <input type="text" id="qw-hanzi" class="input hanzi-font" placeholder="Hán tự * (vd: 锻炼)" required />
            <input type="text" id="qw-pinyin" class="input" placeholder="Pinyin (trống sẽ tự sinh)" />
            <input type="text" id="qw-meaning" class="input" placeholder="Nghĩa tiếng Việt * (vd: rèn luyện)" required />
            <input type="text" id="qw-example" class="input" placeholder="Ví dụ (tuỳ chọn)" />
          </div>
          <button type="submit" class="btn btn-ok-soft">➕ Thêm 1 từ vào bộ</button>
        </form>
      </section>
    `;

    slot.querySelector('#btn-close-add-panel')?.addEventListener('click', () => {
      addToDeckId = null;
      slot.innerHTML = '';
    });

    const statusBox = slot.querySelector('#deck-add-gsheet-status');
    const showStatus = (msg, ok) => {
      statusBox.textContent = msg;
      statusBox.className = `alert-box ${ok ? 'alert-ok' : 'alert-error'}`;
      statusBox.style.display = 'block';
    };

    // Tự động nhận diện cột từ Google Sheet và thêm thẳng vào bộ từ hiện tại
    slot.querySelector('#btn-deck-auto-gsheet')?.addEventListener('click', async () => {
      const url = slot.querySelector('#deck-add-gsheet-url')?.value?.trim();
      const saveLink = slot.querySelector('#deck-add-save-link')?.checked !== false;
      if (!url) {
        showStatus('Vui lòng dán đường link Google Sheet.', false);
        return;
      }
      const btn = slot.querySelector('#btn-deck-auto-gsheet');
      btn.disabled = true;
      btn.textContent = 'Đang tự nhận diện...';
      try {
        const res = await quickImportGoogleSheetToDeck({
          deckId: deck.id,
          url,
          saveSyncSource: saveLink,
        });
        lastImportReport = res;
        showToast(
          `Đã nhận diện & thêm vào "${deck.name}": +${res.addedCount} từ mới, cập nhật ${res.updatedCount} từ.`,
          'ok',
          4200
        );
        app.refreshBadges();
        await render();
      } catch (err) {
        showStatus(err.message || 'Không thể tự nhận diện từ Google Sheet.', false);
        btn.disabled = false;
        btn.textContent = '🤖 Tự nhận diện & Thêm ngay';
      }
    });

    // Tải Google Sheet để người dùng xem trước & chỉnh lại cột trước khi ghép vào bộ này
    slot.querySelector('#btn-deck-preview-gsheet')?.addEventListener('click', async () => {
      const url = slot.querySelector('#deck-add-gsheet-url')?.value?.trim();
      if (!url) {
        showStatus('Vui lòng dán đường link Google Sheet.', false);
        return;
      }
      try {
        const { text } = await fetchGoogleSheetCsv(url);
        const { rows } = parseTextTable(text);
        if (!rows.length) throw new Error('Không đọc được dòng dữ liệu nào.');
        const preview = prepareImportPreview(rows);
        previewState = {
          ...preview,
          sourceType: 'gsheet',
          sourceUrl: url,
          deckName: deck.name,
          targetDeckId: deck.id,
        };
        renderPreviewBox();
        container.querySelector('#import-preview-slot')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (err) {
        showStatus(err.message, false);
      }
    });

    // Thêm nhanh 1 từ thủ công vào bộ từ
    slot.querySelector('#deck-quick-word-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const hanzi = slot.querySelector('#qw-hanzi')?.value?.trim() || '';
      const pinyinVal = slot.querySelector('#qw-pinyin')?.value?.trim() || '';
      const meaning = slot.querySelector('#qw-meaning')?.value?.trim() || '';
      const example = slot.querySelector('#qw-example')?.value?.trim() || '';
      if (!hanzi || !meaning) {
        showToast('Vui lòng nhập Hán tự và Nghĩa tiếng Việt.', 'warn');
        return;
      }
      const res = await mergeRowsIntoDeck({
        deckId: deck.id,
        mapping: { hanzi: 0, pinyin: 1, meaning: 2, example: 3, hsk: -1, topic: -1 },
        dataRows: [[hanzi, pinyinVal, meaning, example]],
        updateExisting: true,
      });
      showToast(
        res.addedCount > 0 ? `Đã thêm "${hanzi}" vào "${deck.name}"!` : `Đã cập nhật "${hanzi}" trong "${deck.name}"!`,
        'ok'
      );
      app.refreshBadges();
      await render();
    });
  }

  function renderTabContent(tab) {
    if (tab === 'gsheet') {
      return `
        <div class="field-group">
          <label class="field-label" for="gsheet-url-input">Đường link Google Sheet</label>
          <input type="url" id="gsheet-url-input" class="input" placeholder="https://docs.google.com/spreadsheets/d/..." />
          <p class="field-hint">
            Lưu ý: Trong Google Sheet, bấm <strong>Chia sẻ (Share) → Bất kỳ ai có đường liên kết đều xem được</strong>.
            Hệ thống sẽ tự tách ID và gid để tải CSV và lưu link cho nút <em>Đồng bộ lại</em>.
          </p>
          <button type="button" class="btn btn-primary" id="btn-fetch-gsheet">Tải &amp; xem trước Google Sheet</button>
        </div>
      `;
    }
    if (tab === 'paste') {
      return `
        <div class="field-group">
          <label class="field-label" for="paste-area">Dán vùng ô từ Google Sheet / Excel / Quizlet (hỗ trợ TSV/CSV)</label>
          <textarea id="paste-area" class="textarea" rows="6" placeholder="Ví dụ:&#10;Hán tự&#9;Pinyin&#9;Nghĩa tiếng Việt&#9;Ví dụ&#9;Cấp HSK&#9;Chủ đề&#10;坚持&#9;jiān chí&#9;kiên trì&#9;每天坚持练习。&#9;HSK4&#9;Học tập"></textarea>
          <p class="field-hint">Cách này luôn hoạt động 100% không phụ thuộc mạng hay quyền chia sẻ.</p>
          <button type="button" class="btn btn-primary" id="btn-parse-paste">Phân tích &amp; xem trước</button>
        </div>
      `;
    }
    if (tab === 'file') {
      return `
        <div class="field-group">
          <label class="field-label" for="file-import-input">Chọn tệp (.csv, .tsv, .txt, .xlsx, .json — hỗ trợ Anki, Pleco, Quizlet)</label>
          <input type="file" id="file-import-input" class="input-file" accept=".csv,.tsv,.txt,.xlsx,.xls,.json" />
          <p class="field-hint">Tự đọc UTF-8 (kể cả BOM), tự nhận dấu phân cách tab / phẩy / chấm phẩy.</p>
        </div>
      `;
    }
    return `
      <div class="field-group">
        <label class="field-label" for="direct-url-input">Link trực tiếp tới file CSV hoặc JSON trên mạng</label>
        <input type="url" id="direct-url-input" class="input" placeholder="https://example.com/hsk4.csv" />
        <p class="field-hint">Nếu máy chủ nguồn chặn CORS từ trình duyệt, ứng dụng sẽ báo để bạn tải tệp về rồi nhập ở tab Tải file.</p>
        <button type="button" class="btn btn-primary" id="btn-fetch-url">Tải &amp; xem trước từ URL</button>
      </div>
    `;
  }

  function showImportError(msg) {
    const box = container.querySelector('#import-error-box');
    if (!box) return;
    box.textContent = msg;
    box.style.display = 'block';
  }

  function hideImportError() {
    const box = container.querySelector('#import-error-box');
    if (box) box.style.display = 'none';
  }

  function renderPreviewBox() {
    const slot = container.querySelector('#import-preview-slot');
    if (!slot || !previewState) return;
    const { headers, previewRows, totalRows, mapping, deckName, targetDeckId = '' } = previewState;
    const targetDeckObj = targetDeckId ? currentDecks.find((d) => d.id === targetDeckId) : null;

    slot.innerHTML = `
      <div class="preview-card">
        <div class="section-head">
          <h3>Xem trước dữ liệu (${previewRows.length}/${totalRows} dòng)</h3>
          <button type="button" class="btn btn-sm btn-soft" id="btn-cancel-preview">Đóng xem trước</button>
        </div>

        <div class="mapping-grid">
          <label class="mapping-item">
            <span>Đích lưu từ vựng</span>
            <select id="preview-target-deck" class="select">
              <option value="" ${!targetDeckObj ? 'selected' : ''}>✨ Tạo bộ từ mới</option>
              ${currentDecks
                .map(
                  (d) =>
                    `<option value="${d.id}" ${targetDeckId === d.id ? 'selected' : ''}>📥 Thêm vào bộ: ${escapeHtml(d.name)}</option>`
                )
                .join('')}
            </select>
          </label>
          <label class="mapping-item" id="preview-new-name-wrap" style="${targetDeckObj ? 'display:none;' : ''}">
            <span>Tên bộ từ mới</span>
            <input type="text" id="preview-deck-name" class="input" value="${escapeHtml(deckName)}" />
          </label>
        </div>

        <div class="mapping-grid">
          ${FIELD_DEFS.map(
            (f) => `
            <label class="mapping-item">
              <span>${f.label}</span>
              <select class="select map-select" data-field="${f.key}">
                <option value="-1">— Không dùng —</option>
                ${headers
                  .map(
                    (h, idx) =>
                      `<option value="${idx}" ${mapping[f.key] === idx ? 'selected' : ''}>Cột ${idx + 1}: ${escapeHtml(h)}</option>`
                  )
                  .join('')}
              </select>
            </label>
          `
          ).join('')}
        </div>

        <div class="table-scroll">
          <table class="preview-table">
            <thead>
              <tr>
                ${headers.map((h, i) => `<th>Cột ${i + 1}: ${escapeHtml(h)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${previewRows
                .map(
                  (row) => `
                <tr>
                  ${headers.map((_, i) => `<td>${escapeHtml(row[i] || '')}</td>`).join('')}
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>

        <div class="preview-actions">
          <button type="button" class="btn btn-primary btn-lg" id="btn-confirm-import">
            ${
              targetDeckObj
                ? `✓ Thêm ${totalRows} dòng vào bộ "${escapeHtml(targetDeckObj.name)}"`
                : `✓ Nhập ${totalRows} dòng thành bộ từ mới`
            }
          </button>
        </div>
      </div>
    `;

    slot.querySelectorAll('.map-select').forEach((sel) => {
      sel.addEventListener('change', () => {
        previewState.mapping[sel.dataset.field] = Number(sel.value);
      });
    });

    slot.querySelector('#preview-target-deck')?.addEventListener('change', (e) => {
      previewState.targetDeckId = e.target.value;
      renderPreviewBox();
    });

    slot.querySelector('#preview-deck-name')?.addEventListener('input', (e) => {
      previewState.deckName = e.target.value;
    });

    slot.querySelector('#btn-cancel-preview')?.addEventListener('click', () => {
      previewState = null;
      slot.innerHTML = '';
    });

    slot.querySelector('#btn-confirm-import')?.addEventListener('click', async () => {
      if (previewState.mapping.hanzi < 0 || previewState.mapping.meaning < 0) {
        showToast('Vui lòng chọn ít nhất cột Hán tự và cột Nghĩa tiếng Việt.', 'warn');
        return;
      }
      try {
        let report;
        if (previewState.targetDeckId) {
          report = await mergeRowsIntoDeck({
            deckId: previewState.targetDeckId,
            mapping: previewState.mapping,
            dataRows: previewState.dataRows,
            updateExisting: true,
            sourceType: previewState.sourceUrl ? previewState.sourceType : undefined,
            sourceUrl: previewState.sourceUrl || undefined,
          });
          showToast(
            `Đã thêm +${report.addedCount} từ mới${report.updatedCount ? `, cập nhật ${report.updatedCount} từ` : ''} vào "${report.deck.name}"!`,
            'ok'
          );
        } else {
          report = await importRowsAsDeck({
            deckName: previewState.deckName || 'Bộ từ mới',
            sourceType: previewState.sourceType,
            sourceUrl: previewState.sourceUrl || '',
            mapping: previewState.mapping,
            dataRows: previewState.dataRows,
          });
          showToast(`Đã nhập ${report.addedCount} từ mới!`, 'ok');
        }
        lastImportReport = report;
        previewState = null;
        app.refreshBadges();
        render();
      } catch (err) {
        showToast(err.message || 'Lỗi khi lưu bộ từ', 'error');
      }
    });
  }

  async function renderInspector(deckId, query = '') {
    const slot = container.querySelector('#deck-inspector-slot');
    if (!slot) return;
    const deckCards = await getCardsByDeck(deckId);
    const q = query.trim().toLowerCase();
    const filtered = q
      ? deckCards.filter(
          (c) =>
            c.hanzi.toLowerCase().includes(q) ||
            c.pinyin.toLowerCase().includes(q) ||
            c.meaning.toLowerCase().includes(q)
        )
      : deckCards;

    slot.innerHTML = `
      <section class="card">
        <div class="section-head">
          <h3>Danh sách từ trong bộ (${filtered.length}/${deckCards.length} từ)</h3>
          <div class="deck-actions">
            ${deckCards.length ? `<button type="button" class="btn btn-sm btn-primary" id="btn-inspector-study">⚡ Ôn bộ này</button>` : ''}
            ${deckCards.length ? `<button type="button" class="btn btn-sm btn-soft" id="btn-inspector-write">✍️ Viết bộ này</button>` : ''}
            <button type="button" class="btn btn-sm btn-soft" id="btn-close-inspector">Đóng</button>
          </div>
        </div>
        <div class="field-group">
          <input type="search" id="deck-word-search" class="input" placeholder="Tìm Hán tự, pinyin hoặc nghĩa tiếng Việt..." value="${escapeHtml(query)}" />
        </div>
        <div class="word-mini-list">
          ${filtered
            .slice(0, 120)
            .map((c) => {
              const st = getCardStatus(c);
              return `
                <div class="word-mini-row">
                  <button type="button" class="btn btn-icon btn-soft mini-speak" data-text="${escapeHtml(c.hanzi)}">🔊</button>
                  <div class="word-mini-hanzi hanzi-font">${escapeHtml(c.hanzi)}</div>
                  <div class="word-mini-body">
                    <div><strong>${escapeHtml(c.pinyin)}</strong> · ${escapeHtml(c.meaning)}</div>
                    ${c.example ? `<div class="muted-label">${escapeHtml(c.example)}</div>` : ''}
                  </div>
                  <span class="badge status-${st}">${getStatusLabel(st)}</span>
                </div>
              `;
            })
            .join('')}
          ${filtered.length > 120 ? `<div class="muted-label">Đang hiển thị 120/${filtered.length} từ đầu tiên.</div>` : ''}
        </div>
      </section>
    `;
    const searchEl = slot.querySelector('#deck-word-search');
    searchEl?.addEventListener('input', (e) => {
      renderInspector(deckId, e.target.value);
    });
    if (query) {
      searchEl?.focus();
      searchEl?.setSelectionRange(query.length, query.length);
    }
    slot.querySelector('#btn-inspector-study')?.addEventListener('click', () => {
      app.navigate('study', { deckId });
    });
    slot.querySelector('#btn-inspector-write')?.addEventListener('click', () => {
      app.navigate('write', { deckId });
    });
    slot.querySelector('#btn-close-inspector')?.addEventListener('click', () => {
      inspectedDeckId = null;
      slot.innerHTML = '';
    });
    slot.querySelectorAll('.mini-speak').forEach((b) => {
      b.addEventListener('click', () => speakChinese(b.dataset.text));
    });
  }

  function bindEvents(decks) {
    // Nạp file mẫu HSK4
    container.querySelector('#btn-import-sample')?.addEventListener('click', async () => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}sample/vocab-sample.csv`);
        if (!res.ok) throw new Error('Không tìm thấy tệp mẫu.');
        const text = await res.text();
        const { rows } = parseTextTable(text);
        const preview = prepareImportPreview(rows);
        lastImportReport = await importRowsAsDeck({
          deckName: 'HSK4 Mẫu (22 từ)',
          sourceType: 'sample',
          mapping: preview.mapping,
          dataRows: preview.dataRows,
        });
        showToast(`Đã nạp ${lastImportReport.addedCount} từ mẫu HSK4!`, 'ok');
        app.refreshBadges();
        render();
      } catch (err) {
        showToast(err.message || 'Không thể nạp mẫu HSK4', 'error');
      }
    });

    // Bật/tắt từng bộ từ
    container.querySelectorAll('.deck-toggle').forEach((chk) => {
      chk.addEventListener('change', async () => {
        const deck = decks.find((d) => d.id === chk.dataset.id);
        if (!deck) return;
        await saveDeck({ ...deck, enabled: chk.checked });
        app.refreshBadges();
        showToast(chk.checked ? `Đã bật "${deck.name}"` : `Đã tắt "${deck.name}"`, 'info');
      });
    });

    // Mở bảng thêm từ vào bộ (tự nhận diện từ Google Sheet hoặc thêm thủ công)
    container.querySelectorAll('.deck-add-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        addToDeckId = addToDeckId === btn.dataset.id ? null : btn.dataset.id;
        if (addToDeckId) {
          renderAddToDeckPanel(decks.find((d) => d.id === addToDeckId));
          container.querySelector('#deck-add-slot')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } else {
          container.querySelector('#deck-add-slot').innerHTML = '';
        }
      });
    });

    // Ôn tập trực tiếp từ bộ từ này
    container.querySelectorAll('.deck-study-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        app.navigate('study', { deckId: btn.dataset.id });
      });
    });

    // Mở ô đổi tên bộ từ
    container.querySelectorAll('.deck-rename-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        renamingDeckId = renamingDeckId === btn.dataset.id ? null : btn.dataset.id;
        render();
        if (renamingDeckId) {
          const inp = container.querySelector('.deck-rename-input');
          inp?.focus();
          inp?.select();
        }
      });
    });

    // Lưu hoặc huỷ đổi tên bộ từ
    container.querySelectorAll('.deck-rename-form').forEach((form) => {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const deck = decks.find((d) => d.id === form.dataset.id);
        const newName = form.querySelector('.deck-rename-input')?.value?.trim();
        if (!deck || !newName) {
          showToast('Tên bộ từ không được để trống.', 'warn');
          return;
        }
        await saveDeck({ ...deck, name: newName });
        renamingDeckId = null;
        showToast(`Đã đổi tên thành "${newName}"`, 'ok');
        render();
      });
    });

    container.querySelectorAll('.deck-rename-cancel').forEach((btn) => {
      btn.addEventListener('click', () => {
        renamingDeckId = null;
        render();
      });
    });

    // Xem chi tiết từ trong bộ
    container.querySelectorAll('.deck-inspect-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        inspectedDeckId = inspectedDeckId === btn.dataset.id ? null : btn.dataset.id;
        if (inspectedDeckId) {
          await renderInspector(inspectedDeckId);
        } else {
          container.querySelector('#deck-inspector-slot').innerHTML = '';
        }
      });
    });

    // Đồng bộ lại Google Sheet / URL
    container.querySelectorAll('.deck-sync-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const deck = decks.find((d) => d.id === btn.dataset.id);
        if (!deck) return;
        btn.disabled = true;
        btn.textContent = 'Đang đồng bộ...';
        try {
          const res = await resyncDeckFromSource(deck);
          showToast(
            `Đồng bộ xong: +${res.addedCount} từ mới, cập nhật ${res.updatedCount} từ (giữ nguyên tiến độ).`,
            'ok',
            4500
          );
          app.refreshBadges();
          render();
        } catch (err) {
          showToast(err.message || 'Lỗi đồng bộ lại', 'error', 5000);
          btn.disabled = false;
          btn.textContent = '🔄 Đồng bộ lại';
        }
      });
    });

    // Xoá bộ từ
    container.querySelectorAll('.deck-del-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const deck = decks.find((d) => d.id === btn.dataset.id);
        if (!deck) return;
        if (!window.confirm(`Xoá bộ từ "${deck.name}" và toàn bộ tiến độ của bộ này?`)) return;
        await deleteDeckAndCards(deck.id);
        if (inspectedDeckId === deck.id) inspectedDeckId = null;
        if (addToDeckId === deck.id) addToDeckId = null;
        showToast(`Đã xoá "${deck.name}"`, 'info');
        app.refreshBadges();
        render();
      });
    });

    // Chuyển tab nguồn nhập
    container.querySelectorAll('.tab-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        previewState = null;
        render();
      });
    });

    // 1) Google Sheet
    container.querySelector('#btn-fetch-gsheet')?.addEventListener('click', async () => {
      hideImportError();
      const url = container.querySelector('#gsheet-url-input')?.value?.trim();
      if (!url) {
        showImportError('Vui lòng dán đường link Google Sheet.');
        return;
      }
      try {
        const { text, sheetId } = await fetchGoogleSheetCsv(url);
        const { rows } = parseTextTable(text);
        if (!rows.length) throw new Error('Không đọc được dòng dữ liệu nào.');
        const preview = prepareImportPreview(rows);
        previewState = {
          ...preview,
          sourceType: 'gsheet',
          sourceUrl: url,
          deckName: `Google Sheet (${sheetId.slice(0, 6)})`,
        };
        renderPreviewBox();
      } catch (err) {
        showImportError(err.message);
      }
    });

    // 2) Dán trực tiếp
    container.querySelector('#btn-parse-paste')?.addEventListener('click', () => {
      hideImportError();
      const text = container.querySelector('#paste-area')?.value || '';
      if (!text.trim()) {
        showImportError('Vui lòng dán dữ liệu bảng vào ô văn bản.');
        return;
      }
      const { rows } = parseTextTable(text);
      if (!rows.length) {
        showImportError('Không tìm thấy dữ liệu hợp lệ.');
        return;
      }
      const preview = prepareImportPreview(rows);
      previewState = {
        ...preview,
        sourceType: 'paste',
        sourceUrl: '',
        deckName: `Từ vựng dán (${new Date().toLocaleDateString('vi-VN')})`,
      };
      renderPreviewBox();
    });

    // 3) Tải tệp
    container.querySelector('#file-import-input')?.addEventListener('change', async (e) => {
      hideImportError();
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const { rows } = await parseUploadedFile(file);
        if (!rows.length) throw new Error('Tệp không có dòng dữ liệu nào.');
        const preview = prepareImportPreview(rows);
        previewState = {
          ...preview,
          sourceType: 'file',
          sourceUrl: '',
          deckName: file.name.replace(/\.[^.]+$/, ''),
        };
        renderPreviewBox();
      } catch (err) {
        showImportError(err.message || 'Không đọc được tệp đã chọn.');
      }
    });

    // 4) Link trực tiếp
    container.querySelector('#btn-fetch-url')?.addEventListener('click', async () => {
      hideImportError();
      const url = container.querySelector('#direct-url-input')?.value?.trim();
      if (!url) {
        showImportError('Vui lòng nhập URL tới tệp CSV hoặc JSON.');
        return;
      }
      try {
        const { text, isJson } = await fetchDirectUrl(url);
        const { rows } = isJson ? parseJsonTable(text) : parseTextTable(text);
        if (!rows.length) throw new Error('Nguồn không có dữ liệu.');
        const preview = prepareImportPreview(rows);
        previewState = {
          ...preview,
          sourceType: 'url',
          sourceUrl: url,
          deckName: url.split('/').pop()?.split('?')[0] || 'Từ vựng từ URL',
        };
        renderPreviewBox();
      } catch (err) {
        showImportError(err.message);
      }
    });
  }

  await render();
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
