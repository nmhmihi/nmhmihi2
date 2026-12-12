/**
 * ============================================================================
 * GOOGLE APPS SCRIPT - ĐỒNG BỘ 2 CHIỀU GIAO DỊCH TWD <-> VND
 * ============================================================================
 * Hướng dẫn triển khai nhanh:
 * 1. Mở Google Sheet mới -> Tiện ích mở rộng (Extensions) -> Apps Script.
 * 2. Xóa toàn bộ mã mặc định và dán toàn bộ đoạn mã này vào.
 * 3. Lưu lại (Ctrl + S), chọn hàm "setupSheetUI" trên thanh công cụ và bấm Chạy (Run) 1 lần để tạo tiêu đề & ẩn cột G.
 * 4. Bấm Triển khai (Deploy) -> Tùy chọn triển khai mới (New deployment):
 *    - Loại: Ứng dụng web (Web app)
 *    - Thực thi dưới dạng (Execute as): Tôi (Me)
 *    - Ai có quyền truy cập (Who has access): Bất kỳ ai (Anyone)
 * 5. Sao chép URL Ứng dụng web (https://script.google.com/macros/s/.../exec)
 *    và dán vào src/lib/google-sheets-sync.ts (hoặc biến môi trường NEXT_PUBLIC_GOOGLE_SHEETS_WEBHOOK_URL).
 */

var SHEET_NAME = 'GiaoDich';
var HEADERS = ['Người gửi', 'TWD', 'VND', 'Phí', 'Tỷ giá', 'Thời gian', 'ID'];
var SUMMARY_ID = '__SUMMARY__';
var SUMMARY_LABEL = 'TỔNG KẾT';
var TIMEZONE = 'Asia/Ho_Chi_Minh';

/**
 * Lấy sheet mục tiêu (ưu tiên tên SHEET_NAME, nếu chưa có thì lấy sheet đầu tiên)
 */
function getTargetSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.getSheets()[0];
  }
  return sheet;
}

/**
 * Đảm bảo bảng tính đã có hàng tiêu đề chuẩn và cột G được ẩn
 */
function ensureSheetInitialized_(sheet) {
  var maxCols = sheet.getMaxColumns();
  if (maxCols < 7) {
    sheet.insertColumnsAfter(maxCols, 7 - maxCols);
  }
  var firstCell = String(sheet.getRange(1, 1).getDisplayValue() || '').trim();
  if (firstCell === '') {
    setupSheetUI();
  } else if (!sheet.isColumnHiddenByUser(7)) {
    sheet.hideColumns(7);
  }
}

/**
 * Thiết lập giao diện chuẩn cho Google Sheet:
 * - Đúng 6 cột hiển thị A -> F, cột G ẩn lưu ID + metadata
 * - Khóa định dạng chuỗi (@) toàn bộ vùng dữ liệu
 * - Định dạng lại các dòng giao dịch & dòng TỔNG KẾT nếu đã có dữ liệu
 */
function setupSheetUI() {
  var sheet = getTargetSheet_();

  // Đảm bảo đúng 7 cột (A -> F hiển thị, G ẩn lưu ID)
  var maxCols = sheet.getMaxColumns();
  if (maxCols < 7) {
    sheet.insertColumnsAfter(maxCols, 7 - maxCols);
  } else if (maxCols > 7) {
    sheet.deleteColumns(8, maxCols - 7);
  }

  // Khóa định dạng chuỗi (@) cho toàn bộ 7 cột để Google Sheet không bao giờ tự đổi dấu chấm
  sheet.getRange(1, 1, sheet.getMaxRows(), 7).setNumberFormat('@');

  // Ghi hàng tiêu đề (Dòng 1)
  var headerRange = sheet.getRange(1, 1, 1, 7);
  headerRange.setNumberFormat('@');
  headerRange.setValues([HEADERS]);
  headerRange
    .setFontFamily('Arial')
    .setFontSize(10)
    .setFontWeight('bold')
    .setFontColor('#000000')
    .setBackground('#F1F5F9')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#CBD5E1', SpreadsheetApp.BorderStyle.SOLID);

  sheet.getRange(1, 1).setHorizontalAlignment('left');
  sheet.getRange(1, 2, 1, 4).setHorizontalAlignment('right');
  sheet.getRange(1, 6).setHorizontalAlignment('center');
  sheet.setRowHeight(1, 32);
  sheet.setFrozenRows(1);

  // Độ rộng 6 cột hiển thị A -> F
  sheet.setColumnWidth(1, 200); // Người gửi
  sheet.setColumnWidth(2, 130); // TWD
  sheet.setColumnWidth(3, 165); // VND
  sheet.setColumnWidth(4, 100); // Phí
  sheet.setColumnWidth(5, 100); // Tỷ giá
  sheet.setColumnWidth(6, 145); // Thời gian
  sheet.setColumnWidth(7, 140); // ID (ẩn)

  // Ẩn cột G
  sheet.hideColumns(7);

  // Áp dụng lại định dạng cho các dòng hiện có (nếu có)
  var lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    var displayValues = sheet.getRange(2, 1, lastRow - 1, 7).getDisplayValues();
    for (var i = 0; i < displayValues.length; i++) {
      var rowNum = i + 2;
      var colA = displayValues[i][0];
      var colG = displayValues[i][6];
      if (isRowEmpty_(displayValues[i])) continue;
      if (isSummaryRow_(colA, colG)) {
        styleSummaryRow_(sheet, rowNum);
      } else {
        styleTransactionRow_(sheet, rowNum);
      }
    }
  }

  SpreadsheetApp.flush();
}

/**
 * Định dạng số theo dấu chấm ngăn cách hàng nghìn (50.000, 38.650.000, -20.000)
 */
function formatDotNumber_(val) {
  if (val === null || val === undefined || val === '') return '0';
  var num = typeof val === 'number' ? val : parseDotNumber_(val);
  if (isNaN(num)) return '0';
  if (num === 0) return '0';

  var isNegative = num < 0;
  var absNum = Math.abs(num);
  var rounded = Math.round(absNum * 10000) / 10000;
  var parts = String(rounded).split('.');
  var intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  var formatted = parts.length > 1 ? intPart + ',' + parts[1] : intPart;

  return (isNegative && formatted !== '0' ? '-' : '') + formatted;
}

/**
 * Chuyển chuỗi số ngăn cách dấu chấm (hoặc số thô) về Number chuẩn JS
 */
function parseDotNumber_(val) {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (val === null || val === undefined) return 0;

  var s = String(val)
    .trim()
    .replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, '-')
    .replace(/\s+/g, '');

  if (s === '' || s === '-') return 0;

  // Nếu có dấu phẩy (thập phân kiểu VN: 1.234,5) -> bỏ toàn bộ dấu chấm, đổi phẩy thành chấm
  if (s.indexOf(',') !== -1) {
    var vnNum = Number(s.replace(/\./g, '').replace(/,/g, '.'));
    return isNaN(vnNum) ? 0 : vnNum;
  }

  // Nếu có dấu chấm:
  var dotParts = s.split('.');
  if (dotParts.length > 2) {
    // Nhiều dấu chấm (vd: 38.650.000) -> dấu ngăn cách hàng nghìn
    var multiDotNum = Number(s.replace(/\./g, ''));
    return isNaN(multiDotNum) ? 0 : multiDotNum;
  }
  if (dotParts.length === 2) {
    // Đúng 3 chữ số sau dấu chấm và phần nguyên khác 0 (vd: 50.000, -20.000) -> dấu ngăn cách hàng nghìn
    if (dotParts[0] !== '0' && dotParts[0] !== '-0' && /^\d{3}$/.test(dotParts[1])) {
      var thousandNum = Number(s.replace(/\./g, ''));
      return isNaN(thousandNum) ? 0 : thousandNum;
    }
    // Ngược lại (vd: 780.5, 0.125) -> dấu thập phân
    var decNum = Number(s);
    return isNaN(decNum) ? 0 : decNum;
  }

  var plainNum = Number(s);
  return isNaN(plainNum) ? 0 : plainNum;
}

/**
 * Định dạng thời gian dd/MM/yy HH:mm theo múi giờ Việt Nam
 */
function formatTimeVN_(dateOrIso) {
  try {
    var d = dateOrIso ? new Date(dateOrIso) : new Date();
    if (isNaN(d.getTime())) d = new Date();
    return Utilities.formatDate(d, TIMEZONE, 'dd/MM/yy HH:mm');
  } catch (err) {
    return Utilities.formatDate(new Date(), TIMEZONE, 'dd/MM/yy HH:mm');
  }
}

/**
 * Chuyển chuỗi dd/MM/yy HH:mm về ISO timestamp (dùng khi đọc dòng nhập tay không có note)
 */
function parseDisplayTimeToIso_(displayStr) {
  if (!displayStr) return new Date().toISOString();
  var match = String(displayStr)
    .trim()
    .match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (match) {
    var day = parseInt(match[1], 10);
    var month = parseInt(match[2], 10) - 1;
    var year = parseInt(match[3], 10);
    if (year < 100) year += 2000;
    var hour = match[4] ? parseInt(match[4], 10) : 0;
    var minute = match[5] ? parseInt(match[5], 10) : 0;
    // Giả định giờ VN (UTC+7)
    var utcMs = Date.UTC(year, month, day, hour - 7, minute, 0);
    return new Date(utcMs).toISOString();
  }
  var parsed = new Date(displayStr);
  return isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function isRowEmpty_(rowArr) {
  for (var i = 0; i < 6; i++) {
    if (String(rowArr[i] || '').trim() !== '') return false;
  }
  return true;
}

function isSummaryRow_(colA, colG) {
  var idStr = String(colG || '').trim();
  if (idStr === SUMMARY_ID) return true;
  var nameStr = String(colA || '').trim().toUpperCase();
  return nameStr.indexOf(SUMMARY_LABEL) === 0;
}

/**
 * Tìm vị trí dòng bắt đầu của phiên hiện tại (ngay sau dòng TỔNG KẾT gần nhất)
 * Trả về số thứ tự dòng trên Sheet (tối thiểu là 2)
 */
function getActiveSessionStartRow_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return 2;

  var colAG = sheet.getRange(2, 1, lastRow - 1, 7).getDisplayValues();
  for (var i = colAG.length - 1; i >= 0; i--) {
    if (isSummaryRow_(colAG[i][0], colAG[i][6])) {
      return i + 3; // dòng ngay sau dòng TỔNG KẾT
    }
  }
  return 2;
}

/**
 * Tìm số dòng (1-indexed) theo ID trong phiên hiện tại
 */
function findRowByIdInActiveSession_(sheet, targetId) {
  if (!targetId) return -1;
  var lastRow = sheet.getLastRow();
  var startRow = getActiveSessionStartRow_(sheet);
  if (lastRow < startRow) return -1;

  var idValues = sheet.getRange(startRow, 7, lastRow - startRow + 1, 1).getDisplayValues();
  for (var i = idValues.length - 1; i >= 0; i--) {
    if (String(idValues[i][0]).trim() === String(targetId).trim()) {
      return startRow + i;
    }
  }
  return -1;
}

/**
 * Định dạng dòng giao dịch: chữ đen (#000000), nền trắng (#FFFFFF), viền nhạt, căn lề chuẩn
 */
function styleTransactionRow_(sheet, rowIndex) {
  var rowRange = sheet.getRange(rowIndex, 1, 1, 6);
  rowRange
    .setFontFamily('Arial')
    .setFontSize(10)
    .setFontColor('#000000')
    .setFontWeight('normal')
    .setBackground('#FFFFFF')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#E2E8F0', SpreadsheetApp.BorderStyle.SOLID);

  sheet.getRange(rowIndex, 1).setHorizontalAlignment('left');       // Người gửi
  sheet.getRange(rowIndex, 2, 1, 4).setHorizontalAlignment('right'); // TWD, VND, Phí, Tỷ giá
  sheet.getRange(rowIndex, 6).setHorizontalAlignment('center');     // Thời gian
}

/**
 * Định dạng dòng TỔNG KẾT chốt phiên: chữ đỏ (#DC2626), in đậm
 */
function styleSummaryRow_(sheet, rowIndex) {
  var rowRange = sheet.getRange(rowIndex, 1, 1, 6);
  rowRange
    .setFontFamily('Arial')
    .setFontSize(10)
    .setFontColor('#DC2626')
    .setFontWeight('bold')
    .setBackground('#FEF2F2')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#FCA5A5', SpreadsheetApp.BorderStyle.SOLID);

  sheet.getRange(rowIndex, 1).setHorizontalAlignment('left');       // TỔNG KẾT
  sheet.getRange(rowIndex, 2, 1, 4).setHorizontalAlignment('right'); // Tổng TWD, Tổng VND, Tổng Phí
  sheet.getRange(rowIndex, 6).setHorizontalAlignment('center');     // Thời gian chốt phiên
}

/**
 * Đảm bảo bảng tính có đủ số dòng trước khi ghi vào rowIndex
 */
function ensureRowExists_(sheet, rowIndex) {
  var maxRows = sheet.getMaxRows();
  if (rowIndex > maxRows) {
    sheet.insertRowsAfter(maxRows, rowIndex - maxRows);
  }
}

/**
 * Ghi 1 dòng giao dịch vào rowIndex (khóa định dạng chuỗi @ TRƯỚC khi setValues)
 */
function writeTransactionRow_(sheet, rowIndex, tx) {
  ensureRowExists_(sheet, rowIndex);
  var formattedTime = tx.formattedTime || formatTimeVN_(tx.timestamp);
  var rowValues = [[
    String(tx.senderName || ''),
    formatDotNumber_(tx.twdAmount),
    formatDotNumber_(tx.vndAmount),
    formatDotNumber_(tx.feeTwd),
    formatDotNumber_(tx.exchangeRate),
    String(formattedTime),
    String(tx.id || '')
  ]];

  var fullRange = sheet.getRange(rowIndex, 1, 1, 7);
  fullRange.setNumberFormat('@'); // BẮT BUỘC khóa định dạng chuỗi trước khi ghi
  fullRange.setValues(rowValues);

  // Lưu metadata (tag chuyển hộ & timestamp ISO) vào Note của cột G ẩn
  var meta = {
    tag: tx.tag === 'other' ? 'other' : 'self',
    timestamp: tx.timestamp || new Date().toISOString()
  };
  sheet.getRange(rowIndex, 7).setNote(JSON.stringify(meta));

  styleTransactionRow_(sheet, rowIndex);
}

/**
 * Ghi 1 dòng TỔNG KẾT chốt phiên vào rowIndex
 */
function writeSummaryRow_(sheet, rowIndex, totalTwd, totalVnd, totalFeeTwd, formattedTime) {
  ensureRowExists_(sheet, rowIndex);
  var rowValues = [[
    SUMMARY_LABEL,
    formatDotNumber_(totalTwd),
    formatDotNumber_(totalVnd),
    formatDotNumber_(totalFeeTwd),
    '',
    String(formattedTime || formatTimeVN_(new Date())),
    SUMMARY_ID
  ]];

  var fullRange = sheet.getRange(rowIndex, 1, 1, 7);
  fullRange.setNumberFormat('@'); // BẮT BUỘC khóa định dạng chuỗi trước khi ghi
  fullRange.setValues(rowValues);
  sheet.getRange(rowIndex, 7).clearNote();

  styleSummaryRow_(sheet, rowIndex);
}

function parseMetaNote_(noteStr) {
  if (!noteStr) return {};
  try {
    var obj = JSON.parse(noteStr);
    return obj && typeof obj === 'object' ? obj : {};
  } catch (err) {
    return {};
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * ============================================================================
 * doGet: Đọc danh sách giao dịch phiên hiện tại (chỉ lấy các dòng SAU dòng TỔNG KẾT gần nhất)
 * ============================================================================
 */
function doGet(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    var sheet = getTargetSheet_();
    ensureSheetInitialized_(sheet);

    var lastRow = sheet.getLastRow();
    if (lastRow < 2) {
      return jsonResponse_({
        ok: true,
        transactions: [],
        syncedAt: new Date().toISOString()
      });
    }

    var startRow = getActiveSessionStartRow_(sheet);
    if (startRow > lastRow) {
      return jsonResponse_({
        ok: true,
        transactions: [],
        syncedAt: new Date().toISOString()
      });
    }

    var numRows = lastRow - startRow + 1;
    var displayValues = sheet.getRange(startRow, 1, numRows, 7).getDisplayValues();
    var idNotes = sheet.getRange(startRow, 7, numRows, 1).getNotes();

    var transactions = [];
    for (var i = 0; i < displayValues.length; i++) {
      var row = displayValues[i];
      if (isRowEmpty_(row)) continue;
      if (isSummaryRow_(row[0], row[6])) continue;

      var sheetRowNumber = startRow + i;
      var meta = parseMetaNote_(idNotes[i][0]);
      var id = String(row[6] || '').trim();
      var timestamp = meta.timestamp || parseDisplayTimeToIso_(row[5]);
      var tag = meta.tag === 'other' ? 'other' : 'self';

      // Nếu người dùng nhập tay trực tiếp trên Sheet chưa có ID ẩn ở cột G -> tự cấp ID ổn định
      if (!id) {
        id = 'tx_sheet_' + new Date().getTime() + '_' + sheetRowNumber;
        var idCell = sheet.getRange(sheetRowNumber, 7);
        idCell.setNumberFormat('@');
        idCell.setValue(id);
        idCell.setNote(JSON.stringify({ tag: tag, timestamp: timestamp }));
      }

      transactions.push({
        id: id,
        senderName: String(row[0] || ''),
        twdAmount: parseDotNumber_(row[1]),
        vndAmount: parseDotNumber_(row[2]),
        feeTwd: parseDotNumber_(row[3]),
        exchangeRate: parseDotNumber_(row[4]),
        timestamp: timestamp,
        tag: tag
      });
    }

    return jsonResponse_({
      ok: true,
      transactions: transactions,
      syncedAt: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: String(err && err.message ? err.message : err)
    });
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}

/**
 * ============================================================================
 * doPost: Ghi đồng bộ từ Webapp sang Google Sheet (có LockService chống xung đột)
 * Hỗ trợ: add, edit, toggleTag, delete, restore, reset
 * ============================================================================
 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);

    var rawBody = e && e.postData && e.postData.contents ? e.postData.contents : '{}';
    var payload = JSON.parse(rawBody);
    var action = payload.action;

    var sheet = getTargetSheet_();
    ensureSheetInitialized_(sheet);

    if (action === 'add') {
      var txAdd = payload.transaction;
      if (!txAdd || !txAdd.id) {
        return jsonResponse_({ ok: false, error: 'Missing transaction data' });
      }
      var existingRow = findRowByIdInActiveSession_(sheet, txAdd.id);
      if (existingRow !== -1) {
        writeTransactionRow_(sheet, existingRow, txAdd);
      } else {
        var nextRow = Math.max(2, sheet.getLastRow() + 1);
        writeTransactionRow_(sheet, nextRow, txAdd);
      }
    } else if (action === 'edit') {
      var txEdit = payload.transaction;
      if (!txEdit || !txEdit.id) {
        return jsonResponse_({ ok: false, error: 'Missing transaction data' });
      }
      var targetEditRow = findRowByIdInActiveSession_(sheet, txEdit.id);
      if (targetEditRow !== -1) {
        writeTransactionRow_(sheet, targetEditRow, txEdit);
      } else {
        var appendRow = Math.max(2, sheet.getLastRow() + 1);
        writeTransactionRow_(sheet, appendRow, txEdit);
      }
    } else if (action === 'toggleTag') {
      var targetId = payload.id || (payload.transaction && payload.transaction.id);
      var newTag = payload.tag === 'other' ? 'other' : 'self';
      var tagRow = findRowByIdInActiveSession_(sheet, targetId);
      if (tagRow !== -1) {
        var idCell = sheet.getRange(tagRow, 7);
        var currentMeta = parseMetaNote_(idCell.getNote());
        currentMeta.tag = newTag;
        if (!currentMeta.timestamp && payload.transaction && payload.transaction.timestamp) {
          currentMeta.timestamp = payload.transaction.timestamp;
        }
        idCell.setNote(JSON.stringify(currentMeta));
        // Giữ nguyên định dạng giao dịch chữ đen nền trắng
        styleTransactionRow_(sheet, tagRow);
      } else if (payload.transaction) {
        var fallbackRow = Math.max(2, sheet.getLastRow() + 1);
        writeTransactionRow_(sheet, fallbackRow, payload.transaction);
      }
    } else if (action === 'delete') {
      var ids = Array.isArray(payload.ids) ? payload.ids : [];
      if (ids.length > 0) {
        var idMap = {};
        for (var d = 0; d < ids.length; d++) {
          idMap[String(ids[d]).trim()] = true;
        }
        var lastRowDel = sheet.getLastRow();
        var startRowDel = getActiveSessionStartRow_(sheet);
        if (lastRowDel >= startRowDel) {
          var colGValues = sheet
            .getRange(startRowDel, 7, lastRowDel - startRowDel + 1, 1)
            .getDisplayValues();
          // Xóa từ dưới lên trên để không bị lệch chỉ số dòng
          for (var r = colGValues.length - 1; r >= 0; r--) {
            var cellId = String(colGValues[r][0]).trim();
            if (idMap[cellId]) {
              sheet.deleteRow(startRowDel + r);
            }
          }
        }
      }
    } else if (action === 'restore') {
      var restoredList = Array.isArray(payload.transactions) ? payload.transactions : [];
      var wasReset = Boolean(payload.wasReset);

      // Nếu vừa bấm "Làm mới toàn bộ" và dòng cuối cùng là TỔNG KẾT -> gỡ dòng TỔNG KẾT để mở lại phiên cũ mà không bị trùng dòng
      if (wasReset) {
        var lastRowCheck = sheet.getLastRow();
        if (lastRowCheck >= 2) {
          var lastRowVals = sheet.getRange(lastRowCheck, 1, 1, 7).getDisplayValues()[0];
          if (isSummaryRow_(lastRowVals[0], lastRowVals[6])) {
            sheet.deleteRow(lastRowCheck);
          }
        }
      }

      // Sắp xếp theo thời gian tăng dần để ghi nối tiếp tự nhiên
      var sortedToRestore = restoredList.slice().sort(function (a, b) {
        var tA = a && a.timestamp ? new Date(a.timestamp).getTime() : 0;
        var tB = b && b.timestamp ? new Date(b.timestamp).getTime() : 0;
        return tA - tB;
      });

      // Ghi bổ sung những giao dịch chưa tồn tại trong phiên hiện tại
      for (var k = 0; k < sortedToRestore.length; k++) {
        var item = sortedToRestore[k];
        if (!item || !item.id) continue;
        if (findRowByIdInActiveSession_(sheet, item.id) === -1) {
          var insertAt = Math.max(2, sheet.getLastRow() + 1);
          writeTransactionRow_(sheet, insertAt, item);
        }
      }
    } else if (action === 'reset') {
      var lastRowReset = sheet.getLastRow();
      var startRowReset = getActiveSessionStartRow_(sheet);

      // Tính tổng trực tiếp từ các dòng phiên hiện tại trên Sheet (tránh lệch giữa nhiều thiết bị)
      var totalTwd = 0;
      var totalVnd = 0;
      var totalFeeTwd = 0;
      var activeCount = 0;

      if (lastRowReset >= startRowReset) {
        var activeRows = sheet
          .getRange(startRowReset, 1, lastRowReset - startRowReset + 1, 7)
          .getDisplayValues();
        for (var s = 0; s < activeRows.length; s++) {
          if (isRowEmpty_(activeRows[s])) continue;
          if (isSummaryRow_(activeRows[s][0], activeRows[s][6])) continue;
          totalTwd += parseDotNumber_(activeRows[s][1]);
          totalVnd += parseDotNumber_(activeRows[s][2]);
          totalFeeTwd += parseDotNumber_(activeRows[s][3]);
          activeCount++;
        }
      }

      // Nếu phiên hiện tại có giao dịch (hoặc client gửi summary và dòng cuối chưa phải TỔNG KẾT)
      var lastRowIsSummary = false;
      if (lastRowReset >= 2) {
        var tail = sheet.getRange(lastRowReset, 1, 1, 7).getDisplayValues()[0];
        lastRowIsSummary = isSummaryRow_(tail[0], tail[6]);
      }

      if (activeCount > 0) {
        var summaryTime =
          payload.summary && payload.summary.formattedTime
            ? payload.summary.formattedTime
            : formatTimeVN_(new Date());
        writeSummaryRow_(sheet, lastRowReset + 1, totalTwd, totalVnd, totalFeeTwd, summaryTime);
      } else if (!lastRowIsSummary && payload.summary && payload.summary.count > 0) {
        writeSummaryRow_(
          sheet,
          Math.max(2, lastRowReset + 1),
          payload.summary.totalTwd || 0,
          payload.summary.totalVnd || 0,
          payload.summary.totalFeeTwd || 0,
          payload.summary.formattedTime || formatTimeVN_(new Date())
        );
      }
    } else {
      return jsonResponse_({ ok: false, error: 'Unknown action: ' + action });
    }

    // Luôn đảm bảo cột G được ẩn
    if (!sheet.isColumnHiddenByUser(7)) {
      sheet.hideColumns(7);
    }

    SpreadsheetApp.flush();
    return jsonResponse_({ ok: true, action: action });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: String(err && err.message ? err.message : err)
    });
  } finally {
    try {
      lock.releaseLock();
    } catch (e) {}
  }
}
