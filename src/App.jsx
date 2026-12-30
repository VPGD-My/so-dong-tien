import React, { useState, useMemo, useEffect, useRef } from "react";
import { createPortal, flushSync } from "react-dom";
import {
  Plus, Wallet, CreditCard, Banknote, TrendingDown, TrendingUp, Trash2,
  ArrowRight, ArrowRightLeft, ArrowDownCircle, Landmark, PiggyBank, Repeat,
  Settings, Users, BarChart3, PieChart as PieChartIcon, X,Pencil,Search,
    Flame, ShieldCheck, Minus, CalendarDays, ChevronLeft, ChevronRight,
  Upload, FileText, Check,
} from "lucide-react";
import { PieChart, Pie, Cell, Tooltip, Legend, ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, LabelList, ReferenceLine } from "recharts";
import { supabase } from "./supabaseClient";
import Login from "./Login";
import { postOf, enrichTxs, getCashFlowDate, statementCutoffOf, refundView, addMonths, monthToDb, monthFromDb } from "./postingDate";
import * as pdfjsLib from "pdfjs-dist";
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.mjs`;

// Polyfill cho Safari iOS < 17.4 (thiếu Promise.withResolvers, pdfjs-dist 5.x cần API này)
if (typeof Promise.withResolvers !== "function") {
  Promise.withResolvers = function () {
    let resolve, reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
}

// Polyfill cho Safari iOS cũ (thiếu for-await trên ReadableStream, dùng trong getTextContent())
if (typeof ReadableStream !== "undefined" && !ReadableStream.prototype[Symbol.asyncIterator]) {
  ReadableStream.prototype[Symbol.asyncIterator] = function () {
    const reader = this.getReader();
    return {
      next() {
        return reader.read().then(({ done, value }) => (done ? { done: true, value: undefined } : { done: false, value }));
      },
      return(value) {
        reader.releaseLock();
        return Promise.resolve({ done: true, value });
      },
      [Symbol.asyncIterator]() { return this; },
    };
  };
}

function accFromDb(row) {
  return {
    id: row.id, name: row.name, type: row.type,
    statementDay: row.statement_day, dueDay: row.due_day,
    dueMonthOffset: row.due_month_offset ?? 1,
    includeNetWorth: row.include_net_worth,
    openingBalance: row.opening_balance || 0,
    creditLimit: row.credit_limit || 0,
  };
}
function accToDb(a) {
  return {
    name: a.name, type: a.type,
    statement_day: a.statementDay || null, due_day: a.dueDay || null,
    due_month_offset: a.dueMonthOffset ?? 1,
    include_net_worth: a.includeNetWorth,
    opening_balance: a.openingBalance || 0,
    credit_limit: a.creditLimit || 0,
  };
}

function txFromDb(row) {
  return {
    id: row.id,
    type: row.type,
    date: row.date,
    amount: row.amount,
    category: row.category,
    member: row.member,
    accountId: row.account_id,
    toAccountId: row.to_account_id,
    vendor: row.vendor,
    note: row.note,
    recurringId: row.recurring_id,       // ← thêm dòng này
    occurrenceIndex: row.occurrence_index ?? null,
    splitGroupId: row.split_group_id,    // ← thêm dòng này
    refundForTxId: row.refund_for_tx_id, // ← thêm dòng này
    postingDate: row.posting_date || null,            // ngày hạch toán riêng; null = theo nhóm / ngày bút toán
    costMonth: monthFromDb(row.cost_month),           // "YYYY-MM"; null = theo mặc định
    splitPostingDate: row.split_posting_date || null, // giá trị chung của cả nhóm gộp
    splitCostMonth: monthFromDb(row.split_cost_month),
  };
}

function txToDb(t) {
  return {
    type: t.type,
    date: t.date,
    amount: t.amount,
    category: t.category || null,
    member: t.member || null,
    account_id: t.accountId || null,
    to_account_id: t.toAccountId || null,
    vendor: t.vendor || null,
    note: t.note || null,
    recurring_id: t.recurringId || null,  // ← thêm dòng này
    split_group_id: t.splitGroupId || null, // ← thêm dòng này
    refund_for_tx_id: t.refundForTxId || null, // ← thêm dòng này
    posting_date: t.postingDate || null,
    cost_month: monthToDb(t.costMonth),
    split_posting_date: t.splitPostingDate || null,
    split_cost_month: monthToDb(t.splitCostMonth),
  };
}

function recFromDb(row) {
  return {
    id: row.id,
    name: row.name,
    amount: row.amount,
    category: row.category,
    member: row.member,
    accountId: row.account_id,
    startDate: row.start_date,
    repeatValue: row.interval_value,
    repeatUnit: UNIT_APP_MAP[row.interval_unit] || "month",
    cycleCount: row.cycle_count || 0,
    anchorDay: row.anchor_day ?? null,
    doneCount: row.done_count || 0,
    principal: row.principal || 0,
    isInstallment: row.is_installment || false,
    isActive: row.is_active ?? true,        // ← thêm dòng này
    splitLines: Array.isArray(row.split_lines) && row.split_lines.length >= 2 ? row.split_lines : null,
  };
}
function recToDb(r) {
  return {
    name: r.name,
    amount: r.amount,
    category: r.category,
    member: r.member || null,
    account_id: r.accountId,
    start_date: r.startDate,
    interval_value: r.repeatValue,
    interval_unit: UNIT_DB_MAP[r.repeatUnit] || "thang",
    cycle_count: r.cycleCount ? Number(r.cycleCount) : 0,
    anchor_day: r.anchorDay ?? null,
    principal: r.principal ? Number(r.principal) : null,
    is_installment: r.isInstallment || false,
    is_active: r.isActive ?? true,           // ← thêm dòng này
    split_lines: r.splitLines && r.splitLines.length >= 2
      ? r.splitLines.map((l) => ({ category: l.category, member: l.member || null, amount: Number(l.amount) }))
      : null,
  };
}

const COLORS = {
  bg: "#1B211A",
  surface: "#222A1E",
  surface2: "#2B3524",
  border: "#3A4632",
  accent: "#8BAE66",
  accentDark: "#628141",
  cream: "#EBD5AB",
  textPrimary: "#EDEAD9",
  textSecondary: "#9AAB89",
  textMuted: "#657059",
  expense: "#C1544A",
  transfer: "#7FA6C9",
  warn: "#D9A24B",
  over: "#C97B5C",
};
const PIE_COLORS = ["#8BAE66", "#EBD5AB", "#628141", "#C1544A", "#7FA6C9", "#B7C99A", "#9C7A3F", "#4F6A3B"];

const ACCOUNT_TYPES = [
  { value: "cash", label: "Tiền mặt", icon: Banknote },
  { value: "debit", label: "Thẻ ghi nợ / TK thanh toán", icon: Landmark },
  { value: "credit", label: "Thẻ tín dụng", icon: CreditCard },
  { value: "savings", label: "TK tích lũy", icon: PiggyBank },
  { value: "investment", label: "Đầu tư", icon: TrendingUp },
  { value: "loan", label: "Cho vay", icon: Users },
  { value: "payable", label: "Khoản phải trả", icon: ArrowDownCircle },
];

const REPEAT_UNITS = [{ v: "day", l: "ngày" }, { v: "week", l: "tuần" }, { v: "month", l: "tháng" }, { v: "year", l: "năm" }];
const UNIT_DB_MAP = { day: "ngay", week: "tuan", month: "thang", year: "nam" };
const UNIT_APP_MAP = { ngay: "day", tuan: "week", thang: "month", nam: "year" };

function pad(n) { return String(n).padStart(2, "0"); }
function fmtDate(iso) {
  const d = new Date(iso + "T00:00:00");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

const WEEKDAYS = ["Chủ Nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"];
function fmtDateWithWeekday(iso) {
  const d = new Date(iso + "T00:00:00");
  return `${WEEKDAYS[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function monthKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; }
function monthLabel(key) {
  const [y, m] = key.split("-");
  return `Tháng ${parseInt(m)}/${y}`;
}
function fmtVND(n) { return Math.round(n || 0).toLocaleString("vi-VN") + " đ"; }
function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function creditInstallmentDefaultDate(account) {
  const now = new Date();
  const day = Math.max(1, (account?.statementDay || 1) - 1);
  const d = new Date(now.getFullYear(), now.getMonth(), day);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function firstDayThisMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
}
function lastDayNextMonth() {
  const d = new Date();
  const end = new Date(d.getFullYear(), d.getMonth() + 2, 0); // ngày 0 của tháng+2 = ngày cuối của tháng+1
  return `${end.getFullYear()}-${pad(end.getMonth() + 1)}-${pad(end.getDate())}`;
}

function monthRangeFromDate(d) {
  const first = new Date(d.getFullYear(), d.getMonth(), 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  return {
    from: `${first.getFullYear()}-${pad(first.getMonth() + 1)}-01`,
    to: `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}`,
  };
}

function polarPt(cx, cy, r, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}
function arcPathStr(cx, cy, r, startAngle, endAngle) {
  const start = polarPt(cx, cy, r, startAngle);
  const end = polarPt(cx, cy, r, endAngle);
  const large = endAngle - startAngle <= 180 ? 0 : 1;
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${large} 1 ${end.x} ${end.y}`;
}

function occurrenceDate(r, account, n) {
  if (account && account.type === "credit" && r.repeatUnit === "month") {
    const start = new Date(r.startDate + "T00:00:00");
    const day = r.anchorDay ?? Math.max(1, (account.statementDay || 1) - 1);
    const anchorMonthOffset = start.getDate() > day ? 1 : 0;
    return new Date(start.getFullYear(), start.getMonth() + anchorMonthOffset + n * r.repeatValue, day);
  }
  const d = new Date(r.startDate + "T00:00:00");
  if (r.repeatUnit === "year") d.setFullYear(d.getFullYear() + n * r.repeatValue);
  else if (r.repeatUnit === "week") d.setDate(d.getDate() + n * r.repeatValue * 7);
  else if (r.repeatUnit === "day") d.setDate(d.getDate() + n * r.repeatValue);
  else d.setMonth(d.getMonth() + n * r.repeatValue);
  return d;
}

function nextDueDate(r, account) {
  return occurrenceDate(r, account, r.doneCount);
}

function toISODate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function addDaysStr(dateStr, days) {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

// ===== Đối chiếu sao kê PDF (Sacombank / HSBC) =====
async function extractPdfLines(file, password) {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument(password ? { data: buf, password } : { data: buf }).promise;const lines = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    const rows = {};
    content.items.forEach((item) => {
      const y = Math.round(item.transform[5]);
      if (!rows[y]) rows[y] = [];
      rows[y].push({ x: item.transform[4], text: item.str });
    });
    Object.keys(rows).map(Number).sort((a, b) => b - a).forEach((y) => {
      const line = rows[y].sort((a, b) => a.x - b.x).map((i) => i.text).join(" ").replace(/\s+/g, " ").trim();
      if (line) lines.push(line);
    });
  }
  return lines;
}

function detectStatementBank(fullText) {
  if (/sacombank/i.test(fullText)) return "sacombank";
  if (/hsbc/i.test(fullText)) return "hsbc";
  return null;
}

// Sacombank: "05-08-2026 07-08-2026 4449 Foody Ho Chi Minh VN 59.000[ CR]"
function parseSacombankStatement(lines) {
  const re = /^(\d{2})-(\d{2})-(\d{4})\s+\d{2}-\d{2}-\d{4}\s+\d{3,4}\s+(.+?)\s+([\d.]+)\s*(CR)?$/;
  const rows = [];
  lines.forEach((raw) => {
    const m = raw.match(re);
    if (!m) return;
    const [, dd, mm, yyyy, descRaw, amtRaw, cr] = m;
    const amount = Number(amtRaw.replace(/\./g, ""));
    if (!amount) return;
    rows.push({ date: `${yyyy}-${mm}-${dd}`, desc: descRaw.trim(), amount, isCredit: !!cr });
  });
  return rows;
}

// HSBC: "11/08 11/08 OTHER BANK CARDHOLDER PAYMENT 7,885,000.00 CR" (chỉ có ngày/tháng, lấy năm từ ngày lập bảng)
function parseHsbcStatement(lines, fullText) {
  const yearMatch = fullText.match(/(\d{2})\/(\d{2})\/(\d{4})/);
  const baseYear = yearMatch ? Number(yearMatch[3]) : new Date().getFullYear();
  const baseMonth = yearMatch ? Number(yearMatch[2]) : new Date().getMonth() + 1;
  const re = /^(\d{2})\/(\d{2})\s+\d{2}\/\d{2}\s+(.+?)\s+([\d,]+)\.\d{2}\s*(CR)?$/;
  const rows = [];
  lines.forEach((raw) => {
    const m = raw.match(re);
    if (!m) return;
    const [, dd, mm, descRaw, amtRaw, cr] = m;
    const amount = Math.round(Number(amtRaw.replace(/,/g, "")));
    if (!amount) return;
    let year = baseYear;
    if (Number(mm) - baseMonth > 6) year -= 1; // sao kê vắt năm (VD: GD tháng 12 trong sao kê tháng 1)
    rows.push({ date: `${year}-${mm}-${dd}`, desc: descRaw.trim(), amount, isCredit: !!cr });
  });
  return rows;
}

function parseStatementFile(bank, lines, fullText) {
  if (bank === "sacombank") return parseSacombankStatement(lines);
  if (bank === "hsbc") return parseHsbcStatement(lines, fullText);
  return [];
}

// So khớp danh sách giao dịch đọc từ sao kê với các khoản trong kỳ của app (đã gộp hóa đơn gộp)
function amountsMatch(a, b, tolerance = 2) {
  return Math.abs(a - b) <= tolerance;
}

function isAppItemMatch(u, srow) {
  if (!amountsMatch(u.amount, srow.amount)) return false;
  const isPayment = u.sign === "-"; // "-" = khoản trả bớt nợ / CR trên sao kê
  if (srow.isCredit !== isPayment) return false;
  const t = u.tx || u.children?.[0]?.tx;
  if (!t) return false;
  return [t.date, postOf(t)].some((d) => Math.abs(new Date(d) - new Date(srow.date)) <= 2 * 86400000);
}

function matchStatementToApp(statementRows, appItems) {
  // Trải phẳng: giao dịch thường + từng giao dịch con của nhóm gộp
  const singles = [];
  const singleIdxOf = appItems.map((it, gi) => {
    if (it.isGroup) { it.children.forEach((c) => singles.push({ item: c, groupIdx: gi })); return null; }
    singles.push({ item: it, groupIdx: null });
    return singles.length - 1;
  });

  // Vòng 1: ưu tiên khớp giao dịch con / giao dịch đơn
  const usedSingle = new Set();
  const matched = [];
  const leftRows = [];
  statementRows.forEach((srow) => {
    const idx = singles.findIndex((s, i) => !usedSingle.has(i) && isAppItemMatch(s.item, srow));
    if (idx >= 0) {
      usedSingle.add(idx);
      const u = singles[idx].item;
      matched.push({ statement: srow, app: u, amountDiff: u.amount - srow.amount });
    } else leftRows.push(srow);
  });

  // Vòng 2: nhóm gộp, chỉ tính tổng các con CHƯA khớp ở vòng 1
  const restOf = (gi) => singles.filter((s, i) => s.groupIdx === gi && !usedSingle.has(i)).map((s) => s.item);
  const remainingGroups = new Map();
  appItems.forEach((it, gi) => {
    if (!it.isGroup) return;
    const rest = restOf(gi);
    if (rest.length < 2) return; // 0 con: đã khớp hết; 1 con: đã thử ở vòng 1
    remainingGroups.set(gi, { ...it, amount: rest.reduce((s, c) => s + c.amount, 0), children: rest });
  });

  const usedGroup = new Set();
  const missingInApp = [];
  leftRows.forEach((srow) => {
    const hit = [...remainingGroups].find(([gi, g]) => !usedGroup.has(gi) && isAppItemMatch(g, srow));
    if (hit) {
      usedGroup.add(hit[0]);
      matched.push({ statement: srow, app: hit[1], amountDiff: hit[1].amount - srow.amount });
    } else missingInApp.push(srow);
  });

  // Giữ thứ tự "Đã khớp" theo thứ tự dòng sao kê
  matched.sort((a, b) => statementRows.indexOf(a.statement) - statementRows.indexOf(b.statement));

  // Thiếu trong sao kê: giữ thứ tự gốc của app
  const missingInStatement = [];
  appItems.forEach((it, gi) => {
    if (!it.isGroup) { if (!usedSingle.has(singleIdxOf[gi])) missingInStatement.push(it); return; }
    if (remainingGroups.has(gi)) { if (!usedGroup.has(gi)) missingInStatement.push(remainingGroups.get(gi)); return; }
    missingInStatement.push(...restOf(gi)); // nhóm chỉ còn 1 con chưa khớp → hiện con đó
  });

  return { matched, missingInApp, missingInStatement };
}

function lastStatementCutoff(account, refDate) {
  const ref = refDate || new Date();
  const day = ref.getDate();
  if (day >= account.statementDay) return new Date(ref.getFullYear(), ref.getMonth(), account.statementDay);
  return new Date(ref.getFullYear(), ref.getMonth() - 1, account.statementDay);
}
function cutoffForSelectedMonth(account, monthAnchorStr) {
  const d = new Date(monthAnchorStr + "T00:00:00");
  return new Date(d.getFullYear(), d.getMonth(), account.statementDay);
}

function dueDateForCutoff(cutoff, account) {
  const offset = account.dueMonthOffset ?? 1;
  return new Date(cutoff.getFullYear(), cutoff.getMonth() + offset, account.dueDay);
}

function dueCountUpTo(r, account, today) {
  let n = r.doneCount;
  while (
    (r.cycleCount === 0 || n < r.cycleCount) &&
    occurrenceDate(r, account, n) <= today
  ) {
    n++;
  }
  return n; // số lần "đáng lẽ đã ghi nhận" tính đến hôm nay
}

function inPeriod(dateStr, period) {
  if (period === "all") return true;
  const d = new Date(dateStr + "T00:00:00");
  const today = new Date(todayISO() + "T00:00:00");
  if (period === "today") return dateStr === todayISO();
  if (period === "week") { const diff = (today - d) / 86400000; return diff >= 0 && diff < 7; }
  if (period === "month") return d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth();
  return true;
}

function AccIcon({ type, size = 16, color }) {
  const found = ACCOUNT_TYPES.find((a) => a.value === type);
  const Icon = found ? found.icon : Wallet;
  return <Icon size={size} color={color} />;
}

function applyPercent(expr) {
  // A+B%, A-B% -> B% tính theo A (vd 800000-80% = 800000 - 800000*80/100)
  let out = expr.replace(/(-?\d+\.?\d*)([+\-])(\d+\.?\d*)%/g, (_, a, op, b) => `${a}${op}(${a}*${b}/100)`);
  // A*B%, A/B% -> B% quy về phân số (vd 800000*80% = 800000*0.8)
  out = out.replace(/(-?\d+\.?\d*)([*/])(\d+\.?\d*)%/g, (_, a, op, b) => `${a}${op}(${b}/100)`);
  // % còn lại đứng một mình (vd chỉ gõ "80%") -> quy về phân số
  out = out.replace(/(\d+\.?\d*)%/g, (_, b) => `(${b}/100)`);
  return out;
}

function evalExpr(expr) {
  if (!expr) return null;
  if (!/^[0-9+\-*/().%]*$/.test(expr)) return null;
  try {
    // eslint-disable-next-line no-new-func
    const result = Function('"use strict"; return (' + applyPercent(expr) + ')')();
    return typeof result === "number" && isFinite(result) ? result : null;
  } catch {
    return null;
  }
}

function formatExprDisplay(expr) {
  return expr
    .replace(/\*/g, "×")
    .replace(/\//g, "÷")
    .replace(/-/g, "−")
    .replace(/\d+\.?\d*/g, (token) => {
      if (token.endsWith(".")) {
        const intPart = token.slice(0, -1);
        return (intPart ? Number(intPart).toLocaleString("vi-VN") : "0") + ",";
      }
      const [intPart, decPart] = token.split(".");
      const intFormatted = intPart ? Number(intPart).toLocaleString("vi-VN") : "0";
      return decPart !== undefined ? `${intFormatted},${decPart}` : intFormatted;
    });
}

function CalcKeypad({ onKey, onClear, onBackspace, onEqual, onDone, onNext }) {
  const keys = [
    ["7", "8", "9", "÷"],
    ["4", "5", "6", "×"],
    ["1", "2", "3", "−"],
  ];
  return (
    <div className="rounded-lg p-3" style={{ background: COLORS.surface2, border: "1px solid " + COLORS.border }}>
      <div className="grid grid-cols-4 gap-2">
        {keys.flat().map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => onKey(k === "×" ? "*" : k === "÷" ? "/" : k === "−" ? "-" : k)}
            className="mono rounded-lg"
            style={{
              background: ["÷", "×", "−"].includes(k) ? COLORS.accentDark : COLORS.surface,
              color: COLORS.textPrimary,
              border: "1px solid " + COLORS.border,
              fontSize: 20,
              padding: "16px 0",
            }}
          >
            {k}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-4 gap-2 mt-2">
        <button type="button" onClick={() => onKey(".")} className="mono rounded-lg" style={{ background: COLORS.surface, color: COLORS.textPrimary, border: "1px solid " + COLORS.border, fontSize: 20, padding: "16px 0" }}>,</button>
        <button type="button" onClick={() => onKey("0")} className="mono rounded-lg" style={{ background: COLORS.surface, color: COLORS.textPrimary, border: "1px solid " + COLORS.border, fontSize: 20, padding: "16px 0" }}>0</button>
        <button type="button" onClick={onBackspace} className="mono rounded-lg" style={{ background: COLORS.surface, color: COLORS.textPrimary, border: "1px solid " + COLORS.border, fontSize: 26, padding: "10px 0" }}>⌫</button>
        <button type="button" onClick={() => onKey("+")} className="mono rounded-lg" style={{ background: COLORS.accentDark, color: COLORS.textPrimary, border: "1px solid " + COLORS.border, fontSize: 20, padding: "16px 0" }}>+</button>
      </div>

      <div className="flex gap-2 mt-2">
        <button type="button" onClick={onClear} className="mono rounded-lg" style={{ background: COLORS.surface, color: COLORS.expense, border: "1px solid " + COLORS.border, fontSize: 20, padding: "14px 0", flex: 1 }}>C</button>
        <button type="button" onClick={() => onKey("%")} className="mono rounded-lg" style={{ background: COLORS.accentDark, color: COLORS.textPrimary, border: "1px solid " + COLORS.border, fontSize: 20, padding: "14px 0", flex: 1 }}>%</button>
        <button type="button" onClick={onEqual} className="mono rounded-lg" style={{ background: COLORS.accent, color: COLORS.bg, fontWeight: 700, fontSize: 18, padding: "14px 0", flex: 1 }}>=</button>
        <button type="button" onClick={onDone} className="sans rounded-lg" style={{ border: "1px solid " + COLORS.cream, color: COLORS.cream, fontSize: 15, padding: "14px 0", flex: 1 }}>Xong</button>
        {onNext && <button type="button" onClick={onNext} className="sans rounded-lg" style={{ background: COLORS.cream, color: COLORS.bg, fontWeight: 700, fontSize: 15, padding: "14px 0", flex: 1 }}>Tiếp ›</button>}
      </div>
    </div>
  );
}

// Tìm khung cuộn gần nhất (modal nhập giao dịch có overflowY: auto riêng)
function getScrollParent(el) {
  let p = el?.parentElement;
  while (p && p !== document.body) {
    const oy = getComputedStyle(p).overflowY;
    if (oy === "auto" || oy === "scroll") return p;
    p = p.parentElement;
  }
  return null;
}

function AmountInput({ value, onChange, placeholder = "0", align = "left" }) {
  const [open, setOpen] = useState(false);
  const [expr, setExpr] = useState("");
  const [justEvaluated, setJustEvaluated] = useState(false);
  const [hasNext, setHasNext] = useState(false);
  const wrapRef = useRef(null);
  const inputRef = useRef(null);
  const padRef = useRef(null);
  const exprRef = useRef("");
  const openedAtRef = useRef(0);
  exprRef.current = expr;

  function openPad() {
    if (open) return;
    openedAtRef.current = Date.now();
    setOpen(true);
    setExpr(value ? String(value) : "");
    setJustEvaluated(false);
    const all = Array.from(document.querySelectorAll("[data-amount-input]")).filter((el) => el.offsetParent !== null);
    setHasNext(all.indexOf(inputRef.current) > -1 && all.indexOf(inputRef.current) < all.length - 1);
  }

  function commitAndClose() {
    const result = evalExpr(exprRef.current);
    if (result !== null) onChange(String(Math.round(result * 100) / 100));
    setOpen(false);
    setExpr("");
    setJustEvaluated(false);
    inputRef.current?.blur();
  }

  function goNext() {
    const all = Array.from(document.querySelectorAll("[data-amount-input]")).filter((el) => el.offsetParent !== null);
    const next = all[all.indexOf(inputRef.current) + 1];
    commitAndClose();
    if (next) setTimeout(() => next.click(), 0);
  }

  // Đóng khi CHẠM (click) ra ngoài — không dùng touchstart nữa, nên vuốt/cuộn trang
  // hoặc cuộn ngang dãy danh mục sẽ không làm tắt bàn phím.
  useEffect(() => {
    if (!open) return;
    function handleClickOutside(e) {
      if (!document.body.contains(e.target)) return; // nút vừa bị gỡ khỏi DOM
      if (wrapRef.current?.contains(e.target)) return;
      if (padRef.current?.contains(e.target)) return;
      // iOS đôi khi lệch vùng chạm so với vị trí bàn phím đang hiện: chạm trong khung bàn phím thì không đóng
      const padBox = padRef.current?.firstElementChild?.getBoundingClientRect();
      if (padBox && e.clientY >= padBox.top - 8) return;
      // Ghi số tiền NGAY (đồng bộ) trước khi nút được bấm xử lý click.
      // Không có flushSync: bấm "Lưu" khi bàn phím còn mở sẽ lưu với số tiền cũ (hoặc rỗng → không lưu gì).
      flushSync(() => commitAndClose());
    }
    // capture = true: modal nhập giao dịch có stopPropagation, nghe ở pha capture mới bắt được
    document.addEventListener("click", handleClickOutside, true);
    return () => document.removeEventListener("click", handleClickOutside, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Khi mở: đo chiều cao bàn phím, rồi cuộn để ô nhập nằm ngay trên bàn phím
  useEffect(() => {
    if (!open) return;
    // Thêm khoảng trống dưới khung cuộn để nội dung cuối trang vẫn cuộn lên được, không bị bàn phím che
    const scroller = getScrollParent(wrapRef.current) || document.body;
    const prevPadding = scroller.style.paddingBottom;
    const id = requestAnimationFrame(() => {
      const h = padRef.current?.offsetHeight || 340;
      scroller.style.paddingBottom = h + 16 + "px";
      requestAnimationFrame(() => {
        const rect = inputRef.current?.getBoundingClientRect();
        if (!rect) return;
        const visibleBottom = window.innerHeight - h - 16;
        const delta = rect.bottom - visibleBottom;
        if (delta > 0 || rect.top < 0) {
          const dy = delta > 0 ? delta : rect.top - 16;
          if (scroller !== document.body) scroller.scrollBy({ top: dy, behavior: "auto" });
          else window.scrollBy({ top: dy, behavior: "auto" });
        }
      });
    });
    return () => { cancelAnimationFrame(id); scroller.style.paddingBottom = prevPadding; };
  }, [open]);

  const display = open ? formatExprDisplay(expr) : (value ? Number(value).toLocaleString("vi-VN") : "");

  function handleKey(k) {
    if (/^\d$/.test(k) && justEvaluated) {
      // vừa bấm "=" xong, gõ số tiếp theo -> gộp thẳng vào số nguyên, bỏ dấu thập phân
      const lastSegment = expr.split(/[+\-*/]/).pop();
      const head = expr.slice(0, expr.length - lastSegment.length);
      const merged = lastSegment.includes(".") ? lastSegment.replace(".", "") : lastSegment;
      setExpr(head + merged + k);
      setJustEvaluated(false);
      return;
    }
    setJustEvaluated(false);
    if (k === ".") {
      const lastSegment = expr.split(/[+\-*/]/).pop();
      if (lastSegment.includes(".")) return; // đã có dấu . rồi, bỏ qua
    }
    setExpr(expr + k);
  }

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      {/* Nút thay cho <input readOnly>: iOS không tự cuộn trang khi chạm vào nút, nên bàn phím số không bị lệch vùng chạm */}
      <button
        type="button"
        ref={inputRef}
        data-amount-input=""
        className="amount-field mono"
        aria-label={placeholder !== "0" ? placeholder : "Số tiền"}
        aria-expanded={open}
        style={{ textAlign: align, ...(open ? { borderColor: COLORS.cream } : {}) }}
        onClick={openPad}
      >
        {display ? display : <span style={{ color: COLORS.textMuted }}>{placeholder}</span>}
      </button>
      {open && createPortal(
        <div
          ref={padRef}
          onClick={(e) => e.stopPropagation()}
          onClickCapture={(e) => {
            // Chặn "click ma": cú chạm mở bàn phím có thể rơi trúng nút trên bàn phím vừa hiện ra
            if (Date.now() - openedAtRef.current < 400) { e.stopPropagation(); e.preventDefault(); }
          }}
          style={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 60, display: "flex", justifyContent: "center", pointerEvents: "none" }}
        >
          <div style={{ width: "100%", maxWidth: 480, pointerEvents: "auto", background: COLORS.surface, borderTop: "1px solid " + COLORS.border, boxShadow: "0 -6px 20px rgba(0,0,0,0.45)", padding: "8px 8px calc(8px + env(safe-area-inset-bottom, 0px))", borderRadius: "14px 14px 0 0" }}>
            <div className="flex justify-between items-baseline px-2 pb-2">
              <span className="sans text-xs" style={{ color: COLORS.textMuted }}>{placeholder !== "0" ? placeholder : "Số tiền"}</span>
              <span className="mono" style={{ color: COLORS.cream, fontSize: 20, fontWeight: 700, wordBreak: "break-all", textAlign: "right" }}>{display || "0"}</span>
            </div>
            <CalcKeypad
              onKey={handleKey}
              onClear={() => { setJustEvaluated(false); setExpr(""); }}
              onBackspace={() => { setJustEvaluated(false); setExpr((e) => e.slice(0, -1)); }}
              onEqual={() => {
                const result = evalExpr(expr);
                if (result !== null) {
                  setExpr(String(Math.round(result * 100) / 100));
                  setJustEvaluated(true);
                }
              }}
              onDone={commitAndClose}
              onNext={hasNext ? goNext : undefined}
            />
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

function Chip({ label, active, onClick, onRemove }) {
  return (
    <button onClick={onClick} className="sans" style={{
      fontSize: 11.5, padding: "5px 10px", borderRadius: 999, display: "inline-flex", alignItems: "center", gap: 5,
      border: "1px solid " + (active ? COLORS.cream : COLORS.border),
      background: active ? "#3A3624" : "transparent",
      color: active ? COLORS.cream : COLORS.textSecondary,
      flexShrink: 0, whiteSpace: "nowrap",
    }}>
      {label}
      {onRemove && <X size={11} onClick={(e) => { e.stopPropagation(); onRemove(); }} />}
    </button>
  );
}

function HScrollChipRow({ children }) {
  const scrollRef = useRef(null);
  function scrollByAmount(delta) {
    scrollRef.current?.scrollBy({ left: delta, behavior: "smooth" });
  }
  return (
    <div className="flex items-center gap-1">
      <button onClick={() => scrollByAmount(-120)} style={{ flexShrink: 0, width: 22, height: 22, display: "flex", alignItems: "center", justifyContent: "center", color: COLORS.textMuted }}>
        <ChevronLeft size={14} />
      </button>
      <div ref={scrollRef} className="flex gap-2 hide-scrollbar" style={{ overflowX: "auto", flexWrap: "nowrap" }}>
        {children}
      </div>
      <button onClick={() => scrollByAmount(120)} style={{ flexShrink: 0, width: 22, height: 22, display: "flex", alignItems: "center", justifyContent: "center", color: COLORS.textMuted }}>
        <ChevronRight size={14} />
      </button>
    </div>
  );
}

function Section({ title, children, right, id, accent }) {
  return (
    <div className="pt-2" id={id}>
      <div
        className="flex items-center justify-between mb-3"
        style={accent ? { borderBottom: "1px solid " + COLORS.border, paddingBottom: 8 } : undefined}
      >
        <p
          className={accent ? "sans text-sm" : "sans text-xs"}
          style={{ color: accent ? COLORS.cream : COLORS.textSecondary, letterSpacing: 0.4, fontWeight: accent ? 600 : 400 }}
        >
          {title}
        </p>
        {right}
      </div>
      {children}
    </div>
  );
}

function MetricCard({ label, value, color }) {
  return (
    <div className="rounded-lg p-3 flex-1" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border }}>
      <p className="sans text-xs" style={{ color: COLORS.textSecondary }}>{label}</p>
      <p className="mono text-lg" style={{ color, fontWeight: 700 }}>{fmtVND(value)}</p>
    </div>
  );
}

  function RefundBadge({ info, onEditTx }) {
  if (!info) return null;
  const clickable = info.list && info.list.length === 1 && onEditTx;
  return (
    <span
      onClick={clickable ? (e) => { e.stopPropagation(); onEditTx(info.list[0]); } : undefined}
      style={{ background: "rgba(123,174,111,0.15)", color: COLORS.accent, fontSize: 10, padding: "1px 6px", borderRadius: 20, flexShrink: 0, cursor: clickable ? "pointer" : "default" }}
    >
      {info.isFull ? "Đã hoàn" : "Hoàn 1 phần"}
    </span>
  );
}

function RefundInline({ info, onEditTx }) {
  if (!info || !info.showDetail) return null;
  return info.list.map((r) => (
    <div key={r.id} className="flex justify-end sans" style={{ color: COLORS.accent, fontSize: 11, cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); onEditTx && onEditTx(r); }}>
      <span>{fmtVND(r.amount)} đã hoàn{r.diffAccountName ? ` vào ${r.diffAccountName}` : ""} · {fmtDate(r.date)}</span>
    </div>
  ));
}

 function CategoryRow({ label, amount, max, color, txList, onEditTx, refundMap }) {
  const [open, setOpen] = useState(false);
    return (
      <div className="mb-2">
        <div className="flex items-center gap-3" style={{ cursor: "pointer" }} onClick={() => setOpen(!open)}>
          <span className="sans text-xs w-20" style={{ color: COLORS.textSecondary }}>{label}</span>
          <div className="flex-1 h-2 rounded-full" style={{ background: COLORS.surface2 }}>
            <div className="h-2 rounded-full" style={{ width: `${Math.max(0, (amount / max) * 100)}%`, background: color }} />
          </div>
          <span className="mono text-xs w-24 text-right">{fmtVND(amount)}</span>
        </div>
        {open && (
          <div className="pl-2 mt-1.5 space-y-1">
            {txList.map((t) => {
              const info = refundMap && refundMap[t.id];
              return (
                <div key={t.id}>
                  <div className="flex justify-between sans text-xs" style={{ color: COLORS.textMuted, cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); onEditTx && onEditTx(t); }}>
                    <span style={{ display: "flex", alignItems: "center", gap: 6 }}>{fmtDate(t.date)} · {t.note || t.vendor || "—"} <DateTags t={t} /> <RefundBadge info={info} onEditTx={onEditTx} /> </span>
                    <span className="mono" style={{ color: t.refundForTxId ? COLORS.accent : undefined, textDecoration: info?.isFull ? "line-through" : "none" }}>{t.refundForTxId ? "−" : ""}{fmtVND(t.amount)}</span>
                  </div>
                  <RefundInline info={info} onEditTx={onEditTx} />
                </div>
              );
            })}
            {txList.length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có giao dịch.</p>}
          </div>
        )}
      </div>
    );
  }

function ReconcileItemRow({ it, onSelectTx }) {
  const [open, setOpen] = useState(false);
  if (!it.isGroup) {
    return (
      <div>
        <div
          className="flex justify-between sans text-xs"
          style={{ color: COLORS.textMuted, cursor: it.tx ? "pointer" : "default" }}
          onClick={(e) => { e.stopPropagation(); it.tx && onSelectTx && onSelectTx(it.tx); }}
        >
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>{it.label} <RefundBadge info={it.refundInfo} onEditTx={onSelectTx} /></span>
          <span className="mono" style={{ color: it.sign === "-" ? COLORS.accent : COLORS.textMuted, textDecoration: it.refundInfo?.isFull ? "line-through" : "none" }}>{it.sign === "-" ? "− " : "+ "}{fmtVND(it.amount)}</span>
        </div>
        <RefundInline info={it.refundInfo} onEditTx={onSelectTx} />
      </div>
    );
  }
  return (
    <div>
      <div className="flex justify-between sans text-xs" style={{ color: COLORS.textMuted, cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
        <span>{it.label} <span style={{ fontSize: 10 }}>· {it.children.length} khoản</span></span>
        <span className="mono" style={{ color: it.sign === "-" ? COLORS.accent : COLORS.textMuted }}>{it.sign === "-" ? "− " : "+ "}{fmtVND(it.amount)}</span>
      </div>
      {open && (
        <div className="mt-1 space-y-1" style={{ paddingLeft: 10, borderLeft: "2px solid " + COLORS.border }}>
          {it.children.map((c, i) => (
            <div key={i}>
              <div
                className="flex justify-between sans text-xs"
                style={{ color: COLORS.textSecondary, cursor: c.tx ? "pointer" : "default" }}
                onClick={(e) => { e.stopPropagation(); c.tx && onSelectTx && onSelectTx(c.tx); }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>{c.label} <RefundBadge info={c.refundInfo} onEditTx={onSelectTx} /></span>
                <span className="mono" style={{ color: COLORS.cream, textDecoration: c.refundInfo?.isFull ? "line-through" : "none" }}>{fmtVND(c.amount)}</span>
              </div>
              <RefundInline info={c.refundInfo} onEditTx={onSelectTx} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ReconcileRow({ label, value, items, onSelectTx }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg p-3" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border, cursor: items ? "pointer" : "default" }} onClick={() => items && setOpen(!open)}>
      <div className="flex items-center justify-between">
        <span className="sans text-xs" style={{ color: COLORS.textSecondary }}>{label}</span>
        <span className="mono text-sm" style={{ color: COLORS.cream }}>{fmtVND(value)}</span>
      </div>
      {open && items && (
        <div className="mt-2 space-y-1" style={{ borderTop: "1px solid " + COLORS.border, paddingTop: 8 }}>
          {items.map((it, i) => (
            <ReconcileItemRow key={i} it={it} onSelectTx={onSelectTx} />
          ))}
          {items.length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có giao dịch.</p>}
        </div>
      )}
    </div>
  );
}

function StatementMatchedRow({ pair }) {
  const label = pair.app.tx
    ? (pair.app.tx.vendor || pair.app.tx.note || pair.app.tx.category || "—")
    : (pair.app.label.split(" · ")[1] || "Hóa đơn gộp");
  return (
    <div className="flex items-center justify-between py-2" style={{ borderBottom: "1px solid " + COLORS.border, gap: 10 }}>
      <div style={{ minWidth: 0 }}>
        <div className="sans text-xs" style={{ color: COLORS.textPrimary, display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</span>
          {pair.app.isGroup && (
            <span className="sans" style={{ fontSize: 10, fontWeight: 600, color: COLORS.bg, background: COLORS.accent, padding: "1px 6px", borderRadius: 999, flexShrink: 0 }}>
              Gộp ×{pair.app.children.length}
            </span>
          )}
          {pair.app.tx?.refundForTxId && (
              <span className="sans" style={{ fontSize: 10, fontWeight: 600, color: COLORS.bg, background: COLORS.transfer, padding: "1px 6px", borderRadius: 999, flexShrink: 0 }}>
                Hoàn tiền
              </span>
            )}
            {pair.amountDiff !== 0 && (
              <span className="sans" style={{ fontSize: 10, fontWeight: 600, color: COLORS.bg, background: COLORS.warn, padding: "1px 6px", borderRadius: 999, flexShrink: 0 }}>
                Lệch {pair.amountDiff > 0 ? "+" : ""}{pair.amountDiff}đ
              </span>
            )}
        </div>
        <div className="sans" style={{ fontSize: 10.5, color: COLORS.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {fmtDate(pair.statement.date)} · {pair.statement.desc}
        </div>
      </div>
      <span className="mono text-xs" style={{ color: COLORS.accent, flexShrink: 0 }}>{fmtVND(pair.app.amount)}</span>
    </div>
  );
}

function StatementGapRow({ row, tone, actionLabel, onAction }) {
  const color = tone === "missingApp" ? COLORS.warn : COLORS.expense;
  const label = row.desc ? row.desc : (row.tx ? (row.tx.vendor || row.tx.note || "—") : row.label?.split(" · ")[1]);
  return (
    <div className="flex items-center justify-between py-2" style={{ borderBottom: "1px solid " + COLORS.border, borderLeft: "3px solid " + color, paddingLeft: 8, gap: 10 }}>
      <div style={{ minWidth: 0 }}>
        <div className="sans text-xs" style={{ color: COLORS.textPrimary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label}</div>
        <div className="sans" style={{ fontSize: 10.5, color: COLORS.textMuted }}>{fmtDate(row.date)}</div>
      </div>
      <div className="flex items-center gap-2" style={{ flexShrink: 0 }}>
        <span className="mono text-xs" style={{ color }}>{fmtVND(row.amount)}</span>
        {onAction && (
          <button onClick={onAction} className="sans" style={{ fontSize: 10.5, fontWeight: 600, color: COLORS.bg, background: color, border: "none", borderRadius: 6, padding: "5px 8px" }}>
            {actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}

function RecurringItemCard({ r, acc, done, pending, txList, unitLabel, onEdit, onRemove, onToggleActive, onLog, onEditTx }) {
  const [open, setOpen] = useState(false);
  const inactive = r.isActive === false;
  return (
    <div className="rounded-lg p-3" style={{
      background: COLORS.surface,
      border: "1px solid " + (pending ? COLORS.expense : COLORS.border),
      opacity: inactive ? 0.55 : (done ? 0.55 : 1),
    }}>
      <div className="flex items-center justify-between" style={{ cursor: "pointer" }} onClick={() => setOpen(!open)}>
        <div className="flex items-center gap-2">
          <Repeat size={15} style={{ color: COLORS.cream }} />
          <div>
            <p className="sans text-sm">
              {r.name}
              {inactive && <span style={{ color: COLORS.textMuted, fontSize: 11 }}> · Đã tạm dừng</span>}
              {!inactive && pending && <span style={{ color: COLORS.expense, fontSize: 11 }}> · Đến hạn</span>}
            </p>
            <p className="sans text-xs" style={{ color: COLORS.textMuted }}>
              {r.splitLines ? `Gộp ${r.splitLines.length} khoản: ${r.splitLines.map((l) => l.category).join(", ")}` : r.category} · mỗi {r.repeatValue} {unitLabel(r.repeatUnit)}/lần · từ {fmtDate(r.startDate)} · {r.cycleCount > 0 ? `${r.doneCount}/${r.cycleCount} chu kỳ` : `đã ghi ${r.doneCount} lần, không giới hạn`}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <button onClick={() => onEdit(r)} style={{ color: COLORS.textMuted }}><Pencil size={13} /></button>
          <button onClick={() => onToggleActive(r)} className="sans text-xs px-2 py-1 rounded"
            style={{ border: "1px solid " + COLORS.border, color: COLORS.textSecondary }}>
            {inactive ? "Kích hoạt lại" : "Tạm dừng"}
          </button>
          <button onClick={() => onRemove(r.id)} style={{ color: COLORS.textMuted }}><Trash2 size={13} /></button>
        </div>
      </div>

      <div className="flex items-center justify-between mt-2">
        <span className="mono text-xs">{fmtVND(r.amount)} · {acc?.name}</span>
        <button onClick={(e) => { e.stopPropagation(); onLog(r); }} disabled={done || inactive} className="sans text-xs px-2 py-1 rounded"
          style={{ border: "1px solid " + (done || inactive ? COLORS.textMuted : COLORS.accent), color: done || inactive ? COLORS.textMuted : COLORS.accent }}>
          {done ? "Đã hoàn thành" : "Ghi nhận"}
        </button>
      </div>

      {open && (
        <div className="mt-2 pt-2 space-y-1" style={{ borderTop: "1px dashed " + COLORS.border }}>
          {txList.length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Chưa có giao dịch nào được ghi nhận.</p>}
          {txList.map((t) => (
            <div key={t.id} className="flex items-center justify-between sans text-xs" style={{ color: COLORS.textMuted }}>
              <span>{fmtDate(t.date)} · {t.category}</span>
              <div className="flex items-center gap-2">
                <span className="mono" style={{ color: COLORS.textSecondary }}>{fmtVND(t.amount)}</span>
                <button onClick={() => onEditTx(t)} style={{ color: COLORS.textMuted }}><Pencil size={12} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Nhãn ngày: chỉ hiện khi hạch toán khác ngày bút toán / chi phí tính vào tháng khác tháng hạch toán
const fmtDayMonth = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const shortMonth = (m) => `T${Number(m.slice(5, 7))}/${m.slice(0, 4)}`;
function DateTags({ t }) {
  const post = postOf(t);
  const showCost = t.type !== "transfer" && t.effCostMonth && t.effCostMonth !== post.slice(0, 7);
  if (post === t.date && !showCost) return null;
  const tag = (text, color) => (
    <span className="sans" style={{ fontSize: 10.5, border: "1px solid " + COLORS.border, borderRadius: 5, padding: "0 5px", color, whiteSpace: "nowrap" }}>{text}</span>
  );
  return (
    <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
      {post !== t.date && tag(`HT ${fmtDayMonth(post)}`, COLORS.cream)}
      {showCost && tag(`Chi phí ${shortMonth(t.effCostMonth)}`, COLORS.transfer)}
    </span>
  );
}

function PostingToggle({ open, onToggle, label }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={!!open} aria-label={label} title={label}
      className="flex items-center justify-center rounded-md"
      style={{ width: 46, minHeight: 44, flexShrink: 0, border: "1px solid " + (open ? COLORS.cream : COLORS.border), color: open ? COLORS.cream : COLORS.textSecondary, background: open ? "#3A3624" : COLORS.surface2 }}>
      <CalendarDays size={18} />
    </button>
  );
}

// Khung ngày hạch toán + tháng tính chi phí. value: { postingDate, costMonth }, bỏ trống = theo mặc định.
function PostingBox({ id, value, onChange, onClear, date, baseDate, baseLabel, inheritCost, inheritLabel, showCost, card }) {
  const post = value.postingDate || baseDate;
  const cost = value.costMonth || inheritCost || post.slice(0, 7);
  const months = [-2, -1, 0, 1, 2, 3].map((n) => addMonths(date.slice(0, 7), n));
  if (value.costMonth && !months.includes(value.costMonth)) months.push(value.costMonth);
  let stm = null;
  if (card?.statementDay) {
    const c = statementCutoffOf(post, card), due = getCashFlowDate({ date: post }, card);
    stm = `Sao kê ${pad(c.getDate())}/${pad(c.getMonth() + 1)}, trả ${pad(due.getDate())}/${pad(due.getMonth() + 1)}/${due.getFullYear()}`;
  }
  return (
    <div className="rounded-lg p-3 space-y-2 mt-2" style={{ border: "1px solid " + COLORS.cream, background: COLORS.surface }}>
      <div>
        <div className="flex items-center justify-between">
          <label className="lbl" htmlFor={"post-" + id} style={{ marginBottom: 0 }}>Ngày hạch toán</label>
          <button type="button" onClick={onClear} className="sans text-xs" style={{ minHeight: 32, color: COLORS.textMuted }}>✕ Bỏ</button>
        </div>
        <div className="date-wrap">
          <input id={"post-" + id} type="date" value={post} onChange={(e) => onChange({ postingDate: e.target.value })} />
        </div>
        {!value.postingDate && <p className="sans mt-1" style={{ fontSize: 11, color: COLORS.textMuted }}>Đang theo {baseLabel}.</p>}
        {post < date && <p className="sans mt-1" style={{ fontSize: 11, color: COLORS.warn }}>Ngày hạch toán đang trước ngày bút toán.</p>}
      </div>
      <div className="flex gap-2">
        <Chip label="Hôm sau" active={false} onClick={() => onChange({ postingDate: addDaysStr(date, 1) })} />
        <Chip label="Đầu tháng sau" active={false} onClick={() => onChange({ postingDate: addMonths(date.slice(0, 7), 1) + "-01" })} />
      </div>
      {showCost && (
        <div>
          <label className="lbl" htmlFor={"cost-" + id}>Tính chi phí vào tháng</label>
          <select id={"cost-" + id} value={value.costMonth || ""} onChange={(e) => onChange({ costMonth: e.target.value })}>
            <option value="">{inheritLabel}</option>
            {months.sort().map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </div>
      )}
      <p className="sans text-xs rounded-md px-3 py-2" style={{ background: COLORS.surface2, color: COLORS.textSecondary }}>
        {stm || "Không thuộc sao kê thẻ"}{showCost && <><br />Chi phí tính vào {monthLabel(cost).toLowerCase()}</>}
      </p>
    </div>
  );
}

// Tài khoản chung của mọi dòng trong nhóm gộp (với chuyển khoản gộp: tài khoản chuyển đi / nhận vào)
function groupAnchor(items) {
  let common = null;
  items.forEach((t) => {
    const ids = [t.accountId, t.type === "transfer" ? t.toAccountId : null].filter(Boolean);
    common = common === null ? ids : common.filter((x) => ids.includes(x));
  });
  return (common && common[0]) || items[0]?.accountId;
}
// Ảnh hưởng của 1 giao dịch lên số dư 1 tài khoản (+ tiền vào, − tiền ra)
function txEffect(t, accId) {
  if (t.type === "income" && t.accountId === accId) return t.amount;
  if (t.type === "expense" && t.accountId === accId) return -t.amount;
  if (t.type === "transfer") {
    if (t.accountId === accId) return -t.amount;
    if (t.toAccountId === accId) return t.amount;
  }
  return 0;
}
function groupNet(items, accId) {
  return items.reduce((sum, t) => sum + txEffect(t, accId), 0);
}

function groupTitle(group) {
  if (group.vendor || group.note) return group.vendor || group.note;
  if (group.items?.some((t) => t.type === "transfer")) return "Chuyển khoản gộp";
  return group.type === "income" ? "Khoản thu gộp" : "Hóa đơn gộp";
}

// Nhãn dòng con trong nhóm gộp
function GroupChildLabel({ group, t }) {
  if (group.transferLabels?.[t.id]) return <span><span style={{ color: COLORS.transfer || COLORS.cream }}>Chuyển khoản</span> · {group.transferLabels[t.id]}</span>;
  if (group.refundLabels?.[t.id]) return <span><span style={{ color: COLORS.accent }}>Hoàn tiền</span> · cho {group.refundLabels[t.id]}</span>;
  return <>{t.type === "expense" && group.items?.some((x) => x.type === "transfer") ? t.category + " · " : ""}{t.member || "Chưa gán thành viên"}{t.note ? " · " + t.note : ""}</>;
}

function AccountGroupRow({ group, anchorId, onEditTx, onEditGroup, refundMap }) {  const [open, setOpen] = useState(false);
  const net = groupNet(group.items, anchorId || groupAnchor(group.items));
  const total = Math.abs(net);
  const isIncome = net >= 0;
  return (
    <div>
      <div className="flex justify-between sans text-xs" style={{ color: COLORS.textMuted, cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
        <span>{fmtDate(group.items[0].date)} · {groupTitle(group)} <span style={{ fontSize: 10 }}>· {group.items.length} khoản</span></span>
        <span className="mono" style={{ color: isIncome ? COLORS.accent : COLORS.expense }}>{isIncome ? "+" : "-"}{fmtVND(total)}</span>
      </div>
            {open && (
        <div className="mt-1 space-y-1" style={{ paddingLeft: 10, borderLeft: "2px solid " + COLORS.border }}>
          {group.items.map((t) => {
            const info = refundMap && refundMap[t.id];
            return (
              <div key={t.id}>
                <div className="flex justify-between sans text-xs" style={{ color: COLORS.textSecondary, cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); onEditTx && onEditTx(t); }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 6 }}><GroupChildLabel group={group} t={t} /> <RefundBadge info={info} onEditTx={onEditTx} /></span>
                  <span className="mono" style={{ color: COLORS.cream, textDecoration: info?.isFull ? "line-through" : "none" }}>{fmtVND(t.amount)}</span>
                </div>
                <RefundInline info={info} onEditTx={onEditTx} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AccountReportCard({ account, data, balance, txList, onEditTx, onEditGroup, refundMap }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg p-3" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border, cursor: "pointer" }} onClick={() => setOpen(!open)}>
      <div className="flex items-center gap-2 mb-2"><AccIcon type={account.type} size={15} color={COLORS.cream} /><span className="sans text-sm">{account.name}</span></div>
      <div className="sans text-xs" style={{ display: "grid", gridTemplateColumns: "1fr auto", columnGap: 12, alignItems: "end" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
          <span style={{ color: COLORS.accent }}>Thu: {fmtVND(data.income)}</span>
          <span style={{ color: COLORS.expense }}>Chi: {fmtVND(data.expense)}</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
          <span style={{ color: COLORS.textMuted }}>Số dư:</span>
          <span className="mono" style={{ color: balance < 0 ? COLORS.expense : COLORS.cream, fontSize: 15, fontWeight: 700 }}>{fmtVND(balance)}</span>
        </div>
      </div>
      {open && (
        <div className="mt-2 pt-2 space-y-1" style={{ borderTop: "1px dashed " + COLORS.border }} onClick={(e) => e.stopPropagation()}>
          {txList.map((t) => {
            if (t.isGroup) return <AccountGroupRow anchorId={account.id} key={t.id} group={t} onEditTx={onEditTx} onEditGroup={onEditGroup} refundMap={refundMap} />;
            const info = t.type === "expense" && refundMap && refundMap[t.id];
            return (
              <div key={t.id}>
                <div className="flex justify-between sans text-xs" style={{ color: COLORS.textMuted, cursor: "pointer" }} onClick={() => onEditTx && onEditTx(t)}>
                  <span style={{ display: "flex", alignItems: "center", gap: 6 }}>{fmtDate(t.date)}{t.type === "transfer" ? " · Chuyển khoản" : ""}{t.note ? ` · ${t.note}` : ""} <RefundBadge info={info} onEditTx={onEditTx} /></span>
                  <span className="mono" style={{ color: t.type === "income" ? COLORS.accent : t.type === "transfer" ? COLORS.transfer : COLORS.expense, flexShrink: 0, marginLeft: 8, textDecoration: info?.isFull ? "line-through" : "none" }}>
                    {t.type === "income" ? "+" : t.type === "transfer" ? "" : "-"}{fmtVND(t.amount)}
                  </span>
                </div>
                <RefundInline info={info} onEditTx={onEditTx} />
              </div>
            );
          })}
          {txList.length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có giao dịch.</p>}
        </div>
      )}
    </div>
  );
}

function MemberReportCard({ member, data, txList, onEditTx, refundMap }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg p-3" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border, cursor: "pointer" }} onClick={() => setOpen(!open)}>
      <p className="sans text-sm mb-2">{member}</p>
      <div className="sans text-xs" style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }}>
        <span style={{ color: COLORS.accent, textAlign: "left" }}>Thu: {fmtVND(data.income)}</span>
        <span style={{ color: COLORS.expense, textAlign: "right" }}>Chi: {fmtVND(data.expense)}</span>
      </div>
      {open && (
        <div className="mt-2 pt-2 space-y-1" style={{ borderTop: "1px dashed " + COLORS.border }}>
          {txList.map((t) => {
            const info = t.type === "expense" && refundMap && refundMap[t.id];
            return (
              <div key={t.id}>
                <div className="flex justify-between sans text-xs" style={{ color: COLORS.textMuted, cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); onEditTx && onEditTx(t); }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 6 }}>{fmtDate(t.date)}{t.note ? ` · ${t.note}` : ""} <RefundBadge info={info} onEditTx={onEditTx} /></span>
                  <span className="mono" style={{ color: t.type === "income" ? COLORS.accent : COLORS.expense, flexShrink: 0, marginLeft: 8, textDecoration: info?.isFull ? "line-through" : "none" }}>
                    {t.type === "income" ? "+" : "-"}{fmtVND(t.amount)}
                  </span>
                </div>
                <RefundInline info={info} onEditTx={onEditTx} />
              </div>
            );
          })}
          {txList.length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có giao dịch.</p>}
        </div>
      )}
    </div>
  );
}

function MonthReportCard({ monthKeyStr, data, txList, onEditTx }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-lg p-3" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border, cursor: "pointer" }} onClick={() => setOpen(!open)}>
      <div className="flex items-center justify-between mb-2">
        <span className="sans text-sm" style={{ fontWeight: 600 }}>{monthLabel(monthKeyStr)}</span>
        <span className="mono text-sm" style={{ color: data.income - data.expense >= 0 ? COLORS.accent : COLORS.expense }}>
          {data.income - data.expense >= 0 ? "+" : ""}{fmtVND(data.income - data.expense)}
        </span>
      </div>
      <div className="sans text-xs" style={{ display: "grid", gridTemplateColumns: "1fr 1fr" }}>
        <span style={{ color: COLORS.accent, textAlign: "left" }}>Thu: {fmtVND(data.income)}</span>
        <span style={{ color: COLORS.expense, textAlign: "right" }}>Chi: {fmtVND(data.expense)}</span>
      </div>
      {open && (
        <div className="mt-2 pt-2 space-y-1" style={{ borderTop: "1px dashed " + COLORS.border }}>
          {txList.map((t) => (
            <div key={t.id} className="flex justify-between sans text-xs" style={{ color: COLORS.textMuted, cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); onEditTx && onEditTx(t); }}>
              <span>{fmtDate(t.date)} · {t.note || t.category}</span>
              <span className="mono" style={{ color: t.type === "income" ? COLORS.accent : COLORS.expense }}>
                {t.type === "income" ? "+" : "-"}{fmtVND(t.amount)}
              </span>
            </div>
          ))}
          {txList.length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có giao dịch.</p>}
        </div>
      )}
    </div>
  );
}

function BudgetPaceView({ budgets, currentMonthExpenseByCat, lastMonthExpenseByCat, txs, onEdit, onRemove }) {
  const [dailyOverride, setDailyOverride] = useState({});
  const statusColor = (status) => (status === "over" ? COLORS.over : status === "warn" ? COLORS.warn : COLORS.accent);
  const today = new Date();
  const dayOfMonth = today.getDate();
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
  const daysLeft = Math.max(1, daysInMonth - dayOfMonth);
  const idealPct = (dayOfMonth / daysInMonth) * 100;

  const paceColor = (mult) => (mult >= 1.3 ? COLORS.expense : mult >= 1.0 ? COLORS.warn : COLORS.accent);
  const paceLabel = (mult) =>
    mult >= 1.3 ? `Nhanh hơn kế hoạch ${mult.toFixed(1)}x`
    : mult >= 1.05 ? "Nhỉnh hơn kế hoạch"
    : mult >= 0.85 ? "Đúng nhịp"
    : "Chậm hơn kế hoạch";
  const PaceIcon = ({ mult, size = 12 }) =>
    mult >= 1.05 ? <TrendingUp size={size} /> : mult >= 0.85 ? <Minus size={size} /> : <TrendingDown size={size} />;

  const enriched = useMemo(() => {
  const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30);
  return budgets.map((b) => {
    const spent = currentMonthExpenseByCat[b.category] || 0;
    const lastMonthSpent = lastMonthExpenseByCat[b.category] || 0;
    const limit = b.limit || 0;
    const pct = limit > 0 ? (spent / limit) * 100 : 0;
    const paceMult = idealPct > 0 ? pct / idealPct : 0;
    const dailySafe = (limit - spent) / daysLeft;
    const status = pct >= 100 ? "over" : pct >= 80 ? "warn" : "ok";
    const daySet = new Set(
      txs.filter((t) => t.type === "expense" && t.category === b.category && new Date(t.date + "T00:00:00") >= cutoff)
         .map((t) => t.date)
    );
    const freq = daySet.size / 30;
    const autoIsDaily = freq >= 0.4;
    const isDaily = dailyOverride[b.category] ?? autoIsDaily;
    return { ...b, spent, lastMonthSpent, limit, pct, paceMult, dailySafe, status, isDaily };
  }).sort((a, b2) => b2.paceMult - a.paceMult);
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [budgets, currentMonthExpenseByCat, lastMonthExpenseByCat, txs, idealPct, daysLeft, dailyOverride]);
 
  if (budgets.length === 0) {
    return <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Chưa có ngân sách nào — thêm trong Cài đặt.</p>;
  }

  const totalLimit = budgets.reduce((s, b) => s + (b.limit || 0), 0);
  const totalSpent = budgets.reduce((s, b) => s + (currentMonthExpenseByCat[b.category] || 0), 0);
  const totalPct = totalLimit > 0 ? (totalSpent / totalLimit) * 100 : 0;
  const totalDailySafe = (totalLimit - totalSpent) / daysLeft;

  const mostUrgent = enriched.find((b) => b.spent > 0) || null;
  const rest = enriched.filter((b) => b !== mostUrgent);

  const cx = 140, cy = 120, r = 96;
  const gaugeColor = totalPct >= 100 ? COLORS.over : totalPct >= idealPct ? COLORS.warn : COLORS.accent;
  const valueAngle = 180 + Math.min(100, totalPct) * 1.8;
  const idealAngle = 180 + Math.min(100, idealPct) * 1.8;
  const idealTickOuter = polarPt(cx, cy, r + 12, idealAngle);
  const idealTickInner = polarPt(cx, cy, r - 6, idealAngle);

  return (
    <div>
      <div className="rounded-lg" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border, borderRadius: 14, padding: "18px 16px 8px", marginBottom: 16 }}>
        <svg viewBox="0 0 280 145" width="100%" height="150">
          <path d={arcPathStr(cx, cy, r, 180, 360)} fill="none" stroke={COLORS.surface2} strokeWidth={16} strokeLinecap="round" />
          <path d={arcPathStr(cx, cy, r, 180, valueAngle)} fill="none" stroke={gaugeColor} strokeWidth={16} strokeLinecap="round" />
          <text x={cx} y={cy - 20} textAnchor="middle" fontSize="26" fontWeight="700" fill={gaugeColor} fontFamily="'JetBrains Mono', monospace">{Math.round(totalPct)}%</text>
          <text x={cx} y={cy - 2} textAnchor="middle" fontSize="10.5" fill={COLORS.textMuted} fontFamily="system-ui">đã dùng · mốc lý tưởng hôm nay {Math.round(idealPct)}%</text>
        </svg>
        <div className="sans" style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: COLORS.textMuted, padding: "0 6px 10px" }}>
          <span>{fmtVND(totalSpent)} / {fmtVND(totalLimit)}</span>
          <span className="mono" style={{ color: totalDailySafe >= 0 ? COLORS.accent : COLORS.expense, fontWeight: 700 }}>
            {totalDailySafe >= 0 ? `An toàn ~${fmtVND(totalDailySafe)}/ngày` : `Vượt ${fmtVND(-totalDailySafe)}/ngày`}
          </span>
        </div>
      </div>

      {!mostUrgent && (
        <div className="rounded-lg" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border, borderRadius: 14, padding: 16, marginBottom: 16, textAlign: "center" }}>
          <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Chưa có chi tiêu nào được ghi nhận trong tháng này.</p>
        </div>
      )}

      {mostUrgent && (
        <div className="rounded-lg" style={{
          background: "linear-gradient(135deg, #332A1F 0%, " + COLORS.surface + " 70%)",
          border: "1.5px solid " + paceColor(mostUrgent.paceMult), borderRadius: 14, padding: 16, marginBottom: 16,
        }}>
          <div className="sans" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: paceColor(mostUrgent.paceMult), marginBottom: 8, fontWeight: 700, letterSpacing: 0.3, textTransform: "uppercase" }}>
            <Flame size={13} /> Cần chú ý nhất
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 6 }}>
            <span style={{ fontSize: 17, fontWeight: 600 }}>{mostUrgent.category}</span>
            <div className="flex items-center gap-2">
              <span className="mono" style={{ fontSize: 13, color: paceColor(mostUrgent.paceMult), fontWeight: 700 }}>{Math.round(mostUrgent.pct)}%</span>
              <button onClick={() => onEdit(mostUrgent)} style={{ color: COLORS.textMuted }}><Pencil size={13} /></button>
              <button onClick={() => onRemove(mostUrgent.category)} style={{ color: COLORS.textMuted }}><Trash2 size={13} /></button>
            </div>
          </div>
          <button
            onClick={() => setDailyOverride((p) => ({ ...p, [mostUrgent.category]: !mostUrgent.isDaily }))}
            className="sans"
            style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 10, color: COLORS.textMuted, border: "1px solid " + COLORS.border, borderRadius: 999, padding: "2px 8px", marginBottom: 8, background: "transparent" }}
          >
            {mostUrgent.isDaily ? <Repeat size={10} /> : <CalendarDays size={10} />}
            {mostUrgent.isDaily ? "Chi tiêu hằng ngày" : "Không thường xuyên"}
          </button>
            <div style={{ height: 8, borderRadius: 999, background: COLORS.surface2, overflow: "hidden", marginBottom: 6 }}>
              <div style={{ height: "100%", width: `${Math.min(100, mostUrgent.pct)}%`, background: paceColor(mostUrgent.paceMult) }} />
            </div>
            <div className="mono" style={{ display: "flex", justifyContent: "space-between", fontSize: 11.5, color: COLORS.textSecondary, marginBottom: 8 }}>
              <span>{fmtVND(mostUrgent.spent)} / {fmtVND(mostUrgent.limit)}</span>
              <span style={{ color: COLORS.textMuted }}>T.trước: {fmtVND(mostUrgent.lastMonthSpent)}</span>
            </div>
            <p className="sans" style={{ fontSize: 12.5, color: COLORS.textSecondary, marginBottom: 4, display: "flex", alignItems: "center", gap: 5 }}>
              <PaceIcon mult={mostUrgent.paceMult} /> {paceLabel(mostUrgent.paceMult)}
            </p>
          <p className="sans" style={{ fontSize: 12.5, color: COLORS.textPrimary }}>
            {mostUrgent.dailySafe >= 0
              ? (mostUrgent.isDaily
                  ? <>Còn được chi <span className="mono" style={{ color: COLORS.accent, fontWeight: 700 }}>{fmtVND(mostUrgent.dailySafe)}</span>/ngày trong {daysLeft} ngày còn lại</>
                  : <>Còn <span className="mono" style={{ color: COLORS.accent, fontWeight: 700 }}>{fmtVND(mostUrgent.limit - mostUrgent.spent)}</span> cho {daysLeft} ngày còn lại của tháng</>)
              : <>Đã vượt <span className="mono" style={{ color: COLORS.expense, fontWeight: 700 }}>{fmtVND(mostUrgent.spent - mostUrgent.limit)}</span> — nên dừng chi cho mục này</>}
          </p>
        </div>
      )}

      {rest.length > 0 && <p className="sans text-xs" style={{ color: COLORS.textSecondary, marginBottom: 8 }}>Xếp hạng theo tốc độ chi (nhanh nhất trước)</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {rest.map((b) => (
          <div key={b.category} className="rounded-lg" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border, borderRadius: 10, padding: "10px 12px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
              <span className="sans" style={{ fontSize: 13, display: "flex", alignItems: "center", gap: 6 }}>
                {b.category}
                <button
                  onClick={() => setDailyOverride((p) => ({ ...p, [b.category]: !b.isDaily }))}
                  className="sans"
                  style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 9.5, color: COLORS.textMuted, border: "1px solid " + COLORS.border, borderRadius: 999, padding: "1px 6px", background: "transparent" }}
                >
                  {b.isDaily ? <Repeat size={9} /> : <CalendarDays size={9} />}
                  {b.isDaily ? "Hằng ngày" : "Không thường xuyên"}
                </button>
              </span>
              <div className="flex items-center gap-2" style={{ flexShrink: 0 }}>
                <span className="sans" style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 10.5, color: paceColor(b.paceMult) }}>
                  <PaceIcon mult={b.paceMult} size={11} /> {paceLabel(b.paceMult)}
                </span>
                <button onClick={() => onEdit(b)} style={{ color: COLORS.textMuted }}><Pencil size={12} /></button>
                <button onClick={() => onRemove(b.category)} style={{ color: COLORS.textMuted }}><Trash2 size={12} /></button>
              </div>
            </div>
            <div style={{ height: 6, borderRadius: 999, background: COLORS.surface2, overflow: "hidden", marginTop: 6, marginBottom: 6 }}>
              <div style={{ height: "100%", width: `${Math.min(100, b.pct)}%`, background: paceColor(b.paceMult) }} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span className="mono" style={{ fontSize: 11, color: COLORS.textMuted }}>{fmtVND(b.spent)} / {fmtVND(b.limit)}</span>
              <span className="mono" style={{ fontSize: 11, color: b.dailySafe >= 0 ? COLORS.textSecondary : COLORS.expense }}>
                {b.dailySafe >= 0
                  ? (b.isDaily ? `${fmtVND(b.dailySafe)}/ngày còn lại` : `còn ${fmtVND(b.limit - b.spent)}/${daysLeft} ngày còn lại`)
                  : (b.isDaily ? `vượt ${fmtVND(-b.dailySafe)}/ngày` : `vượt ${fmtVND(b.spent - b.limit)}`)}
              </span>
            </div>
            <p className="mono" style={{ fontSize: 10, color: COLORS.textMuted, marginTop: 2 }}>Tháng trước: {fmtVND(b.lastMonthSpent)}</p>
          </div>
        ))}
      </div>

      <div className="sans" style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 10.5, color: COLORS.textMuted, marginTop: 14, justifyContent: "center", textAlign: "center" }}>
        <ShieldCheck size={12} style={{ flexShrink: 0 }} /> Nhãn "Hằng ngày" tự nhận diện theo tần suất giao dịch, bấm vào để đổi tay
      </div>
    </div>
  );
}

function SplitGroupRow({ group, onEditTx, onEditGroup, onDeleteGroup, refundMap }) {
  const [open, setOpen] = useState(false);
  const net = groupNet(group.items, group.accountId || groupAnchor(group.items));
  const total = Math.abs(net);
  const isIncome = net >= 0;
  return (
    <div className="ledger-line" style={{ cursor: "pointer" }}>
      <div className="py-3 flex items-center justify-between" style={{ gap: 12 }} onClick={() => setOpen(!open)}>
        <div className="flex items-center gap-3" style={{ minWidth: 0, flex: 1 }}>
          <div style={{ color: COLORS.textMuted, flexShrink: 0 }}><AccIcon type={group.accType} /></div>
          <div style={{ minWidth: 0 }}>
            <p className="sans text-sm" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {groupTitle(group)} <span style={{ color: COLORS.textMuted, fontSize: 11 }}>· {group.items.length} khoản</span>
            </p>
            <p className="sans text-xs" style={{ color: COLORS.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {group.items.map((t) => (t.type === "transfer" ? "Chuyển khoản" : t.category)).join(", ")}
            </p>
          </div>
        </div>
        <div className="flex flex-col items-end gap-1" style={{ flexShrink: 0 }}>
          <span className="mono text-sm" style={{ color: isIncome ? COLORS.accent : COLORS.expense }}>{isIncome ? "+" : "-"}{fmtVND(total)}</span>
          <span className="sans text-xs" style={{ color: COLORS.textMuted }}>{group.accName}</span>
          <DateTags t={{ type: "transfer", date: group.items[0].date, splitPostingDate: group.items[0].splitPostingDate }} />
        </div>
      </div>
            {open && (
        <div className="mt-2 pt-2 space-y-1" style={{ borderTop: "1px dashed " + COLORS.border }}>
          {group.items.map((t) => {
            const info = refundMap && refundMap[t.id];
            return (
              <div key={t.id}>
                <div className="flex justify-between sans text-xs" style={{ color: COLORS.textMuted, cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); onEditTx && onEditTx(t); }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 6 }}><GroupChildLabel group={group} t={t} /> <DateTags t={t} /> <RefundBadge info={info} onEditTx={onEditTx} /></span>
                  <span className="mono" style={{ textDecoration: info?.isFull ? "line-through" : "none" }}>{fmtVND(t.amount)}</span>
                </div>
                <RefundInline info={info} onEditTx={onEditTx} />
              </div>
            );
          })}
          <div className="flex gap-2 pt-2 pb-3">
            <button type="button" onClick={(e) => { e.stopPropagation(); onEditGroup(group); }} className="flex-1 rounded-md sans text-xs flex items-center justify-center gap-1.5"
              style={{ minHeight: 40, border: "1px solid " + COLORS.cream, color: COLORS.cream }}>
              <Pencil size={13} /> Sửa nhóm
            </button>
            <button type="button" onClick={(e) => { e.stopPropagation(); onDeleteGroup(group); }} className="flex-1 rounded-md sans text-xs flex items-center justify-center gap-1.5"
              style={{ minHeight: 40, border: "1px solid " + COLORS.expense, color: COLORS.expense }}>
              <Trash2 size={13} /> Xóa cả nhóm
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ===================== KẾ HOẠCH DÒNG TIỀN THÁNG SAU =====================
// Dữ liệu tuỳ chỉnh lưu ở bảng cashflow_plans: mỗi tháng kế hoạch một dòng (month = "YYYY-MM"),
// thêm một dòng month = "default" để nhớ số tiền để dành mặc định cho các tháng sau.
const PLAN_EMPTY = { basis: "prev", salary: null, other: null, saving: null, offCats: {}, offRecs: {}, catAmt: {}, catNote: {}, extraInc: [], extraExp: [] };
const isSalaryCat = (c) => /lương|luong|salary/i.test(c || "");
const ymKey = (y, m) => { const d = new Date(y, m, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const fmtDM = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
const newRowId = () => Math.random().toString(36).slice(2, 10);

function PlanLine({ name, sub, subColor, amount, right, muted, strike, children }) {
  return (
    <div className="flex items-center gap-2 py-2.5" style={{ borderBottom: "1px dashed " + COLORS.border, minHeight: 44 }}>
      {children}
      <div className="flex-1 min-w-0">
        <p className="sans text-sm" style={{ color: muted ? COLORS.textSecondary : COLORS.textPrimary }}>{name}</p>
        {sub && <p className="sans" style={{ fontSize: 11, color: subColor || COLORS.textSecondary }}>{sub}</p>}
      </div>
      {amount !== undefined && (
        <span className="mono text-sm" style={{ color: muted ? COLORS.textSecondary : COLORS.textPrimary, textDecoration: strike ? "line-through" : "none", flexShrink: 0 }}>
          {Math.round(amount).toLocaleString("vi-VN")}
        </span>
      )}
      {right}
    </div>
  );
}

function PlanGroupTitle({ children }) {
  return <p className="sans text-xs pt-3" style={{ color: COLORS.textSecondary, fontWeight: 600 }}>{children}</p>;
}

function PlanAmountCell({ value, onChange, edited, onReset }) {
  return (
    <div className="flex items-center gap-1" style={{ flexShrink: 0 }}>
      {edited && (
        <button type="button" onClick={onReset} aria-label="Dùng lại số tự động" title="Dùng lại số tự động"
          className="flex items-center justify-center" style={{ width: 32, height: 32, borderRadius: 8, border: "1px solid " + COLORS.border, color: COLORS.textSecondary }}>
          <Repeat size={13} />
        </button>
      )}
      <div style={{ width: 128 }}>
        <AmountInput value={value ? String(value) : ""} onChange={(v) => { if (Math.round(Number(v) || 0) !== Math.round(value || 0)) onChange(v); }} align="right" />
      </div>
    </div>
  );
}

// Tính kế hoạch dòng tiền cho tháng (tháng hiện tại + offset). offset = 1: tháng sau; 0: tháng này; -1: tháng trước.
// Số tự động được tính như khi lập kế hoạch vào tháng liền trước tháng đó.
function computePlanCalc({ txs, accounts, recurring, basisKey, defaultSaving, offset }) {
    const today = new Date();
    const todayStr = toISODate(today);
    const target = new Date(today.getFullYear(), today.getMonth() + offset, 1);
    const ref = new Date(target.getFullYear(), target.getMonth() - 1, 1);
    const planStart = toISODate(target);
    const planEnd = toISODate(new Date(target.getFullYear(), target.getMonth() + 1, 0));
    const inPlan = (d) => { const s = toISODate(d); return s >= planStart && s <= planEnd; };
    const accById = Object.fromEntries(accounts.map((a) => [a.id, a]));
    const isCredit = (accId) => accById[accId]?.type === "credit";
    const y = ref.getFullYear(), m = ref.getMonth();
    const BASES = {
      prev: { label: `Tháng ${new Date(y, m - 1, 1).getMonth() + 1}`, months: [ymKey(y, m - 1)] },
      cur: { label: `Tháng ${m + 1}`, months: [ymKey(y, m)], partial: ymKey(y, m) === ymKey(today.getFullYear(), today.getMonth()) },
      avg: { label: "TB 3 tháng", months: [ymKey(y, m - 3), ymKey(y, m - 2), ymKey(y, m - 1)] },
    };
    const basis = BASES[basisKey] ? basisKey : "prev";
    const base = BASES[basis];
    const div = base.months.length;
    const inBase = (dateStr) => base.months.includes(dateStr.slice(0, 7));
    const txById = Object.fromEntries(txs.map((t) => [t.id, t]));

    // --- Lương: tổng lương của tháng gần nhất có nhận lương (tìm lùi tối đa 6 tháng)
    let salaryAuto = 0, salaryNote = "Chưa có khoản lương nào trong 6 tháng gần đây", salaryDay = null;
    for (let k = 0; k < 6; k++) {
      const key = ymKey(y, m - k);
      const list = txs.filter((t) => t.type === "income" && !t.refundForTxId && isSalaryCat(t.category) && t.date.slice(0, 7) === key);
      if (list.length) {
        salaryAuto = list.reduce((s, t) => s + Number(t.amount), 0);
        const last = list.map((t) => t.date).sort().pop();
        salaryNote = `Theo lương nhận ngày ${fmtDate(last)}`;
        salaryDay = Number(last.slice(8, 10));
        break;
      }
    }

    // --- Thu nhập khác (không phải lương, không phải hoàn tiền)
    const otherAuto = txs
      .filter((t) => t.type === "income" && !t.refundForTxId && !isSalaryCat(t.category) && !isCredit(t.accountId) && inBase(t.date))
      .reduce((s, t) => s + Number(t.amount), 0) / div;

    // --- Để dành: mặc định đã lưu, nếu chưa có thì lấy số đã chuyển vào TK tích lũy ở tháng cơ sở
    const savingsAccIds = new Set(accounts.filter((a) => a.type === "savings").map((a) => a.id));
    const savingFromHistory = txs
      .filter((t) => t.type === "transfer" && savingsAccIds.has(t.toAccountId) && inBase(t.date))
      .reduce((s, t) => s + Number(t.amount), 0) / div;
    const savingAuto = defaultSaving ?? savingFromHistory;
    const savingNote = defaultSaving != null ? "Mục tiêu hằng tháng đã lưu" : `Theo số đã chuyển vào TK tích lũy, ${base.label.toLowerCase()}`;

    // --- Thẻ tín dụng: dư nợ đến hạn trong tháng kế hoạch + khoản định kỳ trên thẻ sắp ghi trong kỳ
    const cards = accounts.filter((a) => a.type === "credit" && a.statementDay && a.dueDay).map((acc) => {
      let cutoff = null;
      for (let k = -2; k <= 2 && !cutoff; k++) {
        const c = new Date(y, m + k, acc.statementDay);
        if (inPlan(dueDateForCutoff(c, acc))) cutoff = c;
      }
      const swipedList = txs.filter((t) => t.accountId === acc.id && (t.type === "expense" || t.type === "income") && inPlan(getCashFlowDate(t, acc)));
      const swiped = swipedList.reduce((s, t) => s + (t.type === "expense" ? 1 : -1) * Number(t.amount), 0);
      const upcoming = [];
      recurring.filter((r) => r.isActive && r.accountId === acc.id).forEach((r) => {
        for (let n = r.doneCount, guard = 0; guard < 60 && (r.cycleCount === 0 || n < r.cycleCount); n++, guard++) {
          const od = occurrenceDate(r, acc, n);
          if (toISODate(od) > planEnd) break;
          if (inPlan(getCashFlowDate({ date: toISODate(od) }, acc))) {
            upcoming.push({ key: r.id + "-" + n, name: r.name, date: od, amount: Number(r.amount), tag: r.cycleCount > 0 ? `kỳ ${n + 1}/${r.cycleCount}` : null });
          }
        }
      });
      const upcomingTotal = upcoming.reduce((s, u) => s + u.amount, 0);
      const periodStart = cutoff ? new Date(cutoff.getFullYear(), cutoff.getMonth() - 1, acc.statementDay + 1) : null;
      const periodEnd = cutoff; // ngày chốt vẫn thuộc kỳ
      const due = cutoff ? dueDateForCutoff(cutoff, acc) : null;
      return {
        acc, swiped, swipedCount: swipedList.filter((t) => t.type === "expense").length, upcoming, upcomingTotal,
        total: Math.max(0, swiped + upcomingTotal), periodStart, periodEnd, due,
        stillOpen: periodEnd ? toISODate(periodEnd) >= todayStr : false,
      };
    }).filter((c) => c.total > 0 || c.upcoming.length);

    // --- Định kỳ ngoài thẻ: các kỳ chưa ghi rơi vào tháng kế hoạch
    const recs = [];
    recurring.filter((r) => r.isActive && !isCredit(r.accountId)).forEach((r) => {
      const acc = accById[r.accountId];
      const dates = [];
      // Tính cả kỳ đã ghi nhận, để so kế hoạch với thực hiện của tháng đang xem / đã qua
      for (let n = Math.max(0, r.doneCount - 400), guard = 0; guard < 800 && (r.cycleCount === 0 || n < r.cycleCount); n++, guard++) {
        const od = occurrenceDate(r, acc, n);
        if (toISODate(od) > planEnd) break;
        if (toISODate(od) >= planStart) dates.push({ date: od, n });
      }
      if (!dates.length) return;
      const last = dates[dates.length - 1];
      recs.push({
        id: r.id, name: r.name, amount: Number(r.amount) * dates.length, day: dates[0].date.getDate(),
        sub: `${dates.length > 1 ? dates.length + " lần, " : "Ghi ngày "}${dates.map((d) => fmtDM(d.date)).join(", ")}${acc ? " từ " + acc.name : ""}${r.cycleCount > 0 ? ` · kỳ ${last.n + 1}/${r.cycleCount}` : ""}`,
      });
    });

    // --- Chi tiêu theo danh mục ngoài thẻ tín dụng, đã loại khoản định kỳ, đã trừ hoàn tiền
    const byCat = {};
    txs.forEach((t) => {
      if (t.type !== "expense" || t.recurringId || isCredit(t.accountId) || !inBase(t.date)) return;
      const c = t.category || "Khác";
      byCat[c] = (byCat[c] || 0) + Number(t.amount);
    });
    txs.forEach((t) => {
      if (t.type !== "income" || !t.refundForTxId || !inBase(t.date)) return;
      const o = txById[t.refundForTxId];
      if (!o || o.type !== "expense" || o.recurringId || isCredit(o.accountId)) return;
      const c = o.category || "Khác";
      if (byCat[c] != null) byCat[c] = Math.max(0, byCat[c] - Number(t.amount));
    });
    const cats = Object.entries(byCat).map(([name, v]) => ({ name, amount: v / div })).filter((c) => c.amount > 0).sort((a, b) => b.amount - a.amount);

    return { BASES, basis, base, salaryAuto, salaryNote, salaryDay, otherAuto, savingAuto, savingNote, cards, recs, cats };
}

// Các dòng kế hoạch (đã áp tuỳ chỉnh) — dùng để lưu bản chốt và để so với thực hiện
function buildPlanLines(calc, plan) {
  const L = [];
  L.push({ g: "thu", key: "salary", n: "Lương", sub: plan.salary != null ? "Đã chỉnh tay" : calc.salaryNote, p: Math.round(plan.salary ?? calc.salaryAuto), due: calc.salaryDay });
  L.push({ g: "thu", key: "other", n: "Thu nhập khác", sub: plan.other != null ? "Đã chỉnh tay" : `Theo ${calc.base.label.toLowerCase()}`, p: Math.round(plan.other ?? calc.otherAuto) });
  (plan.extraInc || []).forEach((r) => L.push({ g: "thu", key: "x:" + r.id, n: r.name || "Khoản thu thêm", p: Math.round(Number(r.amount) || 0), manual: true }));
  calc.cards.forEach((c) => L.push({ g: "the", key: c.acc.id, n: c.acc.name, sub: c.periodStart ? `Sao kê ${fmtDM(c.periodStart)} – ${fmtDM(c.periodEnd)} · hạn ${fmtDM(c.due)}` : "", p: Math.round(c.total), due: c.due ? c.due.getDate() : null }));
  L.push({ g: "dd", key: "saving", n: "Chuyển vào TK tích lũy", p: Math.round(plan.saving ?? calc.savingAuto) });
  calc.recs.filter((r) => !plan.offRecs?.[r.id]).forEach((r) => L.push({ g: "dk", key: r.id, n: r.name, sub: r.sub, p: Math.round(r.amount), due: r.day }));
  calc.cats.filter((c) => !plan.offCats?.[c.name]).forEach((c) => {
    const fixed = plan.catAmt?.[c.name];
    L.push({ g: "dm", key: c.name, n: c.name, p: Math.round(fixed ?? c.amount), note: plan.catNote?.[c.name] || "", sub: fixed != null ? "Đã chốt tay" : "" });
  });
  (plan.extraExp || []).forEach((r) => L.push({ g: "dm", key: "x:" + r.id, n: r.name || "Khoản chi thêm", p: Math.round(Number(r.amount) || 0), note: r.note || "", manual: true }));
  return L.filter((l) => l.p > 0 || l.g === "thu");
}

// Đánh giá 1 dòng kế hoạch so với thực hiện
function judgePlanLine(l, day, days) {
  const past = day >= days, pace = day / days;
  if (l.manual) return { c: "in", t: "Tự theo dõi" };
  if (!l.p && l.a) return { c: "ov", t: "Ngoài kế hoạch", r: `Chi ${fmtVND(l.a)} cho khoản không có trong kế hoạch`, flag: true };
  if (l.g === "thu") {
    if (l.a >= l.p) return { c: "ok", t: l.a > l.p ? `Hơn ${fmtVND(l.a - l.p)}` : "Đã nhận đủ" };
    if (!past && l.due && day > l.due && !l.a) return { c: "wa", t: "Chưa nhận", r: `Thường nhận trước ngày ${l.due}, đến nay chưa thấy`, flag: true };
    if (past) return { c: "wa", t: `Thiếu ${fmtVND(l.p - l.a)}`, r: `Thu ít hơn kế hoạch ${fmtVND(l.p - l.a)}`, flag: true };
    return { c: "in", t: `Còn ${fmtVND(l.p - l.a)}` };
  }
  if (l.g === "dm") {
    const used = l.p ? l.a / l.p : 0;
    if (l.a > l.p) return { c: "ov", t: `Vượt ${Math.round((used - 1) * 100)}%`, r: `Chi ${fmtVND(l.a)}, vượt kế hoạch ${fmtVND(l.a - l.p)}`, flag: true };
    if (!past && used > pace * 1.3 && used >= 0.4) return { c: "wa", t: "Chi nhanh", r: `Đã dùng ${Math.round(used * 100)}% kế hoạch khi tháng mới qua ${Math.round(pace * 100)}%`, flag: true };
    return { c: "ok", t: past ? (l.a < l.p ? `Dư ${fmtVND(l.p - l.a)}` : "Đúng kế hoạch") : `Còn ${fmtVND(l.p - l.a)}` };
  }
  if (l.a >= l.p) return { c: "ok", t: "Đã xong" };
  if (past) return { c: "ov", t: `Thiếu ${fmtVND(l.p - l.a)}`, r: l.g === "dd" ? `Mới chuyển ${fmtVND(l.a)} / ${fmtVND(l.p)} vào tiết kiệm` : `Chưa thực hiện đủ, còn ${fmtVND(l.p - l.a)}`, flag: true };
  if (l.due && l.due >= day && l.due - day <= 7) return { c: "wa", t: `Hạn ngày ${l.due}`, r: `Còn ${l.due - day} ngày đến hạn, chưa thực hiện`, flag: l.g !== "dd" };
  if (l.due && l.due < day) return { c: "ov", t: "Quá hạn", r: `Đã qua ngày ${l.due} mà chưa thực hiện`, flag: true };
  return { c: "in", t: l.due ? `Hạn ngày ${l.due}` : "Chưa đến lúc" };
}

const PLAN_GROUPS = [["thu", "Thu"], ["the", "Thanh toán thẻ tín dụng"], ["dd", "Để dành"], ["dk", "Định kỳ"], ["dm", "Chi tiêu theo danh mục"]];
const STATUS_COLOR = { ok: COLORS.accent, wa: COLORS.warn, ov: COLORS.expense, in: COLORS.textSecondary };

function PlanStatus({ j }) {
  return <span className="sans" style={{ fontSize: 11, padding: "1px 6px", borderRadius: 5, border: "1px solid " + STATUS_COLOR[j.c], color: STATUS_COLOR[j.c], whiteSpace: "nowrap", flexShrink: 0 }}>{j.t}</span>;
}

function PlanVsActual({ txs, accounts, recurring, offset }) {
  const today = new Date();
  const target = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  const monthKey = ymKey(target.getFullYear(), target.getMonth());
  const start = toISODate(target);
  const end = toISODate(new Date(target.getFullYear(), target.getMonth() + 1, 0));
  const days = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const day = offset < 0 ? days : today.getDate();
  const [row, setRow] = useState(null);
  const [def, setDef] = useState(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoaded(false);
    supabase.from("cashflow_plans").select("month, data").in("month", [monthKey, "default"]).then(({ data, error }) => {
      if (!alive) return;
      if (error) console.error("cashflow_plans:", error);
      setRow(data?.find((r) => r.month === monthKey)?.data || null);
      setDef(data?.find((r) => r.month === "default")?.data?.saving ?? null);
      setLoaded(true);
    });
    return () => { alive = false; };
  }, [monthKey]);

  const view = useMemo(() => {
    if (!loaded) return null;
    const plan = { ...PLAN_EMPTY, ...(row || {}) };
    const fromSnapshot = !!plan.snapshot?.lines?.length;
    const lines = fromSnapshot
      ? plan.snapshot.lines.map((l) => ({ ...l }))
      : buildPlanLines(computePlanCalc({ txs, accounts, recurring, basisKey: plan.basis, defaultSaving: def, offset }), plan);

    const accById = Object.fromEntries(accounts.map((a) => [a.id, a]));
    const isCredit = (id) => accById[id]?.type === "credit";
    const savingIds = new Set(accounts.filter((a) => a.type === "savings").map((a) => a.id));
    const inM = txs.filter((t) => t.date >= start && t.date <= end);
    const txById = Object.fromEntries(txs.map((t) => [t.id, t]));
    const sum = (list) => list.reduce((s, t) => s + Number(t.amount), 0);
    // Chi theo danh mục (ngoài thẻ tín dụng, không tính định kỳ), đã trừ hoàn tiền trong tháng
    const catActual = {};
    inM.forEach((t) => { if (t.type === "expense" && !t.recurringId && !isCredit(t.accountId)) catActual[t.category || "Khác"] = (catActual[t.category || "Khác"] || 0) + Number(t.amount); });
    inM.forEach((t) => {
      if (t.type !== "income" || !t.refundForTxId) return;
      const o = txById[t.refundForTxId];
      if (o && o.type === "expense" && !o.recurringId && !isCredit(o.accountId) && catActual[o.category || "Khác"] != null) catActual[o.category || "Khác"] = Math.max(0, catActual[o.category || "Khác"] - Number(t.amount));
    });
    const actualOf = (l) => {
      if (l.manual) return null;
      if (l.key === "salary") return sum(inM.filter((t) => t.type === "income" && !t.refundForTxId && isSalaryCat(t.category) && !isCredit(t.accountId)));
      if (l.key === "other") return sum(inM.filter((t) => t.type === "income" && !t.refundForTxId && !isSalaryCat(t.category) && !isCredit(t.accountId)));
      if (l.g === "the") return sum(inM.filter((t) => (t.type === "transfer" && t.toAccountId === l.key) || (t.type === "income" && t.accountId === l.key && !t.refundForTxId)));
      if (l.key === "saving") return sum(inM.filter((t) => t.type === "transfer" && savingIds.has(t.toAccountId)));
      if (l.g === "dk") return sum(inM.filter((t) => t.recurringId === l.key && t.type === "expense"));
      if (l.g === "dm") return catActual[l.key] || 0;
      return 0;
    };
    lines.forEach((l) => { l.a = actualOf(l); });
    // Khoản chi thực tế không có trong kế hoạch
    const planned = new Set(lines.filter((l) => l.g === "dm").map((l) => l.key));
    Object.entries(catActual).forEach(([c, v]) => { if (v > 0 && !planned.has(c)) lines.push({ g: "dm", key: c, n: c, p: 0, a: v }); });
    const plannedRec = new Set(lines.filter((l) => l.g === "dk").map((l) => l.key));
    const recName = Object.fromEntries(recurring.map((r) => [r.id, r.name]));
    const recActual = {};
    inM.forEach((t) => { if (t.type === "expense" && t.recurringId && !isCredit(t.accountId) && !plannedRec.has(t.recurringId)) recActual[t.recurringId] = (recActual[t.recurringId] || 0) + Number(t.amount); });
    Object.entries(recActual).forEach(([id, v]) => lines.push({ g: "dk", key: id, n: recName[id] || "Khoản định kỳ", p: 0, a: v }));

    const J = lines.map((l) => ({ l, j: judgePlanLine(l, day, days) }));
    const tot = (pred, k) => lines.filter(pred).reduce((s, l) => s + (l[k] || 0), 0);
    const isThu = (l) => l.g === "thu";
    const thuP = tot(isThu, "p"), chiP = tot((l) => !isThu(l), "p");
    const thuA = tot(isThu, "a"), chiA = tot((l) => !isThu(l), "a");
    const past = day >= days;
    const forecast = lines.reduce((s, l) => { const v = l.a == null ? l.p : past ? l.a : Math.max(l.a, l.p); return s + (isThu(l) ? v : -v); }, 0);
    // Quẹt thẻ tín dụng trong tháng (đã trừ hoàn tiền về thẻ): chỉ để xem, không cộng vào dòng tiền tháng này
    const swiped = accounts.filter((a) => a.type === "credit").map((a) => {
      const list = inM.filter((t) => t.accountId === a.id && t.type === "expense");
      const back = sum(inM.filter((t) => t.accountId === a.id && t.type === "income" && t.refundForTxId));
      const dues = [...new Set(list.map((t) => toISODate(getCashFlowDate(t, a))))].sort();
      return { id: a.id, n: a.name, cnt: list.length, a: Math.max(0, sum(list) - back), dues };
    }).filter((c) => c.cnt > 0);
    return { J, flags: J.filter((x) => x.j.flag), thuP, chiP, thuA, chiA, forecast, past, fromSnapshot, savedAt: plan.snapshot?.savedAt, swiped };
  }, [loaded, row, def, txs, accounts, recurring, offset, start, end, day, days]);

  if (!view) return <p className="sans text-xs" style={{ color: COLORS.textSecondary }}>Đang tải kế hoạch…</p>;
  const label = `${pad(target.getMonth() + 1)}/${target.getFullYear()}`;
  const pace = Math.round((day / days) * 100);
  const money = (v) => <span className="mono">{fmtVND(v)}</span>;
  const kpi = (t, v) => (
    <div className="rounded-lg p-2.5" style={{ background: COLORS.surface2 }}>
      <p className="sans" style={{ fontSize: 11, color: COLORS.textSecondary }}>{t}</p>
      <p className="mono text-sm" style={{ color: v >= 0 ? COLORS.accent : COLORS.expense, fontWeight: 700 }}>{fmtVND(v)}</p>
    </div>
  );
  return (
    <div className="space-y-3">
      <div className="rounded-xl p-4 space-y-3" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border }}>
        <div className="flex justify-between items-baseline">
          <p style={{ fontSize: 17, fontWeight: 600 }}>{view.past ? `Kết quả tháng ${label}` : `Tháng ${label} · ngày ${day}/${days}`}</p>
          <p className="sans text-xs" style={{ color: COLORS.textSecondary }}>{view.past ? "đã kết thúc" : `đã qua ${pace}% tháng`}</p>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {kpi("Kế hoạch dư", view.thuP - view.chiP)}
          {kpi(view.past ? "Thực tế dư" : "Đến nay", view.thuA - view.chiA)}
          {kpi(view.past ? "Chênh lệch" : "Dự báo cuối tháng", view.past ? view.thuA - view.chiA - (view.thuP - view.chiP) : view.forecast)}
        </div>
        <div className="flex justify-between sans text-xs" style={{ color: COLORS.textSecondary }}>
          <span>Thu {money(view.thuA)} / {money(view.thuP)}</span>
          <span>Chi {money(view.chiA)} / {money(view.chiP)}</span>
        </div>
        <p className="sans" style={{ fontSize: 11, color: view.fromSnapshot ? COLORS.textMuted : COLORS.warn, lineHeight: 1.5 }}>
          {view.fromSnapshot
            ? `So với kế hoạch đã lưu ngày ${fmtDate(view.savedAt.slice(0, 10))}.`
            : "Tháng này chưa có bản kế hoạch đã lưu, nên kế hoạch được ước tính lại theo dữ liệu các tháng trước. Từ tháng sau, kế hoạch bạn lập sẽ được lưu lại để so."}
        </p>
      </div>

      {view.flags.length > 0 && (
        <div className="rounded-xl p-4 space-y-2" style={{ background: COLORS.surface, border: "1px solid " + COLORS.warn }}>
          <p className="sans text-sm" style={{ color: COLORS.warn, fontWeight: 700 }}>Cần xem lại ({view.flags.length})</p>
          {view.flags.map(({ l, j }) => (
            <div key={l.g + l.key} className="flex justify-between items-start gap-2">
              <div className="min-w-0">
                <p className="sans text-sm" style={{ fontWeight: 600 }}>{l.n}</p>
                <p className="sans" style={{ fontSize: 11, color: COLORS.textSecondary }}>{j.r}</p>
                {l.note && <p className="sans" style={{ fontSize: 11, color: COLORS.cream }}>Ghi chú: {l.note}</p>}
              </div>
              <PlanStatus j={j} />
            </div>
          ))}
        </div>
      )}

      <div className="rounded-xl p-4" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border }}>
        {PLAN_GROUPS.map(([g, title]) => {
          const ls = view.J.filter((x) => x.l.g === g);
          if (!ls.length) return null;
          return (
            <div key={g}>
              <p className="sans text-xs pt-3" style={{ color: COLORS.textSecondary, fontWeight: 600 }}>{title}</p>
              {ls.map(({ l, j }) => {
                const pctBar = l.a == null ? 0 : l.p ? Math.min(100, (l.a / l.p) * 100) : 100;
                const col = j.c === "ov" ? COLORS.expense : j.c === "wa" ? COLORS.warn : g === "thu" ? COLORS.accent : COLORS.transfer;
                return (
                  <div key={g + l.key} className="py-2.5" style={{ borderBottom: "1px dashed " + COLORS.border }}>
                    <div className="flex justify-between items-start gap-2">
                      <div className="min-w-0">
                        <p className="sans text-sm">{l.n}</p>
                        {l.sub && <p className="sans" style={{ fontSize: 11, color: COLORS.textSecondary }}>{l.sub}</p>}
                        {l.note && <p className="sans" style={{ fontSize: 11, color: COLORS.cream }}>Ghi chú: {l.note}</p>}
                      </div>
                      <PlanStatus j={j} />
                    </div>
                    {l.a != null && (
                      <div aria-hidden="true" style={{ position: "relative", height: 8, borderRadius: 999, background: COLORS.surface2, marginTop: 6 }}>
                        <div style={{ width: pctBar + "%", height: "100%", borderRadius: 999, background: col }} />
                        {!view.past && g === "dm" && <div style={{ position: "absolute", top: -3, bottom: -3, left: pace + "%", width: 2, background: COLORS.cream, opacity: 0.8 }} />}
                      </div>
                    )}
                    <div className="flex justify-between sans mt-1" style={{ fontSize: 11, color: COLORS.textSecondary }}>
                      <span>Thực tế {l.a == null ? "—" : money(l.a)}</span>
                      <span>Kế hoạch {money(l.p)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
        {!view.past && <p className="sans pt-2" style={{ fontSize: 11, color: COLORS.textSecondary }}>Vạch dọc trên thanh chi tiêu là mức “đúng nhịp” theo số ngày đã qua trong tháng.</p>}
      </div>

      {view.swiped.length > 0 && (
        <div className="rounded-xl p-4 space-y-2" style={{ background: COLORS.surface, border: "1px dashed " + COLORS.border }}>
          <div className="flex justify-between items-baseline">
            <p className="sans text-sm" style={{ fontWeight: 600 }}>{view.past ? "Quẹt thẻ trong tháng" : "Đã quẹt thẻ tháng này"}</p>
            <p className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>chỉ để xem</p>
          </div>
          {view.swiped.map((c) => (
            <div key={c.id} className="flex justify-between items-start gap-2">
              <div className="min-w-0">
                <p className="sans text-sm">{c.n}</p>
                <p className="sans" style={{ fontSize: 11, color: COLORS.textSecondary }}>
                  {c.cnt} giao dịch · sẽ trả ngày {c.dues.map((d) => fmtDate(d).slice(0, 5)).join(", ")}
                </p>
              </div>
              <span className="mono text-sm">{fmtVND(c.a)}</span>
            </div>
          ))}
          <p className="sans" style={{ fontSize: 11, color: COLORS.textMuted, lineHeight: 1.5 }}>
            Không cộng vào các số ở trên: tiền chỉ ra khỏi tài khoản khi trả thẻ, nên khoản này được tính vào kế hoạch tháng trả.
          </p>
        </div>
      )}
    </div>
  );
}

// Kế hoạch tháng: chọn tháng trước / tháng này (so với thực hiện) / tháng sau (lập kế hoạch)
const SET_SCREENS = {
  mem: { t: "Thành viên", d: "Người được gán cho từng khoản thu chi, để xem báo cáo theo thành viên." },
  cat: { t: "Danh mục", d: "Dùng khi nhập giao dịch. Đổi tên ở đây thì các giao dịch cũ đổi theo." },
  ven: { t: "Nhà cung cấp (NCC)", d: "Nơi mua thường dùng, hiện thành nút chọn nhanh khi nhập hóa đơn." },
  acc: { t: "Tài khoản", d: "Ngân hàng, thẻ tín dụng, tiền mặt, tiết kiệm. Số dư đầu kỳ là số dư lúc bắt đầu dùng app." },
  bud: { t: "Ngân sách tháng", d: "Hạn mức chi mỗi tháng theo danh mục, hiện ở tab Ngân sách." },
  rec: { t: "Khoản định kỳ", d: "Các khoản lặp lại như hóa đơn, trả góp. Ghi nhận ở tab Định kỳ." },
  close: { t: "Chốt số liệu cuối năm", d: "" },
  trash: { t: "Giao dịch đã xóa", d: "" },
};

function setRows(items) {
  if (!items.length) return <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Chưa có mục nào.</p>;
  return items.map((it, i) => (
    <div key={it.key} className="flex items-center gap-2" style={{ minHeight: 48, padding: "4px 0", borderTop: i ? "1px dashed " + COLORS.border : "none" }}>
      <span className="flex-1 min-w-0 sans text-sm" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.label}</span>
      <button type="button" onClick={it.onEdit} className="sans text-xs px-2" style={{ minHeight: 36, color: COLORS.textSecondary }}>Sửa tên</button>
      <button type="button" onClick={it.onRemove} className="sans text-xs px-2" style={{ minHeight: 36, color: COLORS.expense }}>Xóa</button>
    </div>
  ));
}

function CashflowPlanSection({ txs, accounts, recurring }) {
  const [offset, setOffset] = useState(0);
  const today = new Date();
  const opts = [-1, 0, 1].map((o) => {
    const d = new Date(today.getFullYear(), today.getMonth() + o, 1);
    return { o, l: d.getFullYear() === today.getFullYear() ? `Tháng ${d.getMonth() + 1}` : `Tháng ${d.getMonth() + 1}/${d.getFullYear()}`, d: o < 0 ? "đã qua" : o === 0 ? "tháng này" : "tháng sau" };
  });
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">
        {opts.map((x) => (
          <button key={x.o} type="button" onClick={() => setOffset(x.o)} aria-pressed={offset === x.o} className="sans rounded-lg"
            style={{ minHeight: 52, lineHeight: 1.25, fontSize: 13, fontWeight: 600, border: "1px solid " + (offset === x.o ? COLORS.cream : COLORS.border), background: offset === x.o ? COLORS.surface2 : "transparent", color: offset === x.o ? COLORS.cream : COLORS.textSecondary }}>
            {x.l}<br /><span style={{ fontSize: 11, fontWeight: 400, color: offset === x.o ? COLORS.cream : COLORS.textMuted }}>{x.d}</span>
          </button>
        ))}
      </div>
      {offset === 1
        ? <CashflowPlanCard txs={txs} accounts={accounts} recurring={recurring} />
        : <PlanVsActual key={offset} txs={txs} accounts={accounts} recurring={recurring} offset={offset} />}
    </div>
  );
}

function CashflowPlanCard({ txs, accounts, recurring }) {
  const today = new Date();
  const todayStr = toISODate(today);
  const planY = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  const planKey = ymKey(planY.getFullYear(), planY.getMonth());
  const planStart = toISODate(planY);
  const planEnd = toISODate(new Date(planY.getFullYear(), planY.getMonth() + 1, 0));
  const inPlan = (d) => { const s = toISODate(d); return s >= planStart && s <= planEnd; };

  const [plan, setPlan] = useState(PLAN_EMPTY);
  const [defaultSaving, setDefaultSaving] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [visaOpen, setVisaOpen] = useState({});
  const saveTimer = useRef(null);

  // Tải kế hoạch đã lưu
  useEffect(() => {
    let alive = true;
    supabase.from("cashflow_plans").select("month, data").in("month", [planKey, "default"]).then(({ data, error }) => {
      if (!alive) return;
      if (error) { console.error("cashflow_plans:", error); setSaveError("Chưa lưu được tuỳ chỉnh (thiếu bảng cashflow_plans trên Supabase)."); }
      const row = data?.find((r) => r.month === planKey);
      const def = data?.find((r) => r.month === "default");
      if (row?.data) setPlan({ ...PLAN_EMPTY, ...row.data });
      if (def?.data?.saving != null) setDefaultSaving(def.data.saving);
      setLoaded(true);
    });
    return () => { alive = false; };
  }, [planKey]);

  function persist(nextPlan, nextDefaultSaving) {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      const rows = [{ month: planKey, data: nextPlan, updated_at: new Date().toISOString() }];
      if (nextDefaultSaving !== undefined) rows.push({ month: "default", data: { saving: nextDefaultSaving }, updated_at: new Date().toISOString() });
      const { error } = await supabase.from("cashflow_plans").upsert(rows, { onConflict: "user_id,month" });
      if (error) { console.error("cashflow_plans save:", error); setSaveError("Không lưu được tuỳ chỉnh: " + error.message); }
      else setSaveError("");
    }, 600);
  }
  function updatePlan(patch, nextDefaultSaving) {
    setPlan((p) => {
      const next = { ...p, ...patch };
      persist(next, nextDefaultSaving);
      return next;
    });
    if (nextDefaultSaving !== undefined) setDefaultSaving(nextDefaultSaving);
  }

  const accById = useMemo(() => Object.fromEntries(accounts.map((a) => [a.id, a])), [accounts]);
  const isCredit = (accId) => accById[accId]?.type === "credit";

  const calc = useMemo(
    () => computePlanCalc({ txs, accounts, recurring, basisKey: plan.basis, defaultSaving, offset: 1 }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [txs, accounts, recurring, plan.basis, defaultSaving, todayStr]
  );

  // Lưu bản chốt các dòng kế hoạch, để sang tháng đó so được với thực hiện (số tự động không bị tính lại)
  const planLines = useMemo(() => buildPlanLines(calc, plan), [calc, plan]);
  useEffect(() => {
    if (!loaded) return;
    const same = JSON.stringify(plan.snapshot?.lines || null) === JSON.stringify(planLines);
    if (same) return;
    const t = setTimeout(() => updatePlan({ snapshot: { lines: planLines, savedAt: new Date().toISOString() } }), 1500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, planLines]);

  const salary = plan.salary ?? calc.salaryAuto;
  const other = plan.other ?? calc.otherAuto;
  const saving = plan.saving ?? calc.savingAuto;
  const extraIncTotal = plan.extraInc.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const extraExpTotal = plan.extraExp.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const cardsTotal = calc.cards.reduce((s, c) => s + c.total, 0);
  const recsTotal = calc.recs.filter((r) => !plan.offRecs[r.id]).reduce((s, r) => s + r.amount, 0);
  const catAmtOf = (c) => plan.catAmt?.[c.name] ?? c.amount;
  const catsTotal = calc.cats.filter((c) => !plan.offCats[c.name]).reduce((s, c) => s + catAmtOf(c), 0);
  const thu = salary + other + extraIncTotal;
  const chi = cardsTotal + saving + recsTotal + catsTotal + extraExpTotal;
  const net = thu - chi;
  const pct = thu > 0 ? Math.min(100, (chi / thu) * 100) : 100;
  const planLabel = `${pad(planY.getMonth() + 1)}/${planY.getFullYear()}`;

  function editExtra(kind, id, patch) {
    updatePlan({ [kind]: plan[kind].map((r) => (r.id === id ? { ...r, ...patch } : r)) });
  }
  function addExtra(kind) { updatePlan({ [kind]: [...plan[kind], { id: newRowId(), name: "", amount: "" }] }); }
  function removeExtra(kind, id) { updatePlan({ [kind]: plan[kind].filter((r) => r.id !== id) }); }

  const extraRows = (kind, placeholder) => plan[kind].map((r) => (
    <div key={r.id} style={{ borderBottom: "1px dashed " + COLORS.border }}>
    <div className="flex items-center gap-2 py-2">
      <input value={r.name} onChange={(e) => editExtra(kind, r.id, { name: e.target.value })} placeholder={placeholder} style={{ flex: 1, minWidth: 0 }} />
      <div style={{ width: 120, flexShrink: 0 }}>
        <AmountInput value={r.amount} onChange={(v) => editExtra(kind, r.id, { amount: v })} align="right" />
      </div>
      <button type="button" onClick={() => removeExtra(kind, r.id)} aria-label="Xoá khoản này" className="flex items-center justify-center"
        style={{ width: 32, height: 32, flexShrink: 0, borderRadius: 8, border: "1px solid " + COLORS.border, color: COLORS.textSecondary }}>
        <X size={14} />
      </button>
    </div>
    {kind === "extraExp" && (
      <input value={r.note || ""} onChange={(e) => editExtra(kind, r.id, { note: e.target.value })} placeholder="Ghi chú"
        aria-label="Ghi chú khoản chi" className="mb-2" style={{ fontSize: 14, padding: "7px 10px" }} />
    )}
    </div>
  ));

  const addBtn = (label, kind) => (
    <button type="button" onClick={() => addExtra(kind)} className="sans text-sm w-full mt-2 rounded-lg"
      style={{ minHeight: 44, border: "1px dashed " + COLORS.border, color: COLORS.cream }}>
      + {label}
    </button>
  );

  if (!loaded) return <p className="sans text-xs" style={{ color: COLORS.textSecondary }}>Đang tải kế hoạch…</p>;

  return (
    <div className="rounded-xl p-4 space-y-4" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border }}>
      {/* Tổng quan */}
      <div>
        <p className="sans text-xs" style={{ color: COLORS.textSecondary }}>Kế hoạch dòng tiền tháng {planLabel}</p>
        <p className="mono" style={{ fontSize: 28, fontWeight: 700, color: net >= 0 ? COLORS.accent : COLORS.expense }}>
          {net >= 0 ? "+" : "−"}{Math.round(Math.abs(net)).toLocaleString("vi-VN")} đ
        </p>
        <p className="sans text-xs" style={{ color: COLORS.textSecondary }}>
          {net >= 0 ? "Dư dự kiến sau khi trả thẻ và để dành" : "Thiếu hụt dự kiến, cần cắt giảm hoặc bớt để dành"}
        </p>
      </div>
      <div>
        <div style={{ height: 10, borderRadius: 999, background: COLORS.surface2, overflow: "hidden" }}>
          <div style={{ width: pct.toFixed(1) + "%", height: "100%", background: COLORS.expense }} />
        </div>
        <div className="flex justify-between sans mt-1" style={{ fontSize: 11, color: COLORS.textSecondary }}>
          <span>Chi chiếm {Math.round(pct)}% tổng thu</span>
          <span>Để dành {thu > 0 ? Math.round((saving / thu) * 100) : 0}% thu nhập</span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg p-3" style={{ background: COLORS.surface2 }}>
          <p className="sans" style={{ fontSize: 11, color: COLORS.textSecondary }}>Tổng thu dự kiến</p>
          <p className="mono text-sm" style={{ color: COLORS.accent, fontWeight: 700 }}>{fmtVND(thu)}</p>
        </div>
        <div className="rounded-lg p-3" style={{ background: COLORS.surface2 }}>
          <p className="sans" style={{ fontSize: 11, color: COLORS.textSecondary }}>Tổng chi dự kiến</p>
          <p className="mono text-sm" style={{ color: COLORS.expense, fontWeight: 700 }}>{fmtVND(chi)}</p>
        </div>
      </div>

      {/* Cơ sở ước tính */}
      <div>
        <p className="sans text-xs mb-1.5" style={{ color: COLORS.textSecondary }}>Ước tính chi tiêu và thu khác dựa trên</p>
        <div className="grid grid-cols-3 gap-1.5">
          {Object.entries(calc.BASES).map(([k, b]) => (
            <button key={k} type="button" onClick={() => updatePlan({ basis: k })} className="sans text-xs rounded-lg"
              style={{ minHeight: 40, fontWeight: 600, border: "1px solid " + (calc.basis === k ? COLORS.cream : COLORS.border), background: calc.basis === k ? COLORS.surface2 : "transparent", color: calc.basis === k ? COLORS.cream : COLORS.textSecondary }}>
              {b.label}
            </button>
          ))}
        </div>
        {calc.base.partial && (
          <p className="sans mt-1.5" style={{ fontSize: 11, color: COLORS.warn }}>Tháng {today.getMonth() + 1} mới qua {today.getDate()} ngày, số ước tính có thể thấp hơn thực tế.</p>
        )}
      </div>

      {saveError && <p className="sans" style={{ fontSize: 11, color: COLORS.warn }}>{saveError}</p>}

      <div style={{ height: 1, background: COLORS.border }} />

      {/* THU */}
      <div>
        <div className="flex justify-between items-baseline pb-1">
          <p style={{ fontSize: 17, fontWeight: 600 }}>Thu dự kiến</p>
          <p className="mono text-xs" style={{ color: COLORS.accent }}>{Math.round(thu).toLocaleString("vi-VN")}</p>
        </div>
        <PlanLine name="Lương" sub={plan.salary != null ? "Đã chỉnh tay" : calc.salaryNote}
          right={<PlanAmountCell value={Math.round(salary)} edited={plan.salary != null} onReset={() => updatePlan({ salary: null })} onChange={(v) => updatePlan({ salary: Number(v) || 0 })} />} />
        <PlanLine name="Thu nhập khác" sub={plan.other != null ? "Đã chỉnh tay" : `Theo ${calc.base.label.toLowerCase()}`}
          right={<PlanAmountCell value={Math.round(other)} edited={plan.other != null} onReset={() => updatePlan({ other: null })} onChange={(v) => updatePlan({ other: Number(v) || 0 })} />} />
        {extraRows("extraInc", "Tên khoản thu")}
        {addBtn("Thêm khoản thu", "extraInc")}
      </div>

      <div style={{ height: 1, background: COLORS.border }} />

      {/* CHI */}
      <div>
        <div className="flex justify-between items-baseline pb-1">
          <p style={{ fontSize: 17, fontWeight: 600 }}>Chi dự kiến</p>
          <p className="mono text-xs" style={{ color: COLORS.expense }}>{Math.round(chi).toLocaleString("vi-VN")}</p>
        </div>

        {calc.cards.length > 0 && <PlanGroupTitle>Thanh toán thẻ tín dụng</PlanGroupTitle>}
        {calc.cards.map((c) => {
          const open = !!visaOpen[c.acc.id];
          return (
            <div key={c.acc.id} style={{ borderBottom: "1px dashed " + COLORS.border }}>
              <button type="button" onClick={() => setVisaOpen((s) => ({ ...s, [c.acc.id]: !open }))} className="w-full text-left flex items-center gap-2 py-2.5" style={{ minHeight: 44 }}>
                <div className="flex-1 min-w-0">
                  <p className="sans text-sm" style={{ color: COLORS.textPrimary }}>{c.acc.name}</p>
                  {c.periodStart && <p className="sans" style={{ fontSize: 11, color: COLORS.textSecondary }}>Kỳ sao kê {fmtDM(c.periodStart)} – {fmtDM(c.periodEnd)}, hạn thanh toán {fmtDM(c.due)}</p>}
                  <p className="sans" style={{ fontSize: 11, color: COLORS.textSecondary }}>
                    Đã quẹt {Math.round(c.swiped).toLocaleString("vi-VN")}{c.upcoming.length > 0 && ` + định kỳ sắp ghi ${Math.round(c.upcomingTotal).toLocaleString("vi-VN")}`}
                  </p>
                </div>
                <span className="mono text-sm" style={{ color: COLORS.textPrimary }}>{Math.round(c.total).toLocaleString("vi-VN")}</span>
                <ChevronRight size={16} style={{ color: COLORS.textSecondary, transform: open ? "rotate(90deg)" : "none", transition: "transform .2s", flexShrink: 0 }} />
              </button>
              {open && (
                <div className="rounded-lg p-3 mb-3 space-y-2 sans text-xs" style={{ background: COLORS.surface2 }}>
                  <div className="flex justify-between gap-2">
                    <span>Đã quẹt trong kỳ<br /><span style={{ fontSize: 11, color: COLORS.textSecondary }}>{c.swipedCount} giao dịch, đã trừ hoàn tiền</span></span>
                    <span className="mono">{Math.round(c.swiped).toLocaleString("vi-VN")}</span>
                  </div>
                  {c.upcoming.length > 0 && <p style={{ color: COLORS.textSecondary, fontWeight: 600 }}>Định kỳ sắp ghi trước ngày chốt{c.periodEnd ? " " + fmtDM(c.periodEnd) : ""}</p>}
                  {c.upcoming.map((u) => (
                    <div key={u.key} className="flex justify-between gap-2">
                      <span>{u.name}{u.tag && <span style={{ fontSize: 10, marginLeft: 6, padding: "1px 6px", borderRadius: 999, border: "1px solid " + COLORS.border, color: COLORS.textSecondary }}>{u.tag}</span>}<br /><span style={{ fontSize: 11, color: COLORS.textSecondary }}>Ghi ngày {fmtDM(u.date)}</span></span>
                      <span className="mono">{Math.round(u.amount).toLocaleString("vi-VN")}</span>
                    </div>
                  ))}
                  <div className="flex justify-between gap-2 pt-2" style={{ borderTop: "1px solid " + COLORS.border, fontWeight: 700 }}>
                    <span>Dự kiến phải trả{c.due ? " " + fmtDM(c.due) : ""}</span>
                    <span className="mono">{Math.round(c.total).toLocaleString("vi-VN")}</span>
                  </div>
                  {c.stillOpen && <p style={{ fontSize: 11, color: COLORS.warn }}>Còn tăng nếu quẹt thêm từ nay đến {fmtDM(c.periodEnd)}.</p>}
                </div>
              )}
            </div>
          );
        })}

        <PlanGroupTitle>Để dành</PlanGroupTitle>
        <PlanLine name="Chuyển vào TK tích lũy" sub={plan.saving != null ? "Đã chỉnh tay, dùng làm mặc định cho các tháng sau" : calc.savingNote}
          right={<PlanAmountCell value={Math.round(saving)} edited={plan.saving != null} onReset={() => updatePlan({ saving: null })} onChange={(v) => { const n = Number(v) || 0; updatePlan({ saving: n }, n); }} />} />

        {calc.recs.length > 0 && <PlanGroupTitle>Định kỳ (ngoài thẻ tín dụng)</PlanGroupTitle>}
        {calc.recs.map((r) => {
          const on = !plan.offRecs[r.id];
          return (
            <label key={r.id} className="block">
              <PlanLine name={r.name} sub={r.sub} amount={r.amount} muted={!on} strike={!on}>
                <input type="checkbox" checked={on} onChange={() => updatePlan({ offRecs: { ...plan.offRecs, [r.id]: on } })} style={{ width: 18, height: 18, accentColor: COLORS.accent, flexShrink: 0 }} />
              </PlanLine>
            </label>
          );
        })}

        <PlanGroupTitle>Chi tiêu dự kiến (ngoài thẻ tín dụng)</PlanGroupTitle>
        {calc.cats.length === 0 && <p className="sans text-xs py-2" style={{ color: COLORS.textSecondary }}>Không có chi tiêu ngoài thẻ trong {calc.base.label.toLowerCase()}.</p>}
        {calc.cats.map((c) => {
          const on = !plan.offCats[c.name];
          const fixed = plan.catAmt?.[c.name];
          const note = plan.catNote?.[c.name] || "";
          return (
            <div key={c.name} style={{ borderBottom: "1px dashed " + COLORS.border }}>
              <div className="flex items-center gap-2 py-2.5" style={{ minHeight: 44 }}>
                <input type="checkbox" checked={on} aria-label={"Tính " + c.name + " vào kế hoạch"}
                  onChange={() => updatePlan({ offCats: { ...plan.offCats, [c.name]: on } })}
                  style={{ width: 18, height: 18, accentColor: COLORS.accent, flexShrink: 0 }} />
                <div className="flex-1 min-w-0">
                  <p className="sans text-sm" style={{ color: on ? COLORS.textPrimary : COLORS.textSecondary }}>{c.name}</p>
                  <p className="sans" style={{ fontSize: 11, color: COLORS.textSecondary }}>
                    {!on ? "Không tính vào kế hoạch" : fixed != null ? `Đã chốt tay · tự động ${Math.round(c.amount).toLocaleString("vi-VN")}` : `Theo ${calc.base.label.toLowerCase()}`}
                  </p>
                </div>
                {on ? (
                  <PlanAmountCell value={Math.round(fixed ?? c.amount)} edited={fixed != null}
                    onReset={() => { const next = { ...(plan.catAmt || {}) }; delete next[c.name]; updatePlan({ catAmt: next }); }}
                    onChange={(v) => updatePlan({ catAmt: { ...(plan.catAmt || {}), [c.name]: Number(v) || 0 } })} />
                ) : (
                  <span className="mono text-sm" style={{ color: COLORS.textSecondary, textDecoration: "line-through", flexShrink: 0 }}>{Math.round(c.amount).toLocaleString("vi-VN")}</span>
                )}
              </div>
              {on && (
                <input value={note} onChange={(e) => updatePlan({ catNote: { ...(plan.catNote || {}), [c.name]: e.target.value } })}
                  placeholder="Ghi chú (VD: tháng này có tiệc cưới)" aria-label={"Ghi chú cho " + c.name}
                  className="mb-2.5" style={{ fontSize: 14, padding: "7px 10px" }} />
              )}
            </div>
          );
        })}
        {extraRows("extraExp", "Tên khoản chi")}
        {addBtn("Thêm khoản chi dự kiến", "extraExp")}
        <p className="sans pt-2" style={{ fontSize: 11, color: COLORS.textSecondary, lineHeight: 1.5 }}>
          Khoản quẹt thẻ trong tháng {planY.getMonth() + 1} sẽ nằm trong hoá đơn trả ở tháng sau nữa, nên không tính ở đây.
        </p>
      </div>

      <button type="button" onClick={() => updatePlan({ ...PLAN_EMPTY, basis: plan.basis, snapshot: plan.snapshot, catNote: plan.catNote || {} })} className="sans text-sm w-full rounded-lg"
        style={{ minHeight: 44, border: "1px solid " + COLORS.border, color: COLORS.textSecondary }}>
        Khôi phục số tự động
      </button>
    </div>
  );
}

// Supabase chỉ trả tối đa 1000 dòng mỗi lần gọi. Không chia trang thì khi có hơn 1000 giao dịch,
// các giao dịch CŨ NHẤT bị bỏ sót và số dư mọi tài khoản bị lệch mà không báo lỗi.
async function fetchAllRows(table, orderCol, { activeOnly = false } = {}) {
  const PAGE = 1000;
  let all = [];
  let filterDeleted = activeOnly;
  for (let offset = 0; ; offset += PAGE) {
    let q = supabase.from(table).select("*");
    if (filterDeleted) q = q.eq("is_deleted", false); // xóa mềm: bỏ qua giao dịch đã xóa
    const { data, error } = await q
      .order(orderCol, { ascending: false })
      .order("id", { ascending: true }) // thứ tự cố định để các trang không trùng / sót dòng
      .range(offset, offset + PAGE - 1);
    if (error) {
      // Database chưa có cột is_deleted (chưa chạy migration xóa mềm) → tải lại từ đầu, không lọc
      if (filterDeleted && /is_deleted/.test(error.message || "")) {
        console.warn("Chưa có cột is_deleted, tải giao dịch không lọc xóa mềm");
        filterDeleted = false; all = []; offset = -PAGE; continue;
      }
      console.error(table, error);
      return { data: null, error }; // thiếu 1 trang là số dư sai, nên không dùng dữ liệu dở dang
    }
    all = all.concat(data || []);
    if (!data || data.length < PAGE) return { data: all, error: null };
  }
}

// Số dư đầu kỳ đã tính dấu (tài khoản phải trả tính âm), giống hàm account_balances_as_of trong DB
const signedOpening = (a) => (a.type === "payable" ? -(a.openingBalance || 0) : (a.openingBalance || 0));

export default function App() {
  const [session, setSession] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [loadingData, setLoadingData] = useState(true);
  const [accounts, setAccounts] = useState([]);
  const [members, setMembers] = useState([]);
  const [entryOpen, setEntryOpen] = useState(false);
  const [expenseCats, setExpenseCats] = useState([]);
  const [incomeCats, setIncomeCats] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [rawTxs, setTxs] = useState([]);
  const txs = useMemo(() => enrichTxs(rawTxs), [rawTxs]); // kèm ngày hạch toán / tháng chi phí đã tính
  const [postingReady, setPostingReady] = useState(true); // false = DB chưa chạy migration ngày hạch toán
  const [recurring, setRecurring] = useState([]);
  const [budgets, setBudgets] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [editingGroupId, setEditingGroupId] = useState(null);
  const [originalSplitIds, setOriginalSplitIds] = useState([]);
  const [editingAccId, setEditingAccId] = useState(null);
  const [editingBudgetCat, setEditingBudgetCat] = useState(null);
  const [detailTx, setDetailTx] = useState(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [toast, setToast] = useState("");
  const [closings, setClosings] = useState(null);         // biên bản chốt; null = chưa tải
  const [closingYear, setClosingYear] = useState(new Date().getFullYear() - 1);
  const [closingBusy, setClosingBusy] = useState(false);
  const [trash, setTrash] = useState(null); // null = chưa tải
  const [trashLoading, setTrashLoading] = useState(false);
  const [newAcc, setNewAcc] = useState({ name: "", type: "debit", statementDay: 15, dueDay: 5, dueMonthOffset: 1, includeNetWorth: true, openingBalance: "", creditLimit: "" });

  const [tab, setTab] = useState("nhap");
  const [entryType, setEntryType] = useState("expense");
  const [txPeriod, setTxPeriod] = useState("month");
  const [recArchiveOpen, setRecArchiveOpen] = useState(false); // tab Định kỳ: nhóm Đã hoàn thành & tạm dừng
  const [trendSelMonth, setTrendSelMonth] = useState(null);   // Xu hướng: tháng đang chọn (key YYYY-MM)
  const [budgetView, setBudgetView] = useState("hanmuc"); // tab Ngân sách: "hanmuc" | "kehoach"
  const [setScreen, setSetScreen] = useState(null);       // Cài đặt: null = danh mục chính, còn lại = màn con
  const [accFormOpen, setAccFormOpen] = useState(false);
  const [recFormOpen, setRecFormOpen] = useState(false);
  // Tab Nhập › Chọn ngày: chỉ nhập 1 ô (ô kia trống) = xem đúng 1 ngày
  const [dateFrom, setDateFrom] = useState(firstDayThisMonth());
  const [dateTo, setDateTo] = useState(todayISO());
  const [reportView, setReportView] = useState("danhmuc");
  const [trendFilters, setTrendFilters] = useState({ category: [], vendor: [], account: [], member: [] });

  function toggleTrendFilter(group, value) {
  setTrendFilters((f) => {
    const cur = f[group];
    const next = cur.includes(value) ? cur.filter((v) => v !== value) : [...cur, value];
    return { ...f, [group]: next };
  });
  }
  const [reconcileAccId, setReconcileAccId] = useState("");
  const [selectedExpenseCat, setSelectedExpenseCat] = useState(null);
  const [selectedIncomeCat, setSelectedIncomeCat] = useState(null);
  const [dateBasis, setDateBasis] = useState("phatsinh");
  const [reportFrom, setReportFrom] = useState(firstDayThisMonth());
  const [reportTo, setReportTo] = useState(lastDayNextMonth());
  const [stmtRows, setStmtRows] = useState([]);
  const [returnToReconcile, setReturnToReconcile] = useState(false); // lưu xong GD tạo từ sao kê thì quay lại màn đối chiếu
  useEffect(() => { if (!entryOpen) setReturnToReconcile(false); }, [entryOpen]);
  const [stmtBank, setStmtBank] = useState(null);
  const [stmtFileName, setStmtFileName] = useState("");
  const [stmtLoading, setStmtLoading] = useState(false);
  const [stmtError, setStmtError] = useState("");
  const [stmtDismissed, setStmtDismissed] = useState(new Set());
  const [stmtNeedsPassword, setStmtNeedsPassword] = useState(false);
  const [stmtPasswordInput, setStmtPasswordInput] = useState("");
  const [stmtPendingFile, setStmtPendingFile] = useState(null);
  const stmtFileRef = useRef(null);

  function shiftReportMonth(delta) {
    const base = new Date(reportFrom + "T00:00:00");
    const target = new Date(base.getFullYear(), base.getMonth() + delta, 1);
    const { from, to } = monthRangeFromDate(target);
    setReportFrom(from);
    setReportTo(to);
  }
    const accById = (id) => accounts.find((a) => a.id === id);

  // Nhãn "cho <giao dịch gốc>" của các khoản hoàn tiền nằm trong nhóm gộp
  function refundLabelsFor(items) {
    const out = {};
    items.forEach((t) => {
      if (t.type !== "income" || !t.refundForTxId) return;
      const o = txs.find((x) => x.id === t.refundForTxId);
      out[t.id] = o ? `${o.note || o.vendor || o.category} (${fmtDate(o.date)})` : "giao dịch đã xóa";
    });
    return out;
  }

  // Nhãn dòng con + tài khoản chính của nhóm gộp
  function decorateGroup(g) {
    g.refundLabels = refundLabelsFor(g.items);
    const tl = {};
    g.items.forEach((t) => {
      if (t.type === "transfer") tl[t.id] = `${accById(t.accountId)?.name || "?"} → ${accById(t.toAccountId)?.name || "?"}`;
    });
    g.transferLabels = tl;
    if (g.items.some((t) => t.type === "transfer")) {
      const anchor = groupAnchor(g.items);
      const acc = accById(anchor);
      g.accountId = anchor; g.accName = acc?.name; g.accType = acc?.type; g.type = "transfer";
    }
    return g;
  }

  // Ứng viên giao dịch chi để gắn hoàn tiền (dùng cho từng khoản trong nhóm gộp)
  function findRefundCandidates(query) {
    const q = (query || "").trim().toLowerCase();
    if (!q) return [];
    const qDigits = q.replace(/[^\d]/g, "");
    return txs
      .filter((t) => t.type === "expense")
      .filter((t) => {
        const matchAmount = qDigits && String(t.amount).includes(qDigits);
        const matchText = [t.note, t.category, t.vendor, t.member].some((f) => (f || "").toLowerCase().includes(q));
        return matchText || matchAmount;
      })
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 8);
  }

  // Số còn hoàn được của 1 giao dịch chi (không tính các khoản của nhóm đang sửa)
  function refundableLeft(orig) {
    const already = txs
      .filter((t) => t.type === "income" && t.refundForTxId === orig.id && !originalSplitIds.includes(t.id))
      .reduce((s, t) => s + t.amount, 0);
    return Math.max(0, orig.amount - already);
  }

  function groupSplitTxs(list) {
    const seen = new Map();
    const merged = [];
    list.forEach((t) => {
      if (!t.splitGroupId) { merged.push(t); return; }
      if (seen.has(t.splitGroupId)) {
        seen.get(t.splitGroupId).items.push(t);
      } else {
        const acc = accById(t.accountId);
        const g = { isGroup: true, id: t.splitGroupId, type: t.type, accountId: t.accountId, accName: acc?.name, accType: acc?.type, vendor: t.vendor, note: t.note, items: [t] };
        seen.set(t.splitGroupId, g);
        merged.push(g);
      }
    });
    merged.forEach((g) => { if (g.isGroup) decorateGroup(g); });
    return merged;
  }

  const [form, setForm] = useState({
    date: todayISO(), amount: "", category: "", member: "",
    accountId: "", vendor: "", note: "", fromAccountId: "", toAccountId: "",
    postingDate: "", costMonth: "", postingOpen: false,
    });
  const [isSplitEntry, setIsSplitEntry] = useState(false);
  const [transferDir, setTransferDir] = useState("out"); // chuyển khoản gộp: "out" = chuyển đi từ 1 TK, "in" = nhận vào 1 TK
  const [splitLines, setSplitLines] = useState([{ id: "l0", category: "", member: "", amount: "", note: "" }]);
  const [isRefundEntry, setIsRefundEntry] = useState(false);
  const [refundForTxId, setRefundForTxId] = useState(null);
  const [refundSearchQuery, setRefundSearchQuery] = useState("");
  const [newCatType, setNewCatType] = useState("expense");
  const [newCatName, setNewCatName] = useState("");
  const [newVendorName, setNewVendorName] = useState("");
  const [newMemberName, setNewMemberName] = useState("");
  const [newRecurring, setNewRecurring] = useState({ name: "", amount: "", category: "", member: "", accountId: "", startDate: todayISO(), repeatValue: 1, repeatUnit: "month", cycleCount: "", principal: "", isInstallment: false, isSplit: false, splitLines: [] });
  const [editingRecurringId, setEditingRecurringId] = useState(null);
  const [newBudget, setNewBudget] = useState({ category: "", limit: "" });
  
useEffect(() => {
  supabase.auth.getSession().then(({ data: { session } }) => {
    setSession(session);
    setCheckingAuth(false);
  });
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    setSession(session);
  });
  return () => subscription.unsubscribe();
}, []);

// Tự tính số tiền mỗi kỳ = nguyên giá / số chu kỳ
useEffect(() => {
  if (newRecurring.isInstallment && newRecurring.principal && Number(newRecurring.cycleCount) > 0) {
    const per = Math.round(Number(newRecurring.principal) / Number(newRecurring.cycleCount));
    setNewRecurring((r) => ({ ...r, amount: String(per) }));
  }
}, [newRecurring.isInstallment, newRecurring.principal, newRecurring.cycleCount]);

const autoRecurringRanRef = useRef(false);

useEffect(() => {
  if (loadingData || autoRecurringRanRef.current) return;
  if (recurring.length === 0 || accounts.length === 0) return;
  autoRecurringRanRef.current = true; // chỉ chạy 1 lần/phiên

  (async () => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    let loggedCount = 0;

    for (const r of recurring) {
      if (r.isActive === false) continue; 
      const acc = accounts.find((a) => a.id === r.accountId);
      const expected = dueCountUpTo(r, acc, today);
      let done = r.doneCount;

      while (done < expected) {
        const occDate = occurrenceDate(r, acc, done);
        const iso = `${occDate.getFullYear()}-${pad(occDate.getMonth() + 1)}-${pad(occDate.getDate())}`;
        const ok = await logRecurring(r, iso, done);   // truyền rõ occurrenceIndex = done
        if (!ok) break;
        done++;
        loggedCount++;
      }
    }
    if (loggedCount > 0) showToast(`Đã tự động ghi nhận ${loggedCount} khoản định kỳ`);
  })();
}, [loadingData, recurring, accounts]);

useEffect(() => {
  if (!session) return;
  Promise.all([
    fetchAllRows("transactions", "date", { activeOnly: true }),
    supabase.from("accounts").select("*").order("created_at"),
    supabase.from("categories").select("*"),
    supabase.from("members").select("*"),
    supabase.from("vendors").select("*"),
    supabase.from("recurring_items").select("*"),
    supabase.from("budgets").select("*"),
  ]).then(([tx, acc, cat, mem, ven, rec, bud]) => {
    if (tx.data) {
      setTxs(tx.data.map(txFromDb));
      setPostingReady(tx.data.length === 0 || "posting_date" in tx.data[0]);
    }
    if (tx.error) showToast("Không tải đủ giao dịch, số dư có thể sai. Hãy tải lại app.");
    if (acc.data) setAccounts(acc.data.map(accFromDb));
    if (cat.data) {
      setExpenseCats(cat.data.filter((c) => c.type === "expense").map((c) => c.name));
      setIncomeCats(cat.data.filter((c) => c.type === "income").map((c) => c.name));
    }
    if (mem.data) setMembers(mem.data.map((m) => m.name));
    if (ven.data) setVendors(ven.data.map((v) => v.name));
    if (rec.data) setRecurring(rec.data.map(recFromDb));
    if (bud.data) setBudgets(bud.data.map((b) => ({ category: b.category, limit: b.monthly_limit, id: b.id })));
    setLoadingData(false);
  });
}, [session]);

// Rời tab Cài đặt thì lần sau mở lại ở danh mục chính
useEffect(() => {
  if (tab !== "caidat") { setSetScreen(null); setAccFormOpen(false); setRecFormOpen(false); }
}, [tab]);

useEffect(() => {
  if (accounts.length && !form.accountId) {
    setForm((f) => ({ ...f, accountId: accounts[0].id, fromAccountId: accounts[0].id, toAccountId: accounts[1]?.id || accounts[0].id }));
  }
  if (accounts.length && !newRecurring.accountId) {
    setNewRecurring((r) => ({ ...r, accountId: accounts[0].id }));
  }
}, [accounts]);

useEffect(() => {
  if (newRecurring.isInstallment && newRecurring.principal && Number(newRecurring.cycleCount) > 0) {
    const per = Math.round(Number(newRecurring.principal) / Number(newRecurring.cycleCount));
    setNewRecurring((r) => ({ ...r, amount: String(per) }));
  }
}, [newRecurring.isInstallment, newRecurring.principal, newRecurring.cycleCount]);

    async function saveTx() {
  if (!form.amount || Number(form.amount) <= 0) { showToast("Nhập số tiền trước khi lưu"); return; }
  const isTransferSplit = entryType === "transfer";
  const groupWord = isTransferSplit ? "chuyển khoản gộp" : entryType === "income" ? "khoản thu gộp" : "hóa đơn gộp";
  const isRefundLine = (l) => (entryType === "income" && !!l.refund) || (isTransferSplit && l.kind === "refund");
  const anchorId = transferDir === "out" ? form.fromAccountId : form.toAccountId;
  const splitLinesValid = () => splitLines.every((l) => {
    if (!(Number(l.amount) > 0)) return false;
    if (isRefundLine(l)) return !!l.refundForTxId;
    if (isTransferSplit && l.kind === "transfer") return !!l.otherAccountId && l.otherAccountId !== anchorId;
    return !!l.category;
  });
  // Chỉ lưu ngày hạch toán khi khác mặc định; DB chưa có cột thì bỏ các trường này để vẫn lưu được giao dịch thường
  const ownDate = (d, base) => (d && d !== base ? d : null);
  const toRow = (t) => {
    const row = txToDb(t);
    if (!postingReady) ["posting_date", "cost_month", "split_posting_date", "split_cost_month"].forEach((k) => delete row[k]);
    return row;
  };
  const hasPosting = (x) => !!(x.postingDate || x.costMonth);
  if (!postingReady && (hasPosting(form) || (isSplitEntry && splitLines.some(hasPosting)))) {
    showToast("Database chưa có ngày hạch toán: chạy file 20261230_01 trước"); return;
  }
  const groupPosting = ownDate(form.postingDate, form.date);
  // Dòng dữ liệu cho 1 khoản trong nhóm gộp (hóa đơn / khoản thu / chuyển khoản gộp)
  const splitPayload = (l, groupId, recurringId = null) => {
    const common = { date: form.date, amount: Number(l.amount), vendor: form.vendor, note: l.note || form.note, splitGroupId: groupId, recurringId,
      postingDate: ownDate(l.postingDate, groupPosting || form.date), costMonth: l.costMonth, splitPostingDate: groupPosting, splitCostMonth: form.costMonth };
    if (isTransferSplit) {
      if (l.kind === "expense") return toRow({ ...common, type: "expense", accountId: anchorId, category: l.category, member: l.member });
      if (l.kind === "refund") return toRow({ ...common, type: "income", accountId: anchorId, category: "Hoàn tiền", member: l.member, refundForTxId: l.refundForTxId });
      common.costMonth = null; // chuyển khoản không tính chi phí
      return toRow(transferDir === "out"
        ? { ...common, type: "transfer", accountId: anchorId, toAccountId: l.otherAccountId }
        : { ...common, type: "transfer", accountId: l.otherAccountId, toAccountId: anchorId });
    }
    return toRow({
      ...common, type: entryType, accountId: form.accountId, member: l.member,
      category: isRefundLine(l) ? "Hoàn tiền" : l.category, refundForTxId: isRefundLine(l) ? l.refundForTxId : null,
    });
  };
  const splitRefundError = () => {
    const pending = {};
    splitLines.filter(isRefundLine).forEach((l) => { pending[l.refundForTxId] = (pending[l.refundForTxId] || 0) + Number(l.amount); });
    for (const [origId, amt] of Object.entries(pending)) {
      const orig = txs.find((t) => t.id === origId);
      if (!orig) return "Không tìm thấy giao dịch gốc của khoản hoàn tiền";
      if (amt > refundableLeft(orig)) return `Số hoàn vượt số còn hoàn được của "${orig.note || orig.vendor || orig.category}"`;
    }
    return null;
  };

  if (isSplitEntry && editingGroupId) {
    if (isTransferSplit && !anchorId) { showToast("Chọn tài khoản chính"); return; }
    const splitSum = splitLines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
    if (splitSum !== Number(form.amount)) { showToast("Tổng các khoản phải khớp với tổng số tiền"); return; }
    if (!splitLinesValid()) { showToast(isTransferSplit ? "Mỗi khoản cần số tiền và tài khoản / danh mục / giao dịch được hoàn" : "Mỗi khoản cần số tiền và danh mục (hoặc giao dịch được hoàn)"); return; }
    const refundErr = splitRefundError();
    if (refundErr) { showToast(refundErr); return; }

    const keptIds = splitLines.map((l) => l.id).filter((id) => originalSplitIds.includes(id));
    const removedIds = originalSplitIds.filter((id) => !keptIds.includes(id));
    const originalItems = txs.filter((t) => originalSplitIds.includes(t.id));
    // Giữ liên kết với khoản định kỳ (nếu nhóm này sinh ra từ khoản định kỳ gộp)
    const groupRecurringId = originalItems.find((t) => t.recurringId)?.recurringId || null;
    if (originalItems.some((t) => removedIds.includes(t.id) && t.recurringId && t.occurrenceIndex != null)) {
      showToast("Không xóa được khoản gốc của kỳ định kỳ"); return;
    }
    const newLines = splitLines.filter((l) => !originalSplitIds.includes(l.id));
    const updatedLines = splitLines.filter((l) => originalSplitIds.includes(l.id));

    if (removedIds.length) {
      const { error } = await supabase.rpc("soft_delete_transactions", { p_ids: removedIds });
      if (error) { console.error(error); showToast("Không xóa được khoản cũ: " + error.message); return; }
    }

    let updatedRows = [];
    for (const l of updatedLines) {
      const payload = splitPayload(l, editingGroupId, groupRecurringId);
      const { data, error } = await supabase.from("transactions").update(payload).eq("id", l.id).select().single();
      if (error) { console.error(error); showToast("Không cập nhật được 1 khoản"); return; }
      updatedRows.push(data);
    }

    let insertedRows = [];
    if (newLines.length) {
      const payloads = newLines.map((l) => splitPayload(l, editingGroupId, groupRecurringId));
      const { data, error } = await supabase.from("transactions").insert(payloads).select();
      if (error) { console.error(error); showToast("Không thêm được khoản mới"); return; }
      insertedRows = data;
    }

    setTxs((prev) => {
      const withoutOld = prev.filter((t) => !originalSplitIds.includes(t.id));
      return [...insertedRows.map(txFromDb), ...updatedRows.map(txFromDb), ...withoutOld];
    });
    resetEntryForm();
    showToast(`Đã cập nhật ${groupWord}`);
    setEntryOpen(false);
    return;
  }

  if (isSplitEntry && !editingId && !editingGroupId) {
    if (isTransferSplit && !anchorId) { showToast("Chọn tài khoản chính"); return; }
    const splitSum = splitLines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
    if (splitSum !== Number(form.amount)) { showToast("Tổng các khoản phải khớp với tổng số tiền"); return; }
    if (!splitLinesValid()) { showToast(isTransferSplit ? "Mỗi khoản cần số tiền và tài khoản / danh mục / giao dịch được hoàn" : "Mỗi khoản cần số tiền và danh mục (hoặc giao dịch được hoàn)"); return; }
    const refundErr = splitRefundError();
    if (refundErr) { showToast(refundErr); return; }

    const groupId = crypto.randomUUID();
    const payloads = splitLines.map((l) => splitPayload(l, groupId));
    const { data, error } = await supabase.from("transactions").insert(payloads).select();
    if (error) { console.error(error); showToast(`Không lưu được ${groupWord}`); return; }
    setTxs((prev) => [...data.map(txFromDb), ...prev]);
    resetEntryForm();
    showToast(`Đã lưu ${groupWord} (${payloads.length} khoản)`);
    setEntryOpen(false);
    if (returnToReconcile) setTab("baocao");
    return;
  }

  let payload;
  if (entryType === "transfer") {
    if (form.fromAccountId === form.toAccountId) { showToast("Tài khoản chuyển và nhận phải khác nhau"); return; }
    const originalTr = editingId ? txs.find((t) => t.id === editingId) : null;
    payload = toRow({ type: "transfer", postingDate: groupPosting, date: form.date, amount: Number(form.amount), accountId: form.fromAccountId, toAccountId: form.toAccountId, note: form.note, splitGroupId: originalTr?.splitGroupId || null });
    } else {
    const original = editingId ? txs.find((t) => t.id === editingId) : null;
    payload = toRow({ type: entryType, postingDate: groupPosting, costMonth: form.costMonth, date: form.date, amount: Number(form.amount), category: form.category, member: form.member, accountId: form.accountId, vendor: form.vendor, note: form.note, refundForTxId: entryType === "income" ? refundForTxId : null, recurringId: original?.recurringId || null, splitGroupId: original?.splitGroupId || null });
  }
  if (editingId) {
    const { data, error } = await supabase.from("transactions").update(payload).eq("id", editingId).select().single();
    if (error) { console.error(error); showToast("Không lưu được: " + error.message); return; }
    setTxs((prev) => prev.map((t) => t.id === editingId ? txFromDb(data) : t));
    setEditingId(null);
    showToast("Đã cập nhật giao dịch");
    setEntryOpen(false);
  } else {
    const { data, error } = await supabase.from("transactions").insert(payload).select().single();
    if (error) { console.error(error); showToast("Không lưu được: " + error.message); return; }
    setTxs((prev) => [txFromDb(data), ...prev]);
  }
  setForm({ ...form, amount: "", note: "", vendor: "", postingDate: "", costMonth: "", postingOpen: false });
  showToast(form.date !== todayISO() ? `Đã lưu giao dịch ngày ${fmtDate(form.date)}` : "Đã lưu giao dịch");
  setEntryOpen(false);
  if (returnToReconcile) setTab("baocao");
}

    async function removeTx(id) {
    const target = txs.find((t) => t.id === id);
    if (!target) return;
    // Khoản gốc của 1 kỳ định kỳ gộp (có occurrence_index): xoá nó thì phải xoá cả kỳ,
    // nếu không các khoản con sẽ mồ côi khi kỳ đó được ghi nhận lại.
    const isRecurringAnchor = !!(target.recurringId && target.occurrenceIndex != null);
    const siblings = isRecurringAnchor && target.splitGroupId
      ? txs.filter((t) => t.splitGroupId === target.splitGroupId && t.id !== id)
      : [];
    if (siblings.length && !window.confirm(`Đây là khoản gốc của một kỳ định kỳ gộp. Xóa sẽ xóa cả ${siblings.length + 1} khoản của kỳ này. Tiếp tục?`)) return;
    await softDeleteTxs([target, ...siblings]);
  }

  // Xóa cả nhóm gộp một lần (xóa mềm, cùng một lệnh nên khôi phục được cả nhóm)
  async function removeGroup(groupId) {
    const items = txs.filter((t) => t.splitGroupId === groupId);
    if (!items.length) return false;
    const ids = new Set(items.map((t) => t.id));
    const refunded = txs.filter((t) => t.refundForTxId && ids.has(t.refundForTxId) && !ids.has(t.id)).reduce((s, t) => s + t.amount, 0);
    const title = groupTitle({ items, type: items[0].type, vendor: items[0].vendor, note: items[0].note });
    const msg = `Xóa cả nhóm "${title}"? ${items.length} khoản, tổng ${fmtVND(Math.abs(groupNet(items, groupAnchor(items))))}. Khôi phục được trong Cài đặt › Giao dịch đã xóa.`
      + (refunded ? `\n\nCó khoản đã được hoàn ${fmtVND(refunded)}. Giao dịch hoàn tiền vẫn giữ lại, nên kiểm tra sau khi xóa.` : "");
    if (!window.confirm(msg)) return false;
    return softDeleteTxs(items);
  }

  async function softDeleteTxs(items) {
    const ids = items.map((t) => t.id);
    const { error } = await supabase.rpc("soft_delete_transactions", { p_ids: ids });
    if (error) { console.error(error); showToast("Không xóa được: " + error.message); return false; }
    setTxs((prev) => prev.filter((t) => !ids.includes(t.id)));
    setTrash(null); // thùng rác tải lại khi mở
    // Khoản con của kỳ định kỳ gộp (không có occurrence_index) không ảnh hưởng done_count
    const target = items.find((t) => t.recurringId && t.occurrenceIndex != null) || items[0];
    const isRecurringSplitChild = !!(target.recurringId && target.splitGroupId && target.occurrenceIndex == null);
    if (target.recurringId && !isRecurringSplitChild) {
      const r = recurring.find((x) => x.id === target.recurringId);
      // Chỉ lùi done_count khi xoá đúng kỳ cuối cùng. Xoá một kỳ ở giữa mà vẫn lùi
      // sẽ làm lần ghi tiếp theo trùng occurrence_index với kỳ còn tồn tại → bị DB từ chối mãi.
      const isLastOccurrence = target.occurrenceIndex == null || target.occurrenceIndex === r?.doneCount - 1;
      if (r && r.doneCount > 0 && isLastOccurrence) {
        const newDoneCount = r.doneCount - 1;
        const { error: rErr } = await supabase.from("recurring_items").update({ done_count: newDoneCount }).eq("id", r.id);
        if (!rErr) setRecurring((prev) => prev.map((x) => x.id === r.id ? { ...x, doneCount: newDoneCount } : x));
      }
    }
    showToast(`${ids.length > 1 ? `Đã xóa ${ids.length} khoản` : "Đã xóa giao dịch"} · khôi phục trong Cài đặt › Giao dịch đã xóa`);
    return true;
  }

  // ---------- Biên bản chốt cuối năm ----------
  async function loadClosings() {
    const { data, error } = await supabase
      .from("period_closings")
      .select("id, period_end, note, created_at")
      .eq("is_deleted", false)
      .order("period_end", { ascending: false })
      .limit(5);
    if (error) { console.error(error); showToast("Không tải được biên bản chốt: " + error.message); return; }
    const list = data || [];
    const ids = list.map((c) => c.id);
    const { data: rows, error: rErr } = ids.length
      ? await supabase.from("period_closing_balances").select("closing_id, account_id, account_name, balance").in("closing_id", ids)
      : { data: [], error: null };
    if (rErr) { console.error(rErr); showToast("Không tải được biên bản chốt: " + rErr.message); return; }
    // Số dư hiện tại tại cùng ngày chốt, để biết có ai sửa giao dịch năm đã chốt không
    const now = await Promise.all(list.map((c) => supabase.rpc("account_balances_as_of", { p_before: addDaysStr(c.period_end, 1) })));
    setClosings(list.map((c, i) => {
      const cur = {};
      (now[i].data || []).forEach((r) => { cur[r.account_id] = Number(r.balance) || 0; });
      return {
        ...c,
        rows: (rows || []).filter((r) => r.closing_id === c.id).map((r) => ({
          ...r, balance: Number(r.balance), current: cur[r.account_id],
        })),
      };
    }));
  }

  async function closeYear() {
    const periodEnd = `${closingYear}-12-31`;
    if (periodEnd >= todayISO()) { showToast(`Năm ${closingYear} chưa kết thúc`); return; }
    const existing = (closings || []).find((c) => c.period_end === periodEnd);
    if (existing && !window.confirm(`Năm ${closingYear} đã có biên bản chốt. Chốt lại sẽ thay biên bản cũ (biên bản cũ vẫn được lưu). Tiếp tục?`)) return;
    setClosingBusy(true);
    const { error } = await supabase.rpc("close_period", { p_period_end: periodEnd, p_note: null });
    setClosingBusy(false);
    if (error) { console.error(error); showToast("Không chốt được: " + error.message); return; }
    showToast(`Đã chốt số liệu năm ${closingYear}`);
    loadClosings();
  }

  // ---------- Thùng rác: giao dịch đã xóa mềm ----------
  async function loadTrash() {
    setTrashLoading(true);
    const { data, error } = await supabase
      .from("transactions")
      .select("id, date, type, amount, category, note, vendor, account_id, to_account_id, split_group_id, recurring_id, deleted_occurrence_index, deleted_at")
      .eq("is_deleted", true)
      .order("deleted_at", { ascending: false })
      .limit(300);
    setTrashLoading(false);
    if (error) { console.error(error); showToast("Không tải được thùng rác: " + error.message); return; }
    // Gộp các khoản bị xóa cùng lúc trong cùng một nhóm gộp thành 1 dòng
    const groups = [];
    const byKey = new Map();
    (data || []).forEach((r) => {
      const key = r.split_group_id ? r.split_group_id + "|" + r.deleted_at : r.id;
      if (!byKey.has(key)) { const g = { key, rows: [] }; byKey.set(key, g); groups.push(g); }
      byKey.get(key).rows.push(r);
    });
    setTrash(groups);
  }

  async function restoreTrashGroup(g) {
    const ids = g.rows.map((r) => r.id);
    const { data, error } = await supabase.rpc("restore_transactions", { p_ids: ids });
    if (error) { console.error(error); showToast("Không khôi phục được: " + error.message); return; }
    const restored = (data || []).map(txFromDb);
    setTxs((prev) => [...restored, ...prev.filter((t) => !ids.includes(t.id))]);
    setTrash((prev) => (prev || []).filter((x) => x.key !== g.key));
    // Kỳ định kỳ: nếu kỳ được trả về đúng chỗ cuối cùng thì tăng lại số kỳ đã ghi
    let lostSlot = 0;
    for (const r of g.rows) {
      if (r.deleted_occurrence_index == null) continue;
      const back = restored.find((t) => t.id === r.id);
      if (!back || back.occurrenceIndex == null) { lostSlot++; continue; }
      const rec = recurring.find((x) => x.id === back.recurringId);
      if (rec && back.occurrenceIndex >= rec.doneCount) {
        const newDone = back.occurrenceIndex + 1;
        const { error: rErr } = await supabase.from("recurring_items").update({ done_count: newDone }).eq("id", rec.id);
        if (!rErr) setRecurring((prev) => prev.map((x) => (x.id === rec.id ? { ...x, doneCount: newDone } : x)));
      }
    }
    showToast(lostSlot
      ? "Đã khôi phục. Kỳ định kỳ này đã được ghi nhận lại, kiểm tra xem có bị trùng không."
      : `Đã khôi phục ${ids.length > 1 ? ids.length + " khoản" : "giao dịch"}`);
  }

  function showToast(msg) {
    setToast(msg);
    setTimeout(() => setToast(""), 2000);
  }

      function startEditTx(t) {
    setEditingId(t.id);
    setEntryType(t.type);
    setForm({
      date: t.date, amount: String(t.amount), category: t.category || "", member: t.member || "",
      accountId: t.accountId || "", vendor: t.vendor || "", note: t.note || "",
      fromAccountId: t.accountId || "", toAccountId: t.toAccountId || "",
      postingDate: t.postingDate || "", costMonth: t.costMonth || "", postingOpen: !!(t.postingDate || t.costMonth),
    });
    setRefundForTxId(t.refundForTxId || null);
    setIsRefundEntry(!!t.refundForTxId);
    setEntryOpen(true);
  }

  // Mở sửa nhóm với ĐỦ các khoản (danh sách đang lọc / đang tìm có thể chỉ hiện một phần nhóm)
  function openGroupEdit(groupId) {
    const items = txs.filter((t) => t.splitGroupId === groupId);
    if (!items.length) return;
    const first = items[0], acc = accById(first.accountId);
    startEditSplitGroup(decorateGroup({
      id: groupId, type: first.type, accountId: first.accountId, accName: acc?.name, accType: acc?.type,
      vendor: first.vendor, note: first.note, items,
    }));
  }

  function startEditSplitGroup(group) {
    const total = group.items.reduce((s, t) => s + t.amount, 0);
    setEditingId(null);
    setEditingGroupId(group.id);
    setOriginalSplitIds(group.items.map((t) => t.id));
    const isTransferGroup = group.items.some((t) => t.type === "transfer");
    const anchor = isTransferGroup ? groupAnchor(group.items) : null;
    // Chuyển khoản gộp: có chi tiêu hoặc chuyển đi từ TK chính → "chuyển đi"; còn lại → "nhận vào"
    const dir = isTransferGroup && !group.items.some((t) => t.type === "expense" || (t.type === "transfer" && t.accountId === anchor)) ? "in" : "out";
    setEntryType(isTransferGroup ? "transfer" : (group.type || group.items[0]?.type || "expense"));
    setTransferDir(dir);
    setIsSplitEntry(true);
    setForm({
      date: group.items[0].date, amount: String(total), category: "", member: "",
      accountId: group.accountId || "", vendor: group.vendor || "", note: group.note || "",
      fromAccountId: isTransferGroup && dir === "out" ? anchor : "", toAccountId: isTransferGroup && dir === "in" ? anchor : "",
      postingDate: group.items[0].splitPostingDate || "", costMonth: group.items[0].splitCostMonth || "",
      postingOpen: !!(group.items[0].splitPostingDate || group.items[0].splitCostMonth),
    });
    setSplitLines(group.items.map((t) => ({
      id: t.id, category: t.category || "", member: t.member || "", amount: String(t.amount), note: t.note || "",
      postingDate: t.postingDate || "", costMonth: t.costMonth || "", postingOpen: !!(t.postingDate || t.costMonth),
      locked: !!(t.recurringId && t.occurrenceIndex != null),
      refund: !!t.refundForTxId, refundForTxId: t.refundForTxId || null, refundQuery: "",
      kind: isTransferGroup ? (t.type === "transfer" ? "transfer" : t.type === "expense" ? "expense" : "refund") : undefined,
      otherAccountId: t.type === "transfer" ? (t.accountId === anchor ? t.toAccountId : t.accountId) : "",
    })));
    setEntryOpen(true);
  }

  function switchEntryType(v) {
    setEntryType(v);
    if (v === "transfer") {
      setSplitLines((ls) => ls.map((l) => ({ ...l, kind: "transfer", refund: false, refundForTxId: null, refundQuery: "", otherAccountId: l.otherAccountId || "" })));
      return;
    }
    const cats = v === "income" ? incomeCats : expenseCats;
    setSplitLines((ls) => ls.map((l) => {
      const base = v === "income" ? l : { ...l, refund: false, refundForTxId: null, refundQuery: "" };
      return cats.includes(base.category) ? base : { ...base, category: cats[0] || "" };
    }));
  }

  function resetEntryForm() {
    setTransferDir("out");
    setEditingId(null);
    setEditingGroupId(null);
    setOriginalSplitIds([]);
    setEntryType("expense");
    setForm({
      date: todayISO(), amount: "", category: "", member: members[0] || "",
      accountId: accounts[0]?.id || "", vendor: "", note: "",
      fromAccountId: accounts[0]?.id || "", toAccountId: accounts[1]?.id || accounts[0]?.id || "",
      postingDate: "", costMonth: "", postingOpen: false,
    });
        setIsSplitEntry(false);
    setSplitLines([{ id: "l0", category: expenseCats[0] || "", member: members[0] || "", amount: "", note: "" }]);
    setIsRefundEntry(false);
    setRefundForTxId(null);
    setRefundSearchQuery("");
  }

  async function handleStatementUpload(file, password) {
  if (!file) return;
  setStmtPendingFile(file);
  setStmtLoading(true);
  setStmtError("");
  setStmtRows([]);
  setStmtDismissed(new Set());
  setStmtFileName(file.name);
  try {
    const lines = await extractPdfLines(file, password);
    const fullText = lines.join("\n");
    const bank = detectStatementBank(fullText);
    if (!bank) { setStmtError("Không nhận diện được ngân hàng (hiện chỉ hỗ trợ Sacombank, HSBC)."); return; }
    const rows = parseStatementFile(bank, lines, fullText);
    if (rows.length === 0) { setStmtError("Không đọc được giao dịch nào từ file này."); return; }
    setStmtNeedsPassword(false);
    setStmtBank(bank);
    setStmtRows(rows);
  } catch (e) {
    if (e?.name === "PasswordException") {
      setStmtNeedsPassword(true);
      setStmtError(password ? "Sai mật khẩu, thử lại." : "File này có mật khẩu, nhập mật khẩu bên dưới để mở.");
      return;
    }
    console.error(e);
    setStmtError("Không đọc được file PDF: " + (e?.message || e?.name || "lỗi không xác định") + " — thử lại hoặc kiểm tra định dạng file.");
  } finally {
    setStmtLoading(false);
  }
}

  function startTxFromStatement(srow, accountId) {
    resetEntryForm();
    setEntryType(srow.isCredit ? "income" : "expense");
    const desc = (srow.desc || "").replace(/https?:\/\/\S+/g, "").replace(/\s{2,}/g, " ").trim();
    setForm((f) => ({ ...f, date: srow.date, amount: String(srow.amount), accountId: accountId || f.accountId, note: desc }));
    setReturnToReconcile(true);
    setTab("nhap");
    setEntryOpen(true);
  }

  async function removeCategory(name, type) {
  const { error } = await supabase.from("categories").delete().eq("name", name).eq("type", type);
  if (error) { console.error(error); return; }
  if (type === "expense") setExpenseCats(expenseCats.filter((x) => x !== name));
  else setIncomeCats(incomeCats.filter((x) => x !== name));
  showToast("Đã xóa danh mục");
  }
  async function removeVendor(name) {
    const { error } = await supabase.from("vendors").delete().eq("name", name);
    if (error) { console.error(error); return; }
    setVendors(vendors.filter((x) => x !== name));
    showToast("Đã xóa NCC");
  }
  async function removeMember(name) {
    const { error } = await supabase.from("members").delete().eq("name", name);
    if (error) { console.error(error); return; }
    setMembers(members.filter((x) => x !== name));
    showToast("Đã xóa thành viên");
  }

async function renameMember(oldName) {
    const next = window.prompt("Sửa tên thành viên:", oldName);
    if (!next || !next.trim() || next.trim() === oldName) return;
    const name = next.trim();
    if (members.includes(name)) { alert("Tên này đã tồn tại."); return; }

    const { error } = await supabase.from("members").update({ name }).eq("name", oldName);
    if (error) { console.error(error); return; }
    await supabase.from("transactions").update({ member: name }).eq("member", oldName);
    await supabase.from("recurring_items").update({ member: name }).eq("member", oldName);

    setMembers(members.map((m) => (m === oldName ? name : m)));
    setTxs(txs.map((t) => (t.member === oldName ? { ...t, member: name } : t)));
    setRecurring(recurring.map((r) => (r.member === oldName ? { ...r, member: name } : r)));
    showToast("Đã cập nhật thành viên");
  }

  async function renameCategory(oldName, type) {
    const next = window.prompt("Sửa tên danh mục:", oldName);
    if (!next || !next.trim() || next.trim() === oldName) return;
    const name = next.trim();
    const list = type === "income" ? incomeCats : expenseCats;
    if (list.includes(name)) { alert("Tên này đã tồn tại."); return; }

    const { error } = await supabase.from("categories").update({ name }).eq("name", oldName).eq("type", type);
    if (error) { console.error(error); return; }
    await supabase.from("transactions").update({ category: name }).eq("category", oldName).eq("type", type);
    await supabase.from("recurring_items").update({ category: name }).eq("category", oldName);
    const renamedSplits = type === "expense"
      ? recurring.filter((r) => r.splitLines?.some((l) => l.category === oldName))
          .map((r) => ({ id: r.id, lines: r.splitLines.map((l) => (l.category === oldName ? { ...l, category: name } : l)) }))
      : [];
    for (const x of renamedSplits) {
      await supabase.from("recurring_items").update({ split_lines: x.lines }).eq("id", x.id);
    }
    await supabase.from("budgets").update({ category: name }).eq("category", oldName);

    if (type === "income") setIncomeCats(incomeCats.map((c) => (c === oldName ? name : c)));
    else setExpenseCats(expenseCats.map((c) => (c === oldName ? name : c)));
    setTxs(txs.map((t) => (t.category === oldName && t.type === type ? { ...t, category: name } : t)));
    setRecurring(recurring.map((r) => {
      const next = r.category === oldName ? { ...r, category: name } : r;
      const hit = renamedSplits.find((x) => x.id === r.id);
      return hit ? { ...next, splitLines: hit.lines } : next;
    }));
    setBudgets(budgets.map((b) => (b.category === oldName ? { ...b, category: name } : b)));
    showToast("Đã cập nhật danh mục");
  }

  async function renameVendor(oldName) {
    const next = window.prompt("Sửa tên nhà cung cấp:", oldName);
    if (!next || !next.trim() || next.trim() === oldName) return;
    const name = next.trim();
    if (vendors.includes(name)) { alert("Tên này đã tồn tại."); return; }

    const { error } = await supabase.from("vendors").update({ name }).eq("name", oldName);
    if (error) { console.error(error); return; }
    await supabase.from("transactions").update({ vendor: name }).eq("vendor", oldName);

    setVendors(vendors.map((v) => (v === oldName ? name : v)));
    setTxs(txs.map((t) => (t.vendor === oldName ? { ...t, vendor: name } : t)));
    showToast("Đã cập nhật nhà cung cấp");
  }

async function addCategory() {
  if (!newCatName.trim()) return;
  const { error } = await supabase.from("categories").insert({ name: newCatName.trim(), type: newCatType });
  if (error) { console.error(error); return; }
  if (newCatType === "income") setIncomeCats([...incomeCats, newCatName.trim()]);
  else setExpenseCats([...expenseCats, newCatName.trim()]);
  setNewCatName("");
  showToast("Đã thêm danh mục");
}


async function addVendor() {
  if (!newVendorName.trim()) return;
  const { error } = await supabase.from("vendors").insert({ name: newVendorName.trim() });
  if (error) { console.error(error); return; }
  setVendors([...vendors, newVendorName.trim()]);
  setNewVendorName("");
  showToast("Đã thêm NCC");
}
async function addMember() {
  if (!newMemberName.trim()) return;
  const { error } = await supabase.from("members").insert({ name: newMemberName.trim() });
  if (error) { console.error(error); return; }
  setMembers([...members, newMemberName.trim()]);
  setNewMemberName("");
  showToast("Đã thêm thành viên");
}

  async function saveAccount() {
  if (!newAcc.name.trim()) return;
  const payload = accToDb({ ...newAcc, statementDay: Number(newAcc.statementDay), dueDay: Number(newAcc.dueDay), openingBalance: Number(newAcc.openingBalance) || 0, creditLimit: Number(newAcc.creditLimit) || 0 });
  if (editingAccId) {
    const { data, error } = await supabase.from("accounts").update(payload).eq("id", editingAccId).select().single();
    if (error) { console.error(error); showToast("Không lưu được: " + error.message); return; }
    setAccounts(accounts.map((a) => a.id === editingAccId ? accFromDb(data) : a));
    setEditingAccId(null);
    showToast("Đã cập nhật tài khoản");
  } else {
    const { data, error } = await supabase.from("accounts").insert(payload).select().single();
    if (error) { console.error(error); return; }
    setAccounts([...accounts, accFromDb(data)]);
    showToast("Đã tạo tài khoản");
  }
  
setNewAcc({ name: "", type: "debit", statementDay: 15, dueDay: 5, dueMonthOffset: 1, includeNetWorth: true, openingBalance: "", creditLimit: "" });
return true;
}

function startEditAccount(a) {
  setEditingAccId(a.id);
  setNewAcc({
    name: a.name, type: a.type, statementDay: a.statementDay || 15, dueDay: a.dueDay || 5,
    dueMonthOffset: a.dueMonthOffset ?? 1,
    includeNetWorth: a.includeNetWorth, openingBalance: String(a.openingBalance || ""), creditLimit: String(a.creditLimit || ""),
  });
  setTab("caidat");
  setSetScreen("acc"); setAccFormOpen(true);
}

  async function removeAccount(id) {
  const acc = accounts.find((a) => a.id === id);
  if (!window.confirm('Xóa tài khoản "' + (acc?.name || "") + '"? Các giao dịch liên quan sẽ không bị xóa nhưng có thể hiển thị lỗi.')) return;
  const { error } = await supabase.from("accounts").delete().eq("id", id);
  if (error) { console.error(error); return; }
  setAccounts(accounts.filter((a) => a.id !== id));
  showToast("Đã xóa tài khoản");
  }

  async function toggleNetWorth(id) {
  const acc = accounts.find((a) => a.id === id);
  const { error } = await supabase.from("accounts").update({ include_net_worth: !acc.includeNetWorth }).eq("id", id);
  if (error) { console.error(error); return; }
  setAccounts(accounts.map((a) => a.id === id ? { ...a, includeNetWorth: !a.includeNetWorth } : a));
  }

function toggleRecurringSplit(on) {
  setNewRecurring((r) => ({
    ...r,
    isSplit: on,
    splitLines: on && r.splitLines.length === 0
      ? [
          { id: "r0" + Date.now(), category: r.category || expenseCats[0] || "", member: r.member || members[0] || "", amount: r.amount || "" },
          { id: "r1" + Date.now(), category: expenseCats[0] || "", member: members[0] || "", amount: "" },
        ]
      : r.splitLines,
  }));
}

function updateRecurringLine(lineId, patch) {
  setNewRecurring((r) => ({ ...r, splitLines: r.splitLines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)) }));
}

async function saveRecurring() {
if (!newRecurring.name.trim() || !newRecurring.amount) return;
let splitPayload = null;
if (newRecurring.isSplit) {
  const lines = newRecurring.splitLines;
  const sum = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const valid = lines.length >= 2 && sum === Number(newRecurring.amount) && lines.every((l) => Number(l.amount) > 0 && l.category);
  if (!valid) { showToast("Khoản gộp cần ít nhất 2 khoản, tổng bằng số tiền mỗi lần"); return; }
  splitPayload = lines.map((l) => ({ category: l.category, member: l.member || "", amount: Number(l.amount) }));
}
const payload = recToDb({
  ...newRecurring,
  category: splitPayload ? splitPayload[0].category : newRecurring.category,
  member: splitPayload ? splitPayload[0].member : newRecurring.member,
  splitLines: splitPayload,
  amount: Number(newRecurring.amount),
  repeatValue: Number(newRecurring.repeatValue) || 1,
});
if (editingRecurringId) {
  const { data, error } = await supabase.from("recurring_items").update(payload).eq("id", editingRecurringId).select().single();
  if (error) { console.error(error); return; }
  setRecurring(recurring.map((r) => r.id === editingRecurringId ? recFromDb(data) : r));
  showToast("Đã cập nhật khoản định kỳ");
} else {
  const selectedAcc = accounts.find((a) => a.id === payload.account_id);
    if (selectedAcc?.type === "credit" && payload.repeat_unit === "month") {
      payload.anchor_day = Math.max(1, (selectedAcc.statementDay || 1) - 1);
    }
  const { data, error } = await supabase.from("recurring_items").insert(payload).select().single();
  if (error) { console.error(error); return; }
  setRecurring([...recurring, recFromDb(data)]);
  showToast("Đã thêm khoản định kỳ");
}
setEditingRecurringId(null);
setNewRecurring({ name: "", amount: "", category: expenseCats[0] || "", member: members[0] || "", accountId: accounts[0]?.id || "", startDate: todayISO(), repeatValue: 1, repeatUnit: "month", cycleCount: "", principal: "", isInstallment: false, isSplit: false, splitLines: [] });
return true;
}

function startEditRecurring(r) {
  setEditingRecurringId(r.id);
  setNewRecurring({
    name: r.name,
    amount: String(r.amount || ""),
    category: r.category,
    member: r.member || members[0] || "",
    accountId: r.accountId,
    startDate: r.startDate,
    repeatValue: r.repeatValue,
    repeatUnit: r.repeatUnit,
    cycleCount: r.cycleCount ? String(r.cycleCount) : "",
    principal: r.principal ? String(r.principal) : "",
    isInstallment: r.isInstallment,
    isSplit: !!r.splitLines,
    splitLines: (r.splitLines || []).map((l, i) => ({ id: "r" + i + Date.now(), category: l.category, member: l.member || "", amount: String(l.amount) })),
  });
  setTab("caidat");
  setSetScreen("rec"); setRecFormOpen(true);
}

  async function removeRecurring(id) {
  if (!window.confirm("Xóa khoản định kỳ này?")) return;
  const { error } = await supabase.from("recurring_items").delete().eq("id", id);
  if (error) { console.error(error); return; }
  setRecurring(recurring.filter((r) => r.id !== id));
  showToast("Đã xóa khoản định kỳ");
  }

async function toggleRecurringActive(r) {
  const { error } = await supabase.from("recurring_items").update({ is_active: !r.isActive }).eq("id", r.id);
  if (error) { console.error(error); showToast("Không cập nhật được"); return; }
  setRecurring((prev) => prev.map((x) => x.id === r.id ? { ...x, isActive: !x.isActive } : x));
  showToast(r.isActive ? "Đã tạm dừng khoản định kỳ" : "Đã kích hoạt lại");
}

  async function logRecurring(r, dateOverride, occurrenceIndexOverride) {
  if (r.cycleCount > 0 && r.doneCount >= r.cycleCount) return false;
  const date = dateOverride || todayISO();
  const occurrenceIndex = occurrenceIndexOverride ?? r.doneCount;

  const isSplit = Array.isArray(r.splitLines) && r.splitLines.length >= 2;
  const { data, error } = isSplit
    ? await supabase.rpc("log_recurring_occurrence_split", {
        p_recurring_id: r.id,
        p_occurrence_index: occurrenceIndex,
        p_date: date,
        p_account_id: r.accountId,
        p_note: r.name + " (định kỳ)",
        p_lines: r.splitLines,
      })
    : await supabase.rpc("log_recurring_occurrence", {
    p_recurring_id: r.id,
    p_occurrence_index: occurrenceIndex,
    p_date: date,
    p_amount: r.amount,
    p_category: r.category,
    p_member: r.member || null,
    p_account_id: r.accountId,
    p_note: r.name + " (định kỳ)",
  });

  if (error) {
    if (error.message?.includes("STALE_DONE_COUNT") || error.code === "23505") {
      // Kỳ này đã được ghi nhận từ lần chạy khác rồi — đồng bộ lại done_count từ DB
      // để state local không bị kẹt ở số cũ (nếu không, nút Ghi nhận sẽ lặp lại lỗi này mãi)
      const { data: fresh } = await supabase.from("recurring_items").select("*").eq("id", r.id).single();
      if (fresh) setRecurring((prev) => prev.map((x) => x.id === r.id ? recFromDb(fresh) : x));
      return true;
    }
    console.error("log_recurring_occurrence lỗi:", error);
    showToast("Không ghi nhận được: " + (error.message || "lỗi không xác định"));
    return false;
  }

  const rows = Array.isArray(data) ? data : [data];
  setTxs((prev) => [...rows.map(txFromDb), ...prev]);
  setRecurring((prev) => prev.map((x) => x.id === r.id ? { ...x, doneCount: occurrenceIndex + 1 } : x));
  return true;
}

  async function saveBudget() {
    if (!newBudget.limit) return;
    const existing = budgets.find((b) => b.category === newBudget.category);
    if (existing) {
      const { error } = await supabase.from("budgets").update({ monthly_limit: Number(newBudget.limit) }).eq("id", existing.id);
      if (error) { console.error(error); return; }
      setBudgets(budgets.map((b) => b.category === newBudget.category ? { ...b, limit: Number(newBudget.limit) } : b));
      showToast("Đã cập nhật ngân sách");
    } else {
      const { data, error } = await supabase.from("budgets").insert({ category: newBudget.category, monthly_limit: Number(newBudget.limit) }).select().single();
      if (error) { console.error(error); return; }
      setBudgets([...budgets, { id: data.id, category: data.category, limit: data.monthly_limit }]);
      showToast("Đã tạo ngân sách");
    }
    setEditingBudgetCat(null);
    setNewBudget({ category: expenseCats[0] || "", limit: "" });
  }
  function startEditBudget(b) {
    setEditingBudgetCat(b.category);
    setNewBudget({ category: b.category, limit: String(b.limit) });
    setTab("caidat");
    setSetScreen("bud");
  }

  async function applyParetoBudgets() {
  const now = new Date();
  const lastMonthKey = monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const recurringCats = new Set(recurring.flatMap((r) => (r.splitLines ? r.splitLines.map((l) => l.category) : [r.category]))); // danh mục đang là chi phí cố định/định kỳ/trả góp

  const lastMonthByCat = {};
  txs.forEach((t) => {
    if (t.type !== "expense") return;
    if (t.recurringId) return;
    if (recurringCats.has(t.category)) return;
    if (t.effCostMonth !== lastMonthKey) return;
    lastMonthByCat[t.category] = (lastMonthByCat[t.category] || 0) + t.amount;
  });

  const entries = Object.entries(lastMonthByCat).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, v]) => s + v, 0);

  let cum = 0;
  const paretoCats = [];
  for (const [cat, amt] of entries) {
    cum += amt;
    paretoCats.push({ cat, amt });
    if (total > 0 && cum / total >= 0.8) break;
  }

  const staleBudgets = budgets.filter((b) => recurringCats.has(b.category));

  if (paretoCats.length === 0 && staleBudgets.length === 0) {
    showToast("Chưa có dữ liệu chi tiêu tháng trước để tính");
    return;
  }

  const confirmMsg = staleBudgets.length > 0
    ? `Áp dụng hạn mức = 80% chi tiêu tháng trước cho ${paretoCats.length} danh mục chiếm ~80% tổng chi (Pareto), đồng thời xoá ${staleBudgets.length} ngân sách đang gán nhầm cho khoản chi phí cố định/định kỳ (${staleBudgets.map(b => b.category).join(", ")})? Hạn mức hiện có của các danh mục Pareto sẽ bị ghi đè.`
    : `Áp dụng hạn mức = 80% chi tiêu tháng trước cho ${paretoCats.length} danh mục chiếm ~80% tổng chi (Pareto)? Hạn mức hiện có của các danh mục này sẽ bị ghi đè.`;
  if (!window.confirm(confirmMsg)) return;

  for (const b of staleBudgets) {
    const { error } = await supabase.from("budgets").delete().eq("id", b.id);
    if (error) { console.error(error); continue; }
    setBudgets((prev) => prev.filter((x) => x.id !== b.id));
  }

  for (const { cat, amt } of paretoCats) {
    const newLimit = Math.floor((amt * 0.8) / 100000) * 100000;
    const existing = budgets.find((b) => b.category === cat);
    if (existing) {
      const { error } = await supabase.from("budgets").update({ monthly_limit: newLimit }).eq("id", existing.id);
      if (error) { console.error(error); continue; }
      setBudgets((prev) => prev.map((b) => b.category === cat ? { ...b, limit: newLimit } : b));
    } else {
      const { data, error } = await supabase.from("budgets").insert({ category: cat, monthly_limit: newLimit }).select().single();
      if (error) { console.error(error); continue; }
      setBudgets((prev) => [...prev, { id: data.id, category: data.category, limit: data.monthly_limit }]);
    }
  }
  showToast("Đã áp dụng hạn mức tự động theo Pareto 80/20");
}

  async function removeBudget(cat) {
  if (!window.confirm('Xóa ngân sách "' + cat + '"?')) return;
  const b = budgets.find((x) => x.category === cat);
  if (!b) return;
  const { error } = await supabase.from("budgets").delete().eq("id", b.id);
  if (error) { console.error(error); return; }
  setBudgets(budgets.filter((x) => x.category !== cat));
  showToast("Đã xóa ngân sách");
  }

  const upcomingByUnit = useMemo(() => {
    const g = { week: 0, month: 0, year: 0 };
    recurring.forEach((r) => {
      if (r.isActive === false) return;                                  // ← thêm
      const done = r.cycleCount > 0 && r.doneCount >= r.cycleCount;
      if (!done && g[r.repeatUnit] !== undefined) g[r.repeatUnit] += r.amount;
    });
    return g;
  }, [recurring]);

  const pendingRecurring = useMemo(() => {
    const now = new Date(); now.setHours(0, 0, 0, 0);
    return recurring.filter((r) => {
      if (r.isActive === false) return false;                            // ← thêm
      const done = r.cycleCount > 0 && r.doneCount >= r.cycleCount;
      const acc = accById(r.accountId);
      return !done && nextDueDate(r, acc) <= now;
    });
  }, [recurring, accounts]);

  const installmentReserved = useMemo(() => {
    const g = {};
    recurring.forEach((r) => {
      if (!r.isInstallment || !r.principal) return;
      const paid = r.doneCount * r.amount;
      const remaining = Math.max(0, r.principal - paid);
      g[r.accountId] = (g[r.accountId] || 0) + remaining;
    });
    return g;
  }, [recurring]);

  const balances = useMemo(() => {
    const bal = {};
    accounts.forEach((a) => (bal[a.id] = signedOpening(a))); // payable: số dư đầu kỳ là khoản phải trả nên tính âm
    txs.forEach((t) => {
      if (t.type === "income") bal[t.accountId] = (bal[t.accountId] || 0) + t.amount;
      if (t.type === "expense") bal[t.accountId] = (bal[t.accountId] || 0) - t.amount;
      if (t.type === "transfer") {
        bal[t.accountId] = (bal[t.accountId] || 0) - t.amount;
        bal[t.toAccountId] = (bal[t.toAccountId] || 0) + t.amount;
      }
    });
    return bal;
  }, [txs, accounts]);

const reconcile = useMemo(() => {
    const creditAccounts = accounts.filter((a) => a.type === "credit");
    const acc = accounts.find((a) => a.id === reconcileAccId) || creditAccounts[0];
    if (!acc) return null;

        const cutoff = cutoffForSelectedMonth(acc, reportFrom);
    const cutoffStr = toISODate(cutoff);
    const dueDate = dueDateForCutoff(cutoff, acc);
    const dueStr = toISODate(dueDate);
    const prevCutoff = new Date(cutoff.getFullYear(), cutoff.getMonth() - 1, acc.statementDay);
    const prevCutoffStr = toISODate(prevCutoff);
    const todayStr = todayISO();

    const balanceAsOf = (dateStr) => {
      let bal = acc.openingBalance || 0;
      txs.forEach((t) => {
        if (t.effPost > dateStr) return; // sao kê tính theo ngày hạch toán
        if (t.accountId === acc.id) {
          if (t.type === "income") bal += t.amount;
          if (t.type === "expense") bal -= t.amount;
          if (t.type === "transfer") bal -= t.amount;
        }
        if (t.toAccountId === acc.id && t.type === "transfer") bal += t.amount;
      });
      return bal;
    };

    const onAcc = (t) => t.accountId === acc.id || (t.toAccountId === acc.id && t.type === "transfer");
    const txsInRange = (fromInclusiveStr, toExclusiveStr) => txs.filter((t) => t.effPost >= fromInclusiveStr && t.effPost < toExclusiveStr && onAcc(t));
    // "22/01/2027 (HT 23/01)" khi ngày hạch toán khác ngày bút toán
    const dateLabel = (t) => fmtDate(t.date) + (t.effPost !== t.date ? ` (HT ${fmtDayMonth(t.effPost)})` : "");

    const toItemsGrouped = (list, showRefundsAsItems) => {
      const refundsByOrig = {};
      list.forEach((t) => {
        if (t.type === "income" && t.refundForTxId) {
          if (!refundsByOrig[t.refundForTxId]) refundsByOrig[t.refundForTxId] = [];
          refundsByOrig[t.refundForTxId].push(t);
        }
      });

      const buildRefundInfo = (t) => {
        const raw = refundsByOrig[t.id];
        if (!raw || raw.length === 0) return null;
        const total = raw.reduce((s, r) => s + r.amount, 0);
        const isFull = total >= t.amount;
        const withNames = raw.map((r) => ({ ...r, diffAccountName: r.accountId !== t.accountId ? (accById(r.accountId)?.name || "TK khác") : null }));
        const sameAccountOnly = withNames.every((r) => !r.diffAccountName);
        return { list: withNames, isFull, showDetail: !(isFull && sameAccountOnly && withNames.length === 1) };
      };

      const toItem = (t) => {
        const isPayment = (t.accountId === acc.id && t.type === "income") || (t.toAccountId === acc.id && t.type === "transfer");
        return { label: `${dateLabel(t)} · ${t.note || t.vendor || t.category || "—"}`, amount: t.amount, sign: isPayment ? "-" : "+", tx: t, refundInfo: buildRefundInfo(t) };
      };

      const seen = new Map();
      const result = [];
      list.forEach((t) => {
        if (t.type === "income" && t.refundForTxId && !t.splitGroupId && !showRefundsAsItems) return; // hiển thị lồng vào giao dịch gốc bên dưới, không hiện riêng
        if (!t.splitGroupId) { result.push(toItem(t)); return; }
        if (seen.has(t.splitGroupId)) {
          const g = seen.get(t.splitGroupId);
          g.amount += t.amount;
          g.children.push(toItem(t));
        } else {
          const isPayment = (t.accountId === acc.id && t.type === "income") || (t.toAccountId === acc.id && t.type === "transfer");
          const g = {
            label: `${fmtDate(t.date)} · ${t.vendor || t.note || "Hóa đơn gộp"}`,
            amount: t.amount,
            sign: isPayment ? "-" : "+",
            isGroup: true,
            children: [toItem(t)],
          };
          seen.set(t.splitGroupId, g);
          result.push(g);
        }
      });
      return result;
    };

    const cycleTxs = txsInRange(addDaysStr(prevCutoffStr, 1), addDaysStr(cutoffStr, 1));

    const closingBalance = Math.max(0, -balanceAsOf(cutoffStr));
    const openingBalance = Math.max(0, -balanceAsOf(prevCutoffStr));

    const paymentsAfterClosingTxs = txsInRange(addDaysStr(cutoffStr, 1), toISODate(new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate() + 1))).filter((t) =>
    (t.accountId === acc.id && t.type === "income") || (t.toAccountId === acc.id && t.type === "transfer")
    );
    const paymentsAfterClosing = paymentsAfterClosingTxs.reduce((s, t) => s + t.amount, 0);
    const tbgdRemaining = Math.max(0, closingBalance - paymentsAfterClosing);

    const currentBalance = Math.max(0, -(balances[acc.id] || 0));
        // Dư nợ hiện tại theo ngày bút toán: gồm cả khoản đã quẹt nhưng ngân hàng chưa hạch toán
    const currentTxs = txs.filter((t) => t.effPost > prevCutoffStr && t.date <= todayStr && onAcc(t));
    const installmentBalance = installmentReserved[acc.id] || 0;
    const installmentItems = recurring
      .filter((r) => r.isInstallment && r.accountId === acc.id && r.principal)
      .map((r) => {
        const paid = r.doneCount * r.amount;
        const remaining = Math.max(0, r.principal - paid);
        const left = Math.max(0, (r.cycleCount || 0) - r.doneCount);
        return { label: `${r.name} (còn ${left} kỳ)`, amount: remaining, sign: "+" };
      })
      .filter((it) => it.amount > 0);

    const available = (acc.creditLimit || 0) - currentBalance - installmentBalance;

        return {
      acc, cutoff, dueDate,
closingBalance, openingBalance, cycleItems: toItemsGrouped(cycleTxs),      cycleItemsForMatch: toItemsGrouped(cycleTxs, true),
      tbgdRemaining, tbgdItems: toItemsGrouped([...cycleTxs, ...paymentsAfterClosingTxs]),
      currentBalance, currentItems: toItemsGrouped(currentTxs),
      installmentBalance, installmentItems,
      available,
      duePayment: closingBalance,
    };
  }, [reconcileAccId, accounts, txs, balances, installmentReserved, recurring, reportFrom, reportTo]);

  const stmtMatch = useMemo(() => {
  if (!reconcile || stmtRows.length === 0) return null;
  return matchStatementToApp(stmtRows, reconcile.cycleItemsForMatch);
  }, [stmtRows, reconcile]);
  const netWorth = useMemo(() => accounts.filter((a) => a.includeNetWorth).reduce((s, a) => s + (balances[a.id] || 0), 0), [accounts, balances]);
  const liabilities = useMemo(() => accounts.filter((a) => a.type === "credit" || a.type === "payable").reduce((s, a) => s + Math.max(0, -(balances[a.id] || 0)), 0), [accounts, balances]);

  // Ngày xếp vào báo cáo. "Theo ngày ghi nhận": tháng tính chi phí (mặc định theo ngày hạch toán, hoàn tiền theo khoản chi gốc).
  // "Theo dòng tiền": ngày tiền thực ra; chi và hoàn tiền trên thẻ theo hạn trả của kỳ sao kê.
  function effDate(t) {
    if (dateBasis === "phatsinh") return new Date(t.effCostDate + "T00:00:00");
    if (t.type === "expense" || t.refundForTxId) return getCashFlowDate(t, accById(t.accountId));
    return new Date(t.date + "T00:00:00");
  }

  const filteredTxs = useMemo(() => {
    return txs.filter((t) => {
      const d = effDate(t);
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      return key >= reportFrom && key <= reportTo;
    });
  }, [txs, reportFrom, reportTo, dateBasis, accounts]);

  const monthlyTotals = useMemo(() => {
    const groups = {};
    filteredTxs.forEach((t) => {
      if (t.type === "transfer") return;
      const key = monthKey(effDate(t));
      groups[key] = groups[key] || { income: 0, expense: 0 };
      if (t.refundForTxId) groups[key].expense -= t.amount; // hoàn tiền giảm chi, không phải thu nhập
      else groups[key][t.type] += t.amount;
    });
    return Object.entries(groups).sort((a, b) => (a[0] < b[0] ? 1 : -1));
  }, [filteredTxs, dateBasis]);

  const byAccount = useMemo(() => {
  const g = {};
    filteredTxs.forEach((t) => {
      if (t.type === "transfer") {
        g[t.accountId] = g[t.accountId] || { income: 0, expense: 0 };
        g[t.accountId].expense += t.amount;
        g[t.toAccountId] = g[t.toAccountId] || { income: 0, expense: 0 };
        g[t.toAccountId].income += t.amount;
      } else {
        g[t.accountId] = g[t.accountId] || { income: 0, expense: 0 };
        g[t.accountId][t.type] += t.amount;
      }
    });
    return g;
  }, [filteredTxs]);

  const byMember = useMemo(() => {
    const g = {};
    filteredTxs.filter((t) => t.type !== "transfer").forEach((t) => {
      const key = t.member || "Chưa gán thành viên";
      g[key] = g[key] || { income: 0, expense: 0 };
      if (t.refundForTxId) g[key].expense -= t.amount;
      else g[key][t.type] += t.amount;
    });
    return g;
  }, [filteredTxs]);

  const txById = useMemo(() => Object.fromEntries(txs.map((t) => [t.id, t])), [txs]);
  const refunds = useMemo(() => refundView(txs), [txs]);

  const refundTotalByOrigAllTime = useMemo(() => {
    const g = {};
    txs.filter((t) => t.type === "income" && t.refundForTxId).forEach((t) => {
      g[t.refundForTxId] = (g[t.refundForTxId] || 0) + t.amount;
    });
    return g;
  }, [txs]);

    const trendMonths = useMemo(() => {
    const arr = [];
    const anchor = new Date(reportFrom + "T00:00:00");
    for (let i = 5; i >= 0; i--) {
      const d = new Date(anchor.getFullYear(), anchor.getMonth() - i, 1);
      arr.push({ key: monthKey(d), label: `T${d.getMonth() + 1}/${String(d.getFullYear()).slice(2)}` });
    }
    return arr;
  }, [reportFrom]);

  const trendTxs = useMemo(() => {
    const keys = new Set(trendMonths.map((m) => m.key));
    const inRange = txs.filter((t) => keys.has(t.effCostMonth));
    const movedOrig = new Map(refunds.moved.map((m) => [m.refund.id, m.orig]));
    const expanded = [];
    inRange.forEach((t) => {
      if (t.type === "transfer") {
        expanded.push({ ...t, _transferLeg: "out", _effAccountId: t.accountId });
        expanded.push({ ...t, _transferLeg: "in", _effAccountId: t.toAccountId });
      } else if (t.refundForTxId) {
        // Hoàn tiền cùng tháng đã trừ vào khoản gốc; khác tháng thì đứng riêng, lọc theo thuộc tính khoản gốc
        if (!movedOrig.has(t.id)) return;
        const o = movedOrig.get(t.id) || t;
        expanded.push({ ...t, category: o.category, vendor: o.vendor, member: o.member, _effAccountId: o.accountId });
      } else {
        expanded.push({ ...t, _effAccountId: t.accountId });
      }
    });
    return expanded;
  }, [txs, trendMonths, refunds]);

  const trendFilterOptions = useMemo(() => {
    const cat = new Set(), ven = new Set(), mem = new Set();
    trendTxs.forEach((t) => {
      if (t.category) cat.add(t.category);
      if (t.vendor) ven.add(t.vendor);
      if (t.member) mem.add(t.member);
    });
    return {
      category: Array.from(cat).sort(),
      vendor: Array.from(ven).sort(),
      account: accounts.map((a) => a.name),
      member: Array.from(mem).sort(),
    };
  }, [trendTxs, accounts]);

    const trendFilteredTxs = useMemo(() => {
    return trendTxs.filter((t) => {
      if (trendFilters.category.length && !trendFilters.category.includes(t.category)) return false;
      if (trendFilters.vendor.length && !trendFilters.vendor.includes(t.vendor)) return false;
      if (trendFilters.account.length) {
        const accName = accById(t._effAccountId)?.name;
        if (!trendFilters.account.includes(accName)) return false;
      }
      if (trendFilters.member.length && !trendFilters.member.includes(t.member)) return false;
      return true;
    });
  }, [trendTxs, trendFilters]);

  const trendMonthlyData = useMemo(() => {
    const incByMonth = {}, expByMonth = {};
    trendMonths.forEach((m) => { incByMonth[m.key] = 0; expByMonth[m.key] = 0; });
    trendFilteredTxs.forEach((t) => {
      const key = t.effCostMonth;
      if (t.type === "income") {
        if (t.refundForTxId) expByMonth[key] -= t.amount;
        else incByMonth[key] += t.amount;
      }
      if (t.type === "expense") {
        const refunded = refunds.netted[t.id] || 0;
        expByMonth[key] += Math.max(0, t.amount - refunded);
      }
      if (t.type === "transfer") {
        if (t._transferLeg === "out") expByMonth[key] += t.amount;
        if (t._transferLeg === "in") incByMonth[key] += t.amount;
      }
    });
      return trendMonths.map((m) => ({ month: m.label, key: m.key, thu: incByMonth[m.key], chi: expByMonth[m.key] }));
  }, [trendFilteredTxs, trendMonths, refunds]);

  // Trục dọc chia bước tròn (0,5 / 1 / 2 / 2,5 / 5 × 10^n) để nhãn không bị lặp "2tr, 2tr"
  const trendTicks = useMemo(() => {
    const max = Math.max(1, ...trendMonthlyData.map((d) => Math.max(d.thu, d.chi)));
    const raw = max / 4, p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= raw);
    const top = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = 0; v <= top + step / 2; v += step) ticks.push(v);
    return ticks;
  }, [trendMonthlyData]);

  // Danh sách chi tiết theo tháng, cùng cách tính với biểu đồ
  const trendMonthGroups = useMemo(() => {
    return trendMonths.slice().reverse().map((m) => {
      const rows = [];
      trendFilteredTxs.forEach((t) => {
        if (t.effCostMonth !== m.key) return;
        let sign, amt = t.amount, label = t.note || t.vendor || t.category || "—";
        if (t.type === "income") sign = "+";
        else if (t.type === "expense") { sign = "-"; amt = Math.max(0, t.amount - (refunds.netted[t.id] || 0)); }
        else {
          sign = t._transferLeg === "in" ? "+" : "-";
          const other = accById(t._transferLeg === "in" ? t.accountId : t.toAccountId)?.name || "?";
          label = `${t._transferLeg === "in" ? "Nhận từ" : "Chuyển sang"} ${other}${t.note ? " · " + t.note : ""}`;
        }
        rows.push({ key: t.id + (t._transferLeg || ""), id: t.id, refund: !!t.refundForTxId, date: t.date, sign, amt, label, color: t.type === "transfer" ? COLORS.transfer : sign === "+" ? COLORS.accent : COLORS.expense });
      });
      rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
      const thu = rows.filter((r) => r.sign === "+" && !r.refund).reduce((s, r) => s + r.amt, 0);
      const chi = rows.reduce((s, r) => s + (r.sign === "-" ? r.amt : r.refund ? -r.amt : 0), 0);
      return { ...m, rows, thu, chi };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trendFilteredTxs, trendMonths, refunds, accounts]);

   const byCategory = useMemo(() => {
    const exp = {}, inc = {};
    filteredTxs.forEach((t) => {
      if (t.type === "expense") exp[t.category] = (exp[t.category] || 0) + t.amount;
      if (t.type === "income") {
        if (t.refundForTxId) {
          // Hoàn tiền giảm chi của danh mục gốc, không tính là thu nhập
          const cat = txById[t.refundForTxId]?.category || "Hoàn tiền";
          exp[cat] = (exp[cat] || 0) - t.amount;
        } else inc[t.category] = (inc[t.category] || 0) + t.amount;
      }
    });
    return { exp, inc };
  }, [filteredTxs, txById]);

    const refundsByOriginalTxIdAll = useMemo(() => {
    const raw = {};
    txs.filter((t) => t.type === "income" && t.refundForTxId).forEach((t) => {
      if (!raw[t.refundForTxId]) raw[t.refundForTxId] = [];
      raw[t.refundForTxId].push(t);
    });
    const g = {};
    Object.entries(raw).forEach(([origId, refunds]) => {
      const orig = txs.find((x) => x.id === origId);
      if (!orig) return;
      const total = refunds.reduce((s, r) => s + r.amount, 0);
      const isFull = total >= orig.amount;
      const withNames = refunds.map((r) => ({ ...r, diffAccountName: r.accountId !== orig.accountId ? (accById(r.accountId)?.name || "TK khác") : null }));
      const sameAccountOnly = withNames.every((r) => !r.diffAccountName);
      g[origId] = { list: withNames, isFull, showDetail: !(isFull && sameAccountOnly && withNames.length === 1) };
    });
    return g;
  }, [txs, accounts]);

  // Dòng hoàn tiền chỉ được ẩn (để hiện lồng dưới giao dịch gốc) khi giao dịch gốc
  // cũng nằm trong khoảng báo cáo VÀ cùng nhóm (tài khoản / thành viên). Nếu không,
  // hiện nó như một dòng riêng để khoản hoàn không bị mất khỏi báo cáo.
  const filteredTxById = useMemo(() => {
    const g = {};
    filteredTxs.forEach((t) => { g[t.id] = t; });
    return g;
  }, [filteredTxs]);
  const isNestedRefund = (t, sameGroup) => {
    if (!(t.type === "income" && t.refundForTxId)) return false;
    if (t.splitGroupId) return false; // nằm trong khoản thu gộp → giữ trong nhóm để tổng nhóm đúng
    const orig = filteredTxById[t.refundForTxId];
    return !!orig && sameGroup(orig);
  };

  // Danh sách chi của 1 danh mục / NCC, kèm khoản hoàn mà khoản chi gốc không nằm trong kỳ báo cáo
  const expenseRowsOf = (match) => filteredTxs.filter((t) => {
    if (t.type === "expense") return match(t);
    if (!t.refundForTxId || filteredTxById[t.refundForTxId]) return false;
    return match(txById[t.refundForTxId] || { category: "Hoàn tiền" });
  });

  const byVendor = useMemo(() => {
    const g = {};
    filteredTxs.forEach((t) => {
      if (t.type === "expense" && t.vendor) g[t.vendor] = (g[t.vendor] || 0) + t.amount;
      const v = t.refundForTxId && txById[t.refundForTxId]?.vendor;
      if (v) g[v] = (g[v] || 0) - t.amount;
    });
    return g;
  }, [filteredTxs, txById]);

  const pieExpense = useMemo(() => Object.entries(byCategory.exp).map(([name, value]) => ({ name, value })).filter((d) => d.value > 0), [byCategory]);
  const pieIncome = useMemo(() => Object.entries(byCategory.inc).map(([name, value]) => ({ name, value })), [byCategory]);

  const refundCandidates = useMemo(() => {
    const q = refundSearchQuery.trim().toLowerCase();
    if (!q) return [];
    const qDigits = q.replace(/[^\d]/g, "");
    return txs
      .filter((t) => t.type === "expense")
      .filter((t) => {
        const matchAmount = qDigits && String(t.amount).includes(qDigits);
        const matchText = [t.note, t.category, t.vendor, t.member].some((f) => (f || "").toLowerCase().includes(q));
        return matchText || matchAmount;
      })
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, 8);
  }, [txs, refundSearchQuery]);

  const selectedRefundTx = useMemo(() => txs.find((t) => t.id === refundForTxId) || null, [txs, refundForTxId]);

  // Chi theo danh mục của 1 tháng chi phí, đã trừ hoàn tiền (dùng cho hạn mức)
  const expenseByCatOfMonth = (key) => {
    const g = {};
    txs.forEach((t) => {
      if (t.type !== "expense" || t.effCostMonth !== key) return;
      g[t.category] = (g[t.category] || 0) + Math.max(0, t.amount - (refunds.netted[t.id] || 0));
    });
    refunds.moved.forEach(({ refund, orig }) => {
      if (refund.effCostMonth === key && orig) g[orig.category] = (g[orig.category] || 0) - refund.amount;
    });
    Object.keys(g).forEach((c) => { g[c] = Math.max(0, g[c]); });
    return g;
  };
  const thisMonth = todayISO().slice(0, 7);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const currentMonthExpenseByCat = useMemo(() => expenseByCatOfMonth(thisMonth), [txs, refunds, thisMonth]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lastMonthExpenseByCat = useMemo(() => expenseByCatOfMonth(addMonths(thisMonth, -1)), [txs, refunds, thisMonth]);

  const rangeBounds = useMemo(() => {
    let a = dateFrom || null, b = dateTo || null;
    if (a && !b) b = a;
    if (b && !a) a = b;
    if (a && b && a > b) [a, b] = [b, a];
    return [a, b];
  }, [dateFrom, dateTo]);
  const matchPeriod = (d) => {
    if (txPeriod !== "range") return inPeriod(d, txPeriod);
    const [a, b] = rangeBounds;
    return (!a || d >= a) && (!b || d <= b);
  };
  function setRangeDate(which, v) {
    const from = which === "from" ? v : dateFrom;
    const to = which === "to" ? v : dateTo;
    if (from && to && from > to) {
      setDateFrom(to); setDateTo(from);
      showToast("Đã đổi chỗ: ngày bắt đầu phải trước ngày kết thúc");
      return;
    }
    setDateFrom(from); setDateTo(to);
  }
  function applyDatePreset(k) {
    const today = todayISO();
    if (k === "yesterday") { setDateFrom(addDaysStr(today, -1)); setDateTo(""); }
    if (k === "7d") { setDateFrom(addDaysStr(today, -6)); setDateTo(today); }
    if (k === "30d") { setDateFrom(addDaysStr(today, -29)); setDateTo(today); }
    if (k === "lastMonth") {
      const d = new Date(today + "T00:00:00");
      setDateFrom(toISODate(new Date(d.getFullYear(), d.getMonth() - 1, 1)));
      setDateTo(toISODate(new Date(d.getFullYear(), d.getMonth(), 0)));
    }
  }

  const periodTxs = useMemo(() => txs.filter((t) => t.type !== "transfer" && matchPeriod(t.date)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [txs, txPeriod, rangeBounds]);
const periodIncome = periodTxs.filter((t) => t.type === "income" && !t.refundForTxId).reduce((s, t) => s + t.amount, 0);
const periodExpense = periodTxs.filter((t) => t.type === "expense").reduce((s, t) => s + Math.max(0, t.amount - (refundTotalByOrigAllTime[t.id] || 0)), 0);
  
  const groupTotalsBySplitId = useMemo(() => {
    const g = {};
    txs.forEach((t) => {
      if (t.splitGroupId) g[t.splitGroupId] = (g[t.splitGroupId] || 0) + t.amount;
    });
    return g;
  }, [txs]);

  const recentList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
      return txs.filter((t) => {
        if (!matchPeriod(t.date)) return false;
        if (!q) return true;
        const qDigits = q.replace(/[^\d]/g, "");
        const amountStr = String(t.amount || "");
        const groupAmountStr = t.splitGroupId ? String(groupTotalsBySplitId[t.splitGroupId] || "") : "";
        const matchAmount = qDigits && (amountStr.includes(qDigits) || groupAmountStr.includes(qDigits));
        const matchText = [t.note, t.category, t.vendor, t.member].some((f) => (f || "").toLowerCase().includes(q));
        return matchText || matchAmount;
      });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [txs, txPeriod, rangeBounds, searchQuery, groupTotalsBySplitId]);

    const recentListByDate = useMemo(() => {
    const groups = [];
    const map = {};
    recentList.forEach((t) => {
      if (!map[t.date]) {
        map[t.date] = { date: t.date, txs: [], income: 0, expense: 0 };
        groups.push(map[t.date]);
      }
      map[t.date].txs.push(t);
      if (t.type === "income") map[t.date].income += t.amount;
      if (t.type === "expense") map[t.date].expense += t.amount;
    });

    // Giao dịch vừa thêm / sửa nằm đầu mảng, nên xếp lại theo ngày bút toán
    groups.sort((x, y) => (x.date < y.date ? 1 : -1));

    groups.forEach((day) => {
      const seen = new Map();
      const merged = [];
      day.txs.forEach((t) => {
        if (!t.splitGroupId) { merged.push(t); return; }
        if (seen.has(t.splitGroupId)) {
          seen.get(t.splitGroupId).items.push(t);
        } else {
          const acc = accById(t.accountId);
          const g = { isGroup: true, id: t.splitGroupId, type: t.type, accountId: t.accountId, accName: acc?.name, accType: acc?.type, vendor: t.vendor, note: t.note, items: [t] };
          seen.set(t.splitGroupId, g);
          merged.push(g);
        }
      });
      merged.forEach((g) => { if (g.isGroup) decorateGroup(g); });
      day.txs = merged;
    });

    return groups;
  }, [recentList, accounts, txs]);

  const inputStyle = `
    .hide-scrollbar { scrollbar-width: none; -ms-overflow-style: none; }
    .hide-scrollbar::-webkit-scrollbar { display: none; }
  * { box-sizing: border-box; }
  html, body { overflow-x: clip; max-width: 100vw; }
  html { font-size: 18.4px; }
  input, select {
    background: ${COLORS.surface2}; border: 1px solid ${COLORS.border}; color: ${COLORS.textPrimary};
    border-radius: 6px; padding: 10px 12px; font-size: 16px; width: 100%; line-height: 1.3;
  }
  .amount-field {
    display: block; background: ${COLORS.surface2}; border: 1px solid ${COLORS.border}; color: ${COLORS.textPrimary};
    border-radius: 6px; padding: 10px 12px; font-size: 16px; width: 100%; line-height: 1.3; min-height: 42px;
    cursor: pointer; -webkit-tap-highlight-color: transparent; touch-action: manipulation;
  }

  .chip-row { -ms-overflow-style: none; scrollbar-width: none; }
  .chip-row::-webkit-scrollbar { display: none; }

  select {
    -webkit-appearance: none;
    -moz-appearance: none;
    appearance: none;
    background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%23657059' stroke-width='1.5' fill='none' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
    background-repeat: no-repeat;
    background-position: right 12px center;
    padding-right: 32px;
  }
  select option {
    background: ${COLORS.surface2};
    color: ${COLORS.textPrimary};
  }

  input[type="date"] {
    width: 100%;
    box-sizing: border-box;
    border: none;
    background: transparent;
    padding: 10px 8px;
  }

  input[type="number"] {
    -moz-appearance: textfield;
  }
  input[type="number"]::-webkit-outer-spin-button,
  input[type="number"]::-webkit-inner-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }

  .date-wrap {
    background: ${COLORS.surface2};
    border: 1px solid ${COLORS.border};
    border-radius: 6px;
    overflow: hidden;
    width: 100%;
  }
  input::placeholder { color: ${COLORS.textMuted}; }
  input:focus, select:focus { outline: none; border-color: ${COLORS.cream}; }
  .mono { font-family: 'JetBrains Mono', monospace; }
  .sans { font-family: system-ui, -apple-system, sans-serif; }
  .ledger-line { border-bottom: 1px dashed ${COLORS.border}; }
  .lbl { font-size: 12px; color: ${COLORS.textSecondary}; display:block; margin-bottom: 4px; }
`;

  const unitLabel = (u) => REPEAT_UNITS.find((x) => x.v === u)?.l || u;

    if (checkingAuth) {
      return <div style={{ minHeight: "100vh", background: "#1B211A" }} />;
    }
    if (!session) {
      return <Login />;
    }
    if (loadingData) {
      return (
        <div style={{ minHeight: "100vh", background: COLORS.bg, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <p className="sans" style={{ color: COLORS.textMuted, fontSize: 13 }}>Đang tải dữ liệu...</p>
        </div>
      );
    }

  return (
    <div style={{ fontFamily: "'Newsreader', Georgia, serif", background: COLORS.bg, color: COLORS.textPrimary }} className="min-h-screen pb-24">
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Newsreader:wght@400;500;600&family=JetBrains+Mono:wght@400;500;700&display=swap');${inputStyle}`}</style>

      <div className="px-5 pt-8 pb-4 border-b flex items-center gap-2" style={{ borderColor: COLORS.border }}>
        <div className="w-8 h-8 rounded-full flex items-center justify-center" style={{ background: COLORS.cream }}>
          <Wallet size={16} color={COLORS.bg} />
        </div>
        <h1 className="text-xl" style={{ fontWeight: 600 }}>MyMoney</h1>
      </div>

      {/* NHAP */}
      {tab === "nhap" && (
      <div className="px-5 pt-5 space-y-5">
        <div style={{ position: "sticky", top: 0, zIndex: 10, background: COLORS.bg, paddingTop: 8, paddingBottom: 8, marginBottom: 4 }}>
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex gap-2" style={{ overflowX: "auto" }}>
              {[{ v: "month", l: "Tháng này" }, { v: "week", l: "Tuần này" }, { v: "all", l: "Tất cả" }, { v: "range", l: "Chọn ngày" }].map((o) => (
                <Chip key={o.v} label={o.l} active={txPeriod === o.v} onClick={() => setTxPeriod(o.v)} />
              ))}
            </div>
            <button onClick={() => { setSearchOpen(!searchOpen); if (searchOpen) setSearchQuery(""); }} style={{ color: searchOpen ? COLORS.cream : COLORS.textMuted, flexShrink: 0 }}>
              <Search size={18} />
            </button>
          </div>
          {searchOpen && (
            <input autoFocus value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Tìm theo ghi chú, danh mục, NCC, thành viên..." className="mb-3" />
          )}
          {txPeriod === "range" && (
            <div className="mb-3 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                {[{ k: "from", l: "Từ ngày", v: dateFrom }, { k: "to", l: "Đến ngày", v: dateTo }].map((f) => (
                  <div key={f.k}>
                    {/* Hàng tiêu đề cao cố định để hai ô ngày luôn thẳng hàng, dù có nút "Bỏ trống" hay không */}
                    <div className="flex items-center justify-between" style={{ height: 28, marginBottom: 4 }}>
                      <label className="lbl" htmlFor={"date-" + f.k} style={{ marginBottom: 0 }}>{f.l}</label>
                      <button type="button" onClick={() => setRangeDate(f.k, "")} className="sans text-xs"
                        aria-label={"Bỏ trống ô " + f.l} aria-hidden={!f.v} tabIndex={f.v ? 0 : -1}
                        style={{ height: 28, color: COLORS.textMuted, visibility: f.v ? "visible" : "hidden" }}>
                        Bỏ trống
                      </button>
                    </div>
                    <input id={"date-" + f.k} type="date" value={f.v} max={todayISO()} onChange={(e) => setRangeDate(f.k, e.target.value)} style={{ minHeight: 44 }} />
                  </div>
                ))}
              </div>
              <div className="flex gap-2" style={{ overflowX: "auto" }}>
                {[{ k: "yesterday", l: "Hôm qua" }, { k: "7d", l: "7 ngày qua" }, { k: "30d", l: "30 ngày qua" }, { k: "lastMonth", l: "Tháng trước" }].map((p) => (
                  <Chip key={p.k} label={p.l} active={false} onClick={() => applyDatePreset(p.k)} />
                ))}
              </div>
              <p className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>
                {rangeBounds[0]
                  ? (rangeBounds[0] === rangeBounds[1] ? `Ngày ${fmtDate(rangeBounds[0])}` : `Từ ${fmtDate(rangeBounds[0])} đến ${fmtDate(rangeBounds[1])}`) + ` · ${recentList.length} giao dịch`
                  : "Chưa chọn ngày: đang hiện toàn bộ."}
                {" "}Chỉ nhập một ô, để trống ô còn lại = xem đúng ngày đó.
              </p>
            </div>
          )}
          <div className="flex gap-3">
            <MetricCard label="Tổng thu" value={periodIncome} color={COLORS.accent} />
            <MetricCard label="Tổng chi" value={periodExpense} color={COLORS.expense} />
          </div>
        </div>

        <div className="space-y-3">
  {recentListByDate.map((day) => (
    <div key={day.date} className="rounded-lg" style={{ background: COLORS.surface2, border: "1px solid " + COLORS.border, overflow: "hidden" }}>
      <div className="flex items-center justify-between sans" style={{ padding: "6px 12px", background: COLORS.surface, fontSize: 11, color: COLORS.textMuted }}>
        <span>{fmtDateWithWeekday(day.date)}</span>
        <span className="mono flex items-center gap-2">
          <span style={{ color: COLORS.accent }}>+{fmtVND(day.income)}</span>
          <span style={{ color: COLORS.expense }}>-{fmtVND(day.expense)}</span>
        </span>
        </div>
            <div style={{ padding: "0 12px" }}>
                {day.txs.map((t) => {
                  if (t.isGroup) return <SplitGroupRow key={t.id} group={t} onEditTx={setDetailTx} onEditGroup={(g) => openGroupEdit(g.id)} onDeleteGroup={(g) => removeGroup(g.id)} refundMap={refundsByOriginalTxIdAll} />;
                  const acc = accById(t.accountId);
                  const color = t.type === "income" ? COLORS.accent : t.type === "transfer" ? COLORS.transfer : COLORS.expense;
                  const sign = t.type === "income" ? "+" : t.type === "transfer" ? "" : "-";
                  return (
                    <div key={t.id} className="ledger-line py-3 flex items-center justify-between" style={{ gap: 12, cursor: "pointer" }} onClick={() => setDetailTx(t)}>
                      <div className="flex items-center gap-3" style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ color: COLORS.textMuted, flexShrink: 0 }}><AccIcon type={acc?.type} /></div>
                        <div style={{ minWidth: 0 }}>
                          <p className="sans text-sm" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {t.note || t.category || (t.type === "transfer" ? "Chuyển khoản" : "")}
                          </p>
                          <p className="sans text-xs" style={{ color: COLORS.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {t.type === "transfer" ? `${acc?.name} → ${accById(t.toAccountId)?.name}` : `${t.category}${t.vendor ? " · " + t.vendor : ""}`}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1" style={{ flexShrink: 0 }}>
                        <span className="mono text-sm" style={{ color }}>{sign}{fmtVND(t.amount)}</span>
                        <span className="sans text-xs" style={{ color: COLORS.textMuted }}>{acc?.name}</span>
                        <DateTags t={t} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {recentList.length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có giao dịch trong khoảng này.</p>}
        </div>
      </div>
    )}

      {/* BAO CAO */}
      {tab === "baocao" && (
        <div className="px-5 pt-5 space-y-5">
          <div className="flex gap-2 items-end" style={{ flexWrap: "nowrap" }}>
            <div style={{ flex: "1 1 0", minWidth: 0 }}>
              <label className="lbl">Từ ngày</label>
              <div style={{ width: "100%", overflow: "hidden", borderRadius: 8, border: `1px solid ${COLORS.border}`, background: COLORS.surface2 }}>
                <input type="date" value={reportFrom} onChange={(e) => setReportFrom(e.target.value)} style={{ width: "100%", minWidth: "100%", boxSizing: "border-box", background: "transparent", border: "none", color: COLORS.textPrimary, fontSize: 13, padding: "8px 6px" }} />
              </div>
            </div>
            <div style={{ flex: "1 1 0", minWidth: 0 }}>
              <label className="lbl">Đến ngày</label>
              <div style={{ width: "100%", overflow: "hidden", borderRadius: 8, border: `1px solid ${COLORS.border}`, background: COLORS.surface2 }}>
                <input type="date" value={reportTo} onChange={(e) => setReportTo(e.target.value)} style={{ width: "100%", minWidth: "100%", boxSizing: "border-box", background: "transparent", border: "none", color: COLORS.textPrimary, fontSize: 13, padding: "8px 6px" }} />
              </div>
            </div>
            <div className="flex items-center" style={{ paddingBottom: 2, flexShrink: 0, gap: 2 }}>
              <button onClick={() => shiftReportMonth(-1)} className="flex items-center justify-center" style={{ width: 26, height: 26, borderRadius: 8, border: `1px solid ${COLORS.border}`, color: COLORS.textSecondary, flexShrink: 0 }}>
                <ChevronLeft size={14} />
              </button>
              <span className="mono text-xs" style={{ color: COLORS.textPrimary, minWidth: 44, textAlign: "center", flexShrink: 0 }}>
                {pad(new Date(reportFrom + "T00:00:00").getMonth() + 1)}/{new Date(reportFrom + "T00:00:00").getFullYear()}
              </span>
              <button onClick={() => shiftReportMonth(1)} className="flex items-center justify-center" style={{ width: 26, height: 26, borderRadius: 8, border: `1px solid ${COLORS.border}`, color: COLORS.textSecondary, flexShrink: 0 }}>
                <ChevronRight size={14} />
              </button>
            </div>
          </div>

        <div className="flex gap-2">
          {[{ v: "phatsinh", l: "Theo ngày ghi nhận" }, { v: "dongtien", l: "Theo dòng tiền" }].map((o) => (
            <button key={o.v} onClick={() => setDateBasis(o.v)} className="sans flex-1 py-2.5 rounded-md text-xs"
              style={{ border: "1px solid " + (dateBasis === o.v ? COLORS.cream : COLORS.border), color: dateBasis === o.v ? COLORS.cream : COLORS.textSecondary, fontWeight: 600 }}>
              {o.l}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { v: "danhmuc", l: "Theo danh mục" },
            { v: "ncc", l: "Theo NCC" },
            { v: "tytrong", l: "Tỷ trọng" },
            { v: "taikhoan", l: "Theo tài khoản" },
            { v: "thanhvien", l: "Theo thành viên" },
            { v: "tonghop", l: "Tổng hợp tháng" },
            { v: "doichieu", l: "Đối chiếu sao kê" },
            { v: "xuhuong", l: "Xu hướng" },
          ].map((o) => <Chip key={o.v} label={o.l} active={reportView === o.v} onClick={() => setReportView(o.v)} />)}
        </div>
        
          {reportView === "danhmuc" && (
            <div className="space-y-6">
              <div>
                <p className="sans text-xs mb-2" style={{ color: COLORS.textSecondary }}>Chi tiêu theo danh mục (bấm để xem chi tiết)</p>
                {Object.entries(byCategory.exp).sort((a, b) => b[1] - a[1]).map(([cat, amt]) => {
                  const max = Math.max(1, ...Object.values(byCategory.exp));
                  const txList = expenseRowsOf((o) => o.category === cat);
                  return <CategoryRow key={cat} label={cat} amount={amt} max={max} color={COLORS.expense} txList={txList} onEditTx={setDetailTx} refundMap={refundsByOriginalTxIdAll} />;
                })}
                {Object.keys(byCategory.exp).length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có dữ liệu trong khoảng ngày đã chọn.</p>}
              </div>
              <div>
                <p className="sans text-xs mb-2" style={{ color: COLORS.textSecondary }}>Thu nhập theo danh mục (bấm để xem chi tiết)</p>
                {Object.entries(byCategory.inc).sort((a, b) => b[1] - a[1]).map(([cat, amt]) => {
                  const max = Math.max(...Object.values(byCategory.inc));
                  const txList = filteredTxs.filter((t) => t.type === "income" && !t.refundForTxId && t.category === cat);
                return <CategoryRow key={cat} label={cat} amount={amt} max={max} color={COLORS.expense} txList={txList} onEditTx={setDetailTx} />;
                })}
              </div>
            </div>
          )}

          {reportView === "tytrong" && (
            <div className="space-y-8">
              <div>
                <p className="sans text-xs mb-1" style={{ color: COLORS.textSecondary }}>Tỷ trọng chi tiêu</p>
                {pieExpense.length > 0 ? (
                  <div style={{ height: 260, position: "relative" }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={pieExpense}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={50}
                          outerRadius={({ name }) => (selectedExpenseCat === name ? 86 : 80)}
                          paddingAngle={2}
                          onClick={(d) => setSelectedExpenseCat((prev) => (prev === d.name ? null : d.name))}
                          label={({ cx, cy, midAngle, innerRadius, outerRadius, percent, name, index }) => {
                            const RADIAN = Math.PI / 180;
                            const radius = innerRadius + (outerRadius - innerRadius) * 1.3;
                            const x = cx + radius * Math.cos(-midAngle * RADIAN);
                            const y = cy + radius * Math.sin(-midAngle * RADIAN);
                            const dim = selectedExpenseCat && selectedExpenseCat !== name;
                            return (
                              <text x={x} y={y} fill={dim ? COLORS.textMuted : PIE_COLORS[index % PIE_COLORS.length]} textAnchor={x > cx ? "start" : "end"} dominantBaseline="central" fontSize={12}>
                                {`${(percent * 100).toFixed(0)}%`}
                              </text>
                            );
                          }}
                          labelLine={false}
                        >
                          {pieExpense.map((d, i) => (
                            <Cell
                              key={d.name}
                              fill={PIE_COLORS[i % PIE_COLORS.length]}
                              opacity={selectedExpenseCat && selectedExpenseCat !== d.name ? 0.3 : 1}
                              style={{ cursor: "pointer" }}
                            />
                          ))}
                        </Pie>
                        <Legend
                          onClick={(e) => setSelectedExpenseCat((prev) => (prev === e.value ? null : e.value))}
                          payload={pieExpense.map((d, i) => ({
                            value: d.name,
                            type: "square",
                            color: PIE_COLORS[i % PIE_COLORS.length],
                            id: d.name,
                          }))}
                          formatter={(value) => (
                            <span style={{ color: selectedExpenseCat === value ? COLORS.cream : COLORS.textSecondary, fontWeight: selectedExpenseCat === value ? 700 : 400 }}>
                              {value}
                            </span>
                          )}
                          wrapperStyle={{ fontSize: 11, cursor: "pointer" }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    {selectedExpenseCat && (() => {
                      const d = pieExpense.find((x) => x.name === selectedExpenseCat);
                      const total = pieExpense.reduce((s, x) => s + x.value, 0);
                      if (!d) return null;
                      return (
                        <div style={{
                          position: "absolute", top: 8, right: 4, width: 150,
                          background: COLORS.surface, border: "1px solid " + COLORS.border, borderRadius: 10,
                          padding: "8px 10px", boxShadow: "0 4px 14px rgba(0,0,0,0.4)", textAlign: "right", zIndex: 5,
                        }}>
                          <p className="sans text-xs" style={{ color: COLORS.textSecondary, wordBreak: "break-word", lineHeight: 1.3 }}>{d.name}</p>
                          <p className="mono text-sm" style={{ color: COLORS.cream, fontWeight: 700, whiteSpace: "nowrap" }}>{fmtVND(d.value)}</p>
                          <p className="sans text-xs" style={{ color: COLORS.textMuted, whiteSpace: "nowrap" }}>{((d.value / total) * 100).toFixed(1)}%</p>
                        </div>
                      );
                    })()}
                  </div>
                ) : <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có dữ liệu.</p>}
              </div>

              <div>
                <p className="sans text-xs mb-1" style={{ color: COLORS.textSecondary }}>Tỷ trọng thu nhập</p>
                {pieIncome.length > 0 ? (
                  <div style={{ height: 260, position: "relative" }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={pieIncome}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={50}
                          outerRadius={({ name }) => (selectedIncomeCat === name ? 86 : 80)}
                          paddingAngle={2}
                          onClick={(d) => setSelectedIncomeCat((prev) => (prev === d.name ? null : d.name))}
                          label={({ cx, cy, midAngle, innerRadius, outerRadius, percent, name, index }) => {
                            const RADIAN = Math.PI / 180;
                            const radius = innerRadius + (outerRadius - innerRadius) * 1.3;
                            const x = cx + radius * Math.cos(-midAngle * RADIAN);
                            const y = cy + radius * Math.sin(-midAngle * RADIAN);
                            const dim = selectedIncomeCat && selectedIncomeCat !== name;
                            return (
                              <text x={x} y={y} fill={dim ? COLORS.textMuted : PIE_COLORS[index % PIE_COLORS.length]} textAnchor={x > cx ? "start" : "end"} dominantBaseline="central" fontSize={12}>
                                {`${(percent * 100).toFixed(0)}%`}
                              </text>
                            );
                          }}
                          labelLine={false}
                        >
                          {pieIncome.map((d, i) => (
                            <Cell
                              key={d.name}
                              fill={PIE_COLORS[i % PIE_COLORS.length]}
                              opacity={selectedIncomeCat && selectedIncomeCat !== d.name ? 0.3 : 1}
                              style={{ cursor: "pointer" }}
                            />
                          ))}
                        </Pie>
                       <Legend
                          onClick={(e) => setSelectedIncomeCat((prev) => (prev === e.value ? null : e.value))}
                          payload={pieIncome.map((d, i) => ({
                            value: d.name,
                            type: "square",
                            color: PIE_COLORS[i % PIE_COLORS.length],
                            id: d.name,
                          }))}
                          formatter={(value) => (
                            <span style={{ color: selectedIncomeCat === value ? COLORS.cream : COLORS.textSecondary, fontWeight: selectedIncomeCat === value ? 700 : 400 }}>
                              {value}
                            </span>
                          )}
                          wrapperStyle={{ fontSize: 11, cursor: "pointer" }}
                        />
                      </PieChart>
                    </ResponsiveContainer>
                    {selectedIncomeCat && (() => {
                      const d = pieIncome.find((x) => x.name === selectedIncomeCat);
                      const total = pieIncome.reduce((s, x) => s + x.value, 0);
                      if (!d) return null;
                      return (
                        <div style={{
                          position: "absolute", top: 8, right: 4, width: 150,
                          background: COLORS.surface, border: "1px solid " + COLORS.border, borderRadius: 10,
                          padding: "8px 10px", boxShadow: "0 4px 14px rgba(0,0,0,0.4)", textAlign: "right", zIndex: 5,
                        }}>
                          <p className="sans text-xs" style={{ color: COLORS.textSecondary, wordBreak: "break-word", lineHeight: 1.3 }}>{d.name}</p>
                          <p className="mono text-sm" style={{ color: COLORS.cream, fontWeight: 700, whiteSpace: "nowrap" }}>{fmtVND(d.value)}</p>
                          <p className="sans text-xs" style={{ color: COLORS.textMuted, whiteSpace: "nowrap" }}>{((d.value / total) * 100).toFixed(1)}%</p>
                        </div>
                      );
                    })()}
                  </div>
                ) : <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có dữ liệu.</p>}
              </div>
            </div>
          )}

          {reportView === "taikhoan" && (
            <div className="space-y-2">
                {accounts.map((a) => {
                const d = byAccount[a.id] || { income: 0, expense: 0 };
                const txList = groupSplitTxs(filteredTxs.filter((t) => (t.accountId === a.id || t.toAccountId === a.id) && !isNestedRefund(t, (o) => o.accountId === a.id)));
                return <AccountReportCard key={a.id} account={a} data={d} balance={balances[a.id] || 0} txList={txList} onEditTx={setDetailTx} onEditGroup={(g) => openGroupEdit(g.id)} refundMap={refundsByOriginalTxIdAll} />;
              })}
            </div>
          )}

          {reportView === "thanhvien" && (
            <div className="space-y-2">
              {Object.entries(byMember).map(([m, d]) => {
                const txList = filteredTxs.filter((t) => t.type !== "transfer" && !isNestedRefund(t, (o) => (o.member || "Chưa gán thành viên") === m) && (t.member || "Chưa gán thành viên") === m);
                return <MemberReportCard key={m} member={m} data={d} txList={txList} onEditTx={setDetailTx} refundMap={refundsByOriginalTxIdAll} />;
              })}
            </div>
          )}

          {reportView === "ncc" && (
            <div>
              <p className="sans text-xs mb-2" style={{ color: COLORS.textSecondary }}>Chi tiêu theo NCC (bấm để xem chi tiết)</p>
              {Object.entries(byVendor).sort((a, b) => b[1] - a[1]).map(([ven, amt]) => {
                const max = Math.max(1, ...Object.values(byVendor));
                const txList = expenseRowsOf((o) => o.vendor === ven);
                return <CategoryRow key={ven} label={ven} amount={amt} max={max} color={COLORS.expense} txList={txList} onEditTx={setDetailTx} refundMap={refundsByOriginalTxIdAll} />;
              })}
              {Object.keys(byVendor).length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có dữ liệu NCC trong khoảng ngày đã chọn.</p>}
            </div>
          )}

          {reportView === "tonghop" && (
            <div className="space-y-4">
              {monthlyTotals.map(([key, d]) => {
                const txList = filteredTxs.filter((t) => t.type !== "transfer" && monthKey(effDate(t)) === key);
                return <MonthReportCard key={key} monthKeyStr={key} data={d} txList={txList} onEditTx={setDetailTx} />;
              })}
            </div>
          )}

{reportView === "xuhuong" && (
  <div className="space-y-4">
        {[
      { key: "category", label: "Danh mục" },
      { key: "vendor", label: "NCC" },
      { key: "account", label: "Tài khoản" },
      { key: "member", label: "Thành viên" },
    ].map((g) => (
      <div key={g.key}>
        <p className="sans text-xs mb-2" style={{ color: COLORS.textSecondary }}>{g.label}</p>
        <HScrollChipRow>
          <div style={{ flexShrink: 0 }}>
            <Chip label="Tất cả" active={trendFilters[g.key].length === 0} onClick={() => setTrendFilters((f) => ({ ...f, [g.key]: [] }))} />
          </div>
          {trendFilterOptions[g.key].map((opt) => (
            <div key={opt} style={{ flexShrink: 0 }}>
              <Chip label={opt} active={trendFilters[g.key].includes(opt)} onClick={() => toggleTrendFilter(g.key, opt)} />
            </div>
          ))}
        </HScrollChipRow>
      </div>
    ))}

    <div style={{ width: "100%", height: 340 }}>
      <ResponsiveContainer>
        <LineChart data={trendMonthlyData} margin={{ top: 28, right: 12, left: 0, bottom: 28 }}
          onClick={(e) => {
            const d = trendMonthlyData.find((x) => x.month === e?.activeLabel);
            if (d) setTrendSelMonth((cur) => (cur === d.key ? null : d.key));
          }}>
          <CartesianGrid stroke={COLORS.border} strokeDasharray="3 3" vertical={false} />
          {trendSelMonth && (() => {
            const d = trendMonthlyData.find((x) => x.key === trendSelMonth);
            return d ? <ReferenceLine x={d.month} stroke={COLORS.cream} strokeOpacity={0.08} strokeWidth={36} /> : null;
          })()}
          <XAxis dataKey="month" tick={(p) => {
            const sel = trendMonthlyData.find((x) => x.month === p.payload.value)?.key === trendSelMonth;
            return <text x={p.x} y={p.y + 14} textAnchor="middle" fontSize={13} fontWeight={sel ? 700 : 400} fill={sel ? COLORS.cream : COLORS.textSecondary}>{p.payload.value}</text>;
          }} />
          <YAxis ticks={trendTicks} domain={[0, trendTicks[trendTicks.length - 1]]} tick={{ fill: COLORS.textSecondary, fontSize: 12 }}
            tickFormatter={(v) => (v === 0 ? "0" : v >= 1e6 ? `${(v / 1e6).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}tr` : `${Math.round(v / 1000)}k`)} width={44} />
          <Tooltip formatter={(v) => fmtVND(v)} contentStyle={{ background: COLORS.surface, border: `1px solid ${COLORS.border}` }} labelStyle={{ color: COLORS.textPrimary }} />
          <Legend wrapperStyle={{ fontSize: 13 }} />
          <Line type="monotone" dataKey="thu" name="Thu" stroke={COLORS.accent} strokeWidth={2} dot={{ r: 4 }}>
            <LabelList dataKey="thu" position="top" formatter={(v) => (v > 0 ? `${(v / 1000000).toFixed(1)}` : "")} style={{ fill: COLORS.accent, fontSize: 12 }} />
          </Line>
          <Line type="monotone" dataKey="chi" name="Chi" stroke={COLORS.expense} strokeWidth={2} dot={{ r: 4 }}>
            <LabelList dataKey="chi" position="bottom" formatter={(v) => (v > 0 ? `${(v / 1000000).toFixed(1)}` : "")} style={{ fill: COLORS.expense, fontSize: 12 }} />
          </Line>
        </LineChart>
      </ResponsiveContainer>
    </div>
    <p className="sans text-center" style={{ fontSize: 11, color: COLORS.textMuted, marginTop: -8 }}>Bấm vào một tháng trên biểu đồ hoặc thẻ tháng bên dưới để chỉ xem tháng đó.</p>

    <div className="flex items-center justify-between">
      <p className="sans text-sm" style={{ fontWeight: 600 }}>Chi tiết theo tháng</p>
      {trendSelMonth
        ? <Chip label={`${trendMonths.find((m) => m.key === trendSelMonth)?.label || ""} ✕ · xem cả 6 tháng`} active onClick={() => setTrendSelMonth(null)} />
        : <span className="sans text-xs" style={{ color: COLORS.textMuted }}>{trendMonthGroups.reduce((s, g) => s + g.rows.length, 0)} giao dịch</span>}
    </div>
    <div className="space-y-2">
      {trendMonthGroups.filter((g) => !trendSelMonth || g.key === trendSelMonth).map((g) => {
        const open = trendSelMonth === g.key;
        const net = g.thu - g.chi;
        return (
          <div key={g.key} className="rounded-lg p-3" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border }}>
            <button type="button" className="w-full text-left" aria-expanded={open} onClick={() => setTrendSelMonth(open ? null : g.key)}>
              <div className="flex items-center justify-between mb-2">
                <span className="sans text-sm" style={{ fontWeight: 600 }}>{monthLabel(g.key)}</span>
                <span className="sans text-xs" style={{ color: COLORS.textMuted }}>{g.rows.length} giao dịch</span>
              </div>
              <div className="flex items-end justify-between gap-3">
                <div className="sans text-xs space-y-0.5">
                  <p style={{ color: COLORS.accent }}>Thu: {fmtVND(g.thu)}</p>
                  <p style={{ color: COLORS.expense }}>Chi: {fmtVND(g.chi)}</p>
                </div>
                <div style={{ textAlign: "right" }}>
                  <p className="sans text-xs" style={{ color: COLORS.textSecondary }}>Chênh lệch:</p>
                  <p className="mono" style={{ fontSize: 15, fontWeight: 700, color: net < 0 ? COLORS.expense : COLORS.cream }}>{fmtVND(net)}</p>
                </div>
              </div>
            </button>
            {open && (
              <div className="mt-2 pt-2 space-y-1" style={{ borderTop: "1px dashed " + COLORS.border }}>
                {g.rows.map((r) => (
                  <div key={r.key} className="flex justify-between sans text-xs" style={{ color: COLORS.textMuted, cursor: "pointer", minHeight: 28, alignItems: "center" }}
                    onClick={() => { const t = txs.find((x) => x.id === r.id); if (t) setDetailTx(t); }}>
                    <span style={{ minWidth: 0 }}>{fmtDate(r.date)} · {r.label}</span>
                    <span className="mono" style={{ color: r.color, flexShrink: 0, marginLeft: 8 }}>{r.sign}{fmtVND(r.amt)}</span>
                  </div>
                ))}
                {g.rows.length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có giao dịch.</p>}
              </div>
            )}
          </div>
        );
      })}
    </div>
  </div>
)}

          {reportView === "doichieu" && (
            <div className="space-y-4">
              {accounts.filter((a) => a.type === "credit").length === 0 ? (
                <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Chưa có thẻ tín dụng nào — thêm trong Cài đặt.</p>
              ) : (
                <>
                  <div>
                    <label className="lbl">Thẻ tín dụng</label>
                    <select
                      value={reconcileAccId || accounts.find((a) => a.type === "credit")?.id || ""}
                      onChange={(e) => setReconcileAccId(e.target.value)}
                    >
                      {accounts.filter((a) => a.type === "credit").map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </div>

                  {reconcile && (
                    <div className="space-y-2">
                      <p className="sans text-xs" style={{ color: COLORS.textMuted }}>
                        Kỳ sao kê chốt ngày {pad(reconcile.cutoff.getDate())}/{pad(reconcile.cutoff.getMonth() + 1)}/{reconcile.cutoff.getFullYear()}
                        {" · "}Hạn thanh toán {pad(reconcile.dueDate.getDate())}/{pad(reconcile.dueDate.getMonth() + 1)}/{reconcile.dueDate.getFullYear()}
                      </p>

                      <ReconcileRow label="Dư nợ đầu kỳ" value={reconcile.openingBalance} items={null} />
                      <ReconcileRow label="Dư nợ cuối kỳ" value={reconcile.closingBalance} items={reconcile.cycleItems} onSelectTx={setDetailTx} />
                      <ReconcileRow label="Dư nợ TBGD còn lại" value={reconcile.tbgdRemaining} items={reconcile.tbgdItems} onSelectTx={setDetailTx} />                      <ReconcileRow label="Dư nợ hiện tại" value={reconcile.currentBalance} items={reconcile.currentItems} onSelectTx={setDetailTx} />
                      <ReconcileRow label="Dư nợ trả góp" value={reconcile.installmentBalance} items={reconcile.installmentItems} onSelectTx={setDetailTx} />
                      <ReconcileRow label="Số dư khả dụng" value={reconcile.available} items={null} />
                      <ReconcileRow
                        label={`Số phải thanh toán kỳ này (trước ${pad(reconcile.dueDate.getDate())}/${pad(reconcile.dueDate.getMonth() + 1)})`}
                        value={reconcile.duePayment}
                        items={reconcile.cycleItems}
                        onSelectTx={setDetailTx}
                      />
                                          <div className="rounded-lg p-3" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border }}>
                        <p className="sans text-xs" style={{ color: COLORS.textSecondary, marginBottom: 8 }}>So sánh với file sao kê PDF (Sacombank, HSBC)</p>

                        <input
                          ref={stmtFileRef}
                          type="file"
                          accept="application/pdf"
                          style={{ display: "none" }}
                          onChange={(e) => e.target.files[0] && handleStatementUpload(e.target.files[0])}
                        />
                        <button
                          onClick={() => stmtFileRef.current?.click()}
                          className="w-full py-2.5 rounded-md sans text-xs flex items-center justify-center gap-2"
                          style={{ border: "1px dashed " + COLORS.border, color: COLORS.textSecondary }}
                        >
                          <Upload size={14} /> {stmtLoading ? "Đang đọc file..." : stmtFileName ? stmtFileName : "Tải file PDF sao kê lên"}
                        </button>

                        {stmtError && <p className="sans text-xs" style={{ color: COLORS.expense, marginTop: 8 }}>{stmtError}</p>}

                        {stmtNeedsPassword && (
                          <div className="flex gap-2" style={{ marginTop: 8 }}>
                            <input
                              type="password"
                              value={stmtPasswordInput}
                              onChange={(e) => setStmtPasswordInput(e.target.value)}
                              placeholder="Nhập mật khẩu file PDF"
                              className="flex-1 sans text-xs px-2 py-2 rounded-md"
                              style={{ border: "1px solid " + COLORS.border, background: COLORS.bg, color: COLORS.textPrimary }}
                            />
                            <button
                              onClick={() => handleStatementUpload(stmtPendingFile, stmtPasswordInput)}
                              className="sans text-xs px-3 py-2 rounded-md"
                              style={{ background: COLORS.accent, color: COLORS.bg, fontWeight: 600 }}
                            >
                              Mở file
                            </button>
                          </div>
                        )}

                        {stmtMatch && (
                          <div className="space-y-3" style={{ marginTop: 12 }}>
                            <div className="flex justify-between sans text-xs" style={{ color: COLORS.textMuted }}>
                              <span>Ngân hàng: {stmtBank === "sacombank" ? "Sacombank" : "HSBC"}</span>
                              <span>Khớp {stmtMatch.matched.length}/{stmtRows.length}</span>
                            </div>

                            {stmtMatch.missingInApp.length > 0 && (
                              <div>
                                <p className="sans text-xs" style={{ color: COLORS.warn, fontWeight: 600, marginBottom: 4 }}>
                                  Thiếu trong app ({stmtMatch.missingInApp.length})
                                </p>
                                {stmtMatch.missingInApp.map((r, i) => (
                                  <StatementGapRow key={i} row={r} tone="missingApp" actionLabel="+ Tạo GD" onAction={() => startTxFromStatement(r, reconcile.acc.id)} />
                                ))}
                              </div>
                            )}

                            {stmtMatch.missingInStatement.filter((_, i) => !stmtDismissed.has(i)).length > 0 && (
                              <div>
                                <p className="sans text-xs" style={{ color: COLORS.expense, fontWeight: 600, marginBottom: 4 }}>
                                  Thiếu trong sao kê ({stmtMatch.missingInStatement.filter((_, i) => !stmtDismissed.has(i)).length})
                                </p>
                                {stmtMatch.missingInStatement.map((u, i) => (
                                  stmtDismissed.has(i) ? null : (
                                    <StatementGapRow
                                      key={i}
                                      row={{ date: u.tx ? u.tx.date : u.children?.[0]?.tx?.date, amount: u.amount, label: u.label }}
                                      tone="missingStatement"
                                      actionLabel="Bỏ qua"
                                      onAction={() => setStmtDismissed((prev) => new Set(prev).add(i))}
                                    />
                                  )
                                ))}
                              </div>
                            )}

                            {stmtMatch.matched.length > 0 && (
                              <div>
                                <p className="sans text-xs" style={{ color: COLORS.accent, fontWeight: 600, marginBottom: 4 }}>
                                  Đã khớp ({stmtMatch.matched.length})
                                </p>
                                {stmtMatch.matched.map((pair, i) => (
                                  <StatementMatchedRow key={i} pair={pair} />
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* NGAN SACH */}
      {tab === "ngansach" && (
        <div className="px-5 pt-5 space-y-5">
          <div className="grid grid-cols-2 gap-2">
            {[{ v: "hanmuc", l: "Hạn mức chi" }, { v: "kehoach", l: "Kế hoạch tháng" }].map((o) => (
              <button key={o.v} type="button" onClick={() => setBudgetView(o.v)} aria-pressed={budgetView === o.v} className="sans text-sm rounded-lg"
                style={{ minHeight: 44, fontWeight: 600, border: "1px solid " + (budgetView === o.v ? COLORS.cream : COLORS.border), background: budgetView === o.v ? COLORS.surface2 : "transparent", color: budgetView === o.v ? COLORS.cream : COLORS.textSecondary }}>
                {o.l}
              </button>
            ))}
          </div>
          {budgetView === "kehoach" ? (
            <CashflowPlanSection txs={txs} accounts={accounts} recurring={recurring} />
          ) : (
          <Section
            title={`Ngân sách theo danh mục (Tháng ${pad(new Date().getMonth() + 1)}/${new Date().getFullYear()})`}
            right={
              <button
                onClick={applyParetoBudgets}
                className="sans text-xs px-2 py-1 rounded"
                style={{ border: "1px solid " + COLORS.border, color: COLORS.textSecondary }}
              >
                Tự động theo tháng trước (80/20)
              </button>
            }
          >
            <BudgetPaceView
              budgets={budgets}
              currentMonthExpenseByCat={currentMonthExpenseByCat}
              lastMonthExpenseByCat={lastMonthExpenseByCat}
              txs={txs}
              onEdit={startEditBudget}
              onRemove={removeBudget}
            />
          </Section>
          )}
           </div>
      )}

      {tab === "dinhky" && (
        <div className="px-5 pt-5 space-y-7">
          <Section
            title="Chi phí định kỳ"
            right={upcomingByUnit.month > 0 && (
              <span className="sans" style={{ fontSize: 14, color: COLORS.textSecondary }}>
                Tháng tới: <span className="mono" style={{ color: COLORS.accent, fontSize: 16, fontWeight: 700 }}>{fmtVND(upcomingByUnit.month)}</span>
              </span>
            )}
          >
            {pendingRecurring.length > 0 && (
              <div className="rounded-lg p-3 mb-3" style={{ background: "#332A1C", border: "1px solid " + COLORS.expense }}>
                <p className="sans text-xs" style={{ color: COLORS.expense, fontWeight: 600 }}>
                  {pendingRecurring.length} khoản đến hạn chưa ghi nhận
                </p>
              </div>
            )}
            <div className="sans text-xs mb-3 space-y-1" style={{ color: COLORS.textSecondary }}>
              {upcomingByUnit.week > 0 && <p>Tuần tiếp theo: <span className="mono" style={{ color: COLORS.cream }}>{fmtVND(upcomingByUnit.week)}</span></p>}
              {upcomingByUnit.year > 0 && <p>Năm tiếp theo: <span className="mono" style={{ color: COLORS.cream }}>{fmtVND(upcomingByUnit.year)}</span></p>}
            </div>
            <div className="space-y-4">
              {(() => {
                // Khoản đang chạy ở trên; đã hoàn thành / tạm dừng gom xuống cuối, mặc định thu gọn
                const isDone = (r) => r.cycleCount > 0 && r.doneCount >= r.cycleCount;
                const running = recurring.filter((r) => r.isActive !== false && !isDone(r));
                const pausedItems = recurring.filter((r) => r.isActive === false && !isDone(r));
                const doneItems = recurring.filter(isDone);
                const installmentItems = running.filter((r) => r.isInstallment);
                const fixedItems = running.filter((r) => !r.isInstallment);
                const renderCard = (r) => {
                  const done = r.cycleCount > 0 && r.doneCount >= r.cycleCount;
                  const acc = accById(r.accountId);
                  const pending = !done && nextDueDate(r, acc) <= new Date();
                  const txList = txs.filter((t) => t.recurringId === r.id).sort((a, b) => (a.date < b.date ? 1 : -1));
                  return (
                    <RecurringItemCard
                      key={r.id}
                      r={r} acc={acc} done={done} pending={pending} txList={txList}
                      unitLabel={unitLabel}
                      onEdit={startEditRecurring} onRemove={removeRecurring}
                      onToggleActive={toggleRecurringActive}
                      onLog={(r) => logRecurring(r)}
                      onEditTx={(t) => { setTab("nhap"); startEditTx(t); }}
                    />
                  );
                };
                const monthTotal = (items) => items.reduce((sum, r) => (r.repeatUnit === "month" ? sum + r.amount : sum), 0);
                const installmentMonthTotal = monthTotal(installmentItems);
                const fixedMonthTotal = monthTotal(fixedItems);
                return (
                  <>
                    {installmentItems.length > 0 && (
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <p className="sans text-xs" style={{ color: COLORS.cream, letterSpacing: 1, textTransform: "uppercase" }}>Trả góp</p>
                          {installmentMonthTotal > 0 && <span className="mono text-xs" style={{ color: COLORS.cream }}>{fmtVND(installmentMonthTotal)}</span>}
                        </div>
                        <div className="space-y-2">{installmentItems.map(renderCard)}</div>
                      </div>
                    )}
                    {fixedItems.length > 0 && (
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <p className="sans text-xs" style={{ color: COLORS.textSecondary, letterSpacing: 1, textTransform: "uppercase" }}>Chi phí cố định</p>
                          {fixedMonthTotal > 0 && <span className="mono text-xs" style={{ color: COLORS.textSecondary }}>{fmtVND(fixedMonthTotal)}</span>}
                        </div>
                        <div className="space-y-2">{fixedItems.map(renderCard)}</div>
                      </div>
                    )}
                    {pausedItems.length + doneItems.length > 0 && (
                      <div>
                        <button type="button" onClick={() => setRecArchiveOpen((o) => !o)} aria-expanded={recArchiveOpen}
                          className="w-full flex items-center gap-3 text-left rounded-xl"
                          style={{ minHeight: 60, padding: "10px 12px", background: COLORS.surface, border: "1px dashed " + COLORS.border, color: COLORS.textMuted, opacity: 0.9 }}>
                          <span className="flex-1 min-w-0">
                            <span className="sans text-sm block">Đã hoàn thành & tạm dừng</span>
                            <span className="sans block" style={{ fontSize: 12 }}>{doneItems.length} hoàn thành · {pausedItems.length} tạm dừng</span>
                          </span>
                          <span className="sans text-xs">{pausedItems.length + doneItems.length}</span>
                          <ChevronRight size={16} style={{ transform: recArchiveOpen ? "rotate(90deg)" : "none", transition: "transform .2s", flexShrink: 0 }} />
                        </button>
                        {recArchiveOpen && (
                          <div className="rounded-xl overflow-hidden mt-2" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border }}>
                            {pausedItems.length > 0 && (
                              <>
                                <div className="sans flex items-center gap-2" style={{ padding: "10px 12px", background: "rgba(217,162,75,.12)", borderBottom: "1px solid " + COLORS.border, color: COLORS.warn, fontSize: 14, fontWeight: 700 }}>
                                  <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 999, background: COLORS.warn }} /> Tạm dừng · {pausedItems.length} khoản
                                </div>
                                {pausedItems.map((r) => (
                                  <div key={r.id} className="flex items-center gap-3" style={{ padding: "10px 12px", borderBottom: "1px solid " + COLORS.border }}>
                                    <div className="flex-1 min-w-0">
                                      <p className="sans text-sm">{r.name}</p>
                                      <p className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>
                                        {fmtVND(r.amount)} · {accById(r.accountId)?.name || "—"} · {r.cycleCount > 0 ? `${r.doneCount}/${r.cycleCount} chu kỳ` : `đã ghi ${r.doneCount} lần`}
                                      </p>
                                    </div>
                                    <button type="button" onClick={() => toggleRecurringActive(r)} className="sans text-sm rounded-md px-3"
                                      style={{ minHeight: 40, border: "1px solid " + COLORS.accent, color: COLORS.accent, flexShrink: 0 }}>Kích hoạt lại</button>
                                  </div>
                                ))}
                              </>
                            )}
                            {doneItems.length > 0 && (
                              <>
                                <div className="sans flex items-center gap-2" style={{ padding: "10px 12px", background: "rgba(139,174,102,.12)", borderBottom: "1px solid " + COLORS.border, color: COLORS.accent, fontSize: 14, fontWeight: 700 }}>
                                  <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 999, background: COLORS.accent }} /> Đã hoàn thành · {doneItems.length} khoản
                                </div>
                                <div className="rounded-lg" style={{ margin: 8, border: "1px dashed " + COLORS.border, opacity: 0.6 }}>
                                  {doneItems.map((r, i) => (
                                    <div key={r.id} className="flex items-center gap-3" style={{ padding: "10px 12px", borderTop: i ? "1px dashed " + COLORS.border : "none" }}>
                                      <div className="flex-1 min-w-0">
                                        <p className="sans text-sm">{r.name}</p>
                                        <p className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>{fmtVND(r.amount)}/kỳ · {accById(r.accountId)?.name || "—"} · từ {fmtDate(r.startDate)}</p>
                                      </div>
                                      <span className="sans text-xs" style={{ flexShrink: 0 }}>{r.doneCount}/{r.cycleCount} ✓</span>
                                    </div>
                                  ))}
                                </div>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    {recurring.length === 0 && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Chưa có khoản định kỳ — thêm trong Cài đặt.</p>}
                  </>
                );
              })()}
            </div>
          </Section>
        </div>
      )}

      {/* TAI KHOAN */}
      {tab === "taikhoan" && (
        <div className="px-5 pt-5 space-y-5">
          <div className="flex gap-3">
            <MetricCard label="Tổng tài sản" value={netWorth} color={COLORS.cream} />
            <MetricCard label="Tổng khoản nợ" value={liabilities} color={COLORS.expense} />
          </div>
          <div className="space-y-3">
           {accounts.map((a) => (
            <div key={a.id} className="rounded-lg p-3" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border }}>
              <div className="flex items-center justify-between" style={{ gap: 12 }}>
                <div className="flex items-center gap-3" style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ flexShrink: 0 }}><AccIcon type={a.type} size={18} color={COLORS.cream} /></div>
                  <div style={{ minWidth: 0 }}>
                    <p className="sans text-sm" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name}</p>
                    <p className="sans text-xs" style={{ color: COLORS.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {ACCOUNT_TYPES.find((t) => t.value === a.type)?.label}
                      {a.type === "credit" && ` · Chốt sao kê ${a.statementDay} · Hạn TT ${a.dueDay}${a.dueMonthOffset === 0 ? " (cùng tháng)" : " (tháng sau)"}`}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-3" style={{ flexShrink: 0 }}>
                  <button onClick={() => startEditAccount(a)} style={{ color: COLORS.textMuted }}><Pencil size={14} /></button>
                  <button onClick={() => removeAccount(a.id)} style={{ color: COLORS.textMuted }}><Trash2 size={14} /></button>
                </div>
              </div>

              {a.type === "credit" ? (
                <div className="flex justify-between sans text-xs mt-2">
                  <span className="mono" style={{ color: COLORS.cream }}>Khả dụng: {fmtVND((a.creditLimit || 0) - Math.max(0, -(balances[a.id] || 0)) - (installmentReserved[a.id] || 0))}</span>
                  <span style={{ color: COLORS.expense }}>Dư nợ: {fmtVND(Math.max(0, -(balances[a.id] || 0)))}</span>
                </div>
              ) : (
                <p className="mono text-sm mt-2" style={{ color: COLORS.cream, textAlign: "right" }}>Số dư: {fmtVND(balances[a.id] || 0)}</p>
              )}

              <label className="sans text-xs flex items-center gap-2 mt-2" style={{ color: COLORS.textSecondary }}>
                <input type="checkbox" checked={a.includeNetWorth} onChange={() => toggleNetWorth(a.id)} style={{ width: "auto" }} />
                Tính vào tổng tài sản
              </label>
            </div>
          ))}
          </div>
          <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Cần thêm tài khoản mới? Vào tab Cài đặt.</p>
        </div>
      )}

      {/* CAI DAT */}
      {tab === "caidat" && (
        <div className="px-5 pt-5">
          {setScreen === null ? (
            <div className="space-y-5">
              {[
                { t: "Danh sách dùng khi nhập", rows: [
                  { k: "mem", I: Users, n: "Thành viên", sub: members.join(", ") || "Chưa có", c: members.length },
                  { k: "cat", I: PieChartIcon, n: "Danh mục", sub: `${expenseCats.length} chi tiêu · ${incomeCats.length} thu nhập`, c: expenseCats.length + incomeCats.length },
                  { k: "ven", I: Landmark, n: "Nhà cung cấp (NCC)", sub: vendors.length ? vendors.slice(0, 3).join(", ") + (vendors.length > 3 ? "…" : "") : "Chưa có", c: vendors.length },
                ] },
                { t: "Tiền và kế hoạch", rows: [
                  { k: "acc", I: Wallet, n: "Tài khoản", sub: accounts.map((a) => a.name).join(", ") || "Chưa có", c: accounts.length },
                  { k: "bud", I: PiggyBank, n: "Ngân sách tháng", sub: budgets.length ? `Tổng hạn mức ${fmtVND(budgets.reduce((s, b) => s + Number(b.limit || 0), 0))}/tháng` : "Chưa đặt", c: budgets.length },
                  { k: "rec", I: Repeat, n: "Khoản định kỳ", sub: `${recurring.filter((r) => r.isActive).length} đang chạy`, c: recurring.length },
                ] },
                { t: "Sổ sách", rows: [
                  { k: "close", I: FileText, n: "Chốt số liệu cuối năm", sub: "Ghi số dư 31/12 làm biên bản", c: "" },
                  { k: "trash", I: Trash2, n: "Giao dịch đã xóa", sub: "Xem và khôi phục", c: "" },
                ] },
              ].map((grp) => (
                <div key={grp.t}>
                  <p className="sans text-xs mb-1.5" style={{ color: COLORS.textSecondary, fontWeight: 600 }}>{grp.t}</p>
                  <div className="rounded-xl overflow-hidden" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border }}>
                    {grp.rows.map((r, i) => (
                      <button key={r.k} type="button" onClick={() => setSetScreen(r.k)} className="w-full flex items-center gap-3 text-left"
                        style={{ minHeight: 60, padding: "10px 12px", borderTop: i ? "1px solid " + COLORS.border : "none" }}>
                        <span className="flex items-center justify-center" style={{ width: 34, height: 34, borderRadius: 9, background: COLORS.surface2, color: COLORS.cream, flexShrink: 0 }}><r.I size={17} /></span>
                        <span className="flex-1 min-w-0">
                          <span className="sans text-sm block" style={{ color: COLORS.textPrimary }}>{r.n}</span>
                          <span className="sans block" style={{ fontSize: 12, color: COLORS.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.sub}</span>
                        </span>
                        <span className="sans text-xs" style={{ color: COLORS.textSecondary }}>{r.c}</span>
                        <ChevronRight size={16} style={{ color: COLORS.textMuted, flexShrink: 0 }} />
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <div>
                <p className="sans text-xs mb-1.5" style={{ color: COLORS.textSecondary, fontWeight: 600 }}>Đăng nhập</p>
                <div className="rounded-xl flex items-center gap-3" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border, minHeight: 60, padding: "10px 12px" }}>
                  <span className="flex items-center justify-center" style={{ width: 34, height: 34, borderRadius: 9, background: COLORS.surface2, color: COLORS.cream, flexShrink: 0 }}><Settings size={17} /></span>
                  <span className="flex-1 min-w-0 sans text-sm" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{session?.user?.email || "Đang đăng nhập"}</span>
                  <button type="button" onClick={() => supabase.auth.signOut()} className="sans text-sm px-2" style={{ minHeight: 40, color: COLORS.expense }}>Đăng xuất</button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <button type="button" onClick={() => { setSetScreen(null); setAccFormOpen(false); setRecFormOpen(false); }} className="sans text-sm flex items-center gap-1" style={{ minHeight: 44, color: COLORS.cream }}>
                  <ChevronLeft size={18} /> Cài đặt
                </button>
                <h2 className="text-xl" style={{ fontWeight: 600 }}>{SET_SCREENS[setScreen]?.t}</h2>
                {SET_SCREENS[setScreen]?.d && <p className="sans text-xs mt-1" style={{ color: COLORS.textSecondary, lineHeight: 1.5 }}>{SET_SCREENS[setScreen].d}</p>}
              </div>
              <div className="rounded-xl p-4" style={{ background: COLORS.surface, border: "1px solid " + COLORS.border }}>
              {setScreen === "mem" && (
                <>
                  {setRows(members.map((m) => ({ key: m, label: m, onEdit: () => renameMember(m), onRemove: () => removeMember(m) })))}
                  <div className="flex gap-2 mt-3">
                    <input placeholder="Thêm thành viên" value={newMemberName} onChange={(e) => setNewMemberName(e.target.value)} />
                    <button onClick={addMember} className="sans px-4 rounded-md" style={{ border: "1px solid " + COLORS.cream, color: COLORS.cream, flexShrink: 0 }}>Thêm</button>
                  </div>
                </>
              )}
              {setScreen === "cat" && (<>
            <div className="flex gap-2 mb-3">
              {[{ v: "expense", l: `Chi tiêu (${expenseCats.length})` }, { v: "income", l: `Thu nhập (${incomeCats.length})` }].map((o) => (
                <Chip key={o.v} label={o.l} active={newCatType === o.v} onClick={() => setNewCatType(o.v)} />
              ))}
            </div>
            {setRows((newCatType === "income" ? incomeCats : expenseCats).map((c) => ({ key: c, label: c, onEdit: () => renameCategory(c, newCatType), onRemove: () => removeCategory(c, newCatType) })))}
            <div className="flex gap-2">
              <input placeholder={`Thêm danh mục ${newCatType === "income" ? "thu nhập" : "chi tiêu"}`} value={newCatName} onChange={(e) => setNewCatName(e.target.value)} />
              <button onClick={addCategory} className="sans px-4 rounded-md" style={{ border: "1px solid " + COLORS.cream, color: COLORS.cream, flexShrink: 0 }}>Thêm</button>
            </div>
          </>)}
              {setScreen === "ven" && (
                <>
                  {setRows(vendors.map((v) => ({ key: v, label: v, onEdit: () => renameVendor(v), onRemove: () => removeVendor(v) })))}
                  <div className="flex gap-2 mt-3">
                    <input placeholder="Thêm NCC" value={newVendorName} onChange={(e) => setNewVendorName(e.target.value)} />
                    <button onClick={addVendor} className="sans px-4 rounded-md" style={{ border: "1px solid " + COLORS.cream, color: COLORS.cream, flexShrink: 0 }}>Thêm</button>
                  </div>
                </>
              )}
              {setScreen === "acc" && (accFormOpen || editingAccId ? (<>
                <p className="sans text-sm mb-3" style={{ fontWeight: 600 }}>{editingAccId ? "Sửa tài khoản" : "Thêm tài khoản"}</p>
            <div className="space-y-2">
              <input placeholder="Tên tài khoản" value={newAcc.name} onChange={(e) => setNewAcc({ ...newAcc, name: e.target.value })} />
              <select value={newAcc.type} onChange={(e) => setNewAcc({ ...newAcc, type: e.target.value })}>
                {ACCOUNT_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
             {newAcc.type === "credit" && (
                <>
                  <div className="flex gap-2">
                    <div className="flex-1"><label className="lbl">Ngày chốt sao kê</label><input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={2} value={newAcc.statementDay} onChange={(e) => setNewAcc({ ...newAcc, statementDay: e.target.value.replace(/[^\d]/g, "") })} /></div>
                    <div className="flex-1"><label className="lbl">Ngày hạn TT</label><input type="text" inputMode="numeric" pattern="[0-9]*" maxLength={2} value={newAcc.dueDay} onChange={(e) => setNewAcc({ ...newAcc, dueDay: e.target.value.replace(/[^\d]/g, "") })} /></div>
                  </div>
                  <div>
                    <label className="lbl">Hạn thanh toán rơi vào</label>
                    <select value={newAcc.dueMonthOffset} onChange={(e) => setNewAcc({ ...newAcc, dueMonthOffset: Number(e.target.value) })}>
                      <option value={0}>Cùng tháng chốt sao kê</option>
                      <option value={1}>Tháng sau (mặc định)</option>
                    </select>
                  </div>
                  <div><label className="lbl">Hạn mức tín dụng</label><AmountInput value={newAcc.creditLimit} onChange={(v) => setNewAcc({ ...newAcc, creditLimit: v })} /></div>
                </>
              )}

              <label className="sans text-xs flex items-center gap-2" style={{ color: COLORS.textSecondary }}>
                <input type="checkbox" checked={newAcc.includeNetWorth} onChange={(e) => setNewAcc({ ...newAcc, includeNetWorth: e.target.checked })} style={{ width: "auto" }} />
                Tính vào tổng tài sản
              </label>
              <div><label className="lbl">Số dư đầu kỳ</label><AmountInput value={newAcc.openingBalance} onChange={(v) => setNewAcc({ ...newAcc, openingBalance: v })} /></div>
              <button onClick={async () => { if (await saveAccount()) setAccFormOpen(false); }} className="w-full py-2.5 rounded-md sans text-sm" style={{ border: "1px solid " + COLORS.cream, color: COLORS.cream }}>
                  {editingAccId ? "Cập nhật tài khoản" : "+ Thêm tài khoản"}
                </button>
                {(
                  <button onClick={() => { setAccFormOpen(false); setEditingAccId(null); setNewAcc({ name: "", type: "debit", statementDay: 15, dueDay: 5, includeNetWorth: true, openingBalance: "", creditLimit: "" }); }} className="w-full py-2 rounded-md sans text-xs" style={{ border: "1px solid " + COLORS.border, color: COLORS.textMuted }}>
                  Hủy
                </button>
                )}
            </div>
          </>) : (
                <>
                  {accounts.map((a, i) => (
                    <div key={a.id} className="flex items-center gap-3" style={{ minHeight: 52, padding: "8px 0", borderTop: i ? "1px dashed " + COLORS.border : "none" }}>
                      <div className="flex-1 min-w-0">
                        <p className="sans text-sm">{a.name}</p>
                        <p className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>{ACCOUNT_TYPES.find((t) => t.value === a.type)?.label || a.type} · đầu kỳ {fmtVND(a.openingBalance || 0)}</p>
                      </div>
                      <span className="mono text-sm" style={{ textAlign: "right" }}>{fmtVND(balances[a.id] || 0)}</span>
                      <button type="button" onClick={() => startEditAccount(a)} className="sans text-xs px-2" style={{ minHeight: 36, color: COLORS.textSecondary }}>Sửa</button>
                    </div>
                  ))}
                  <button type="button" onClick={() => { setEditingAccId(null); setNewAcc({ name: "", type: "debit", statementDay: 15, dueDay: 5, dueMonthOffset: 1, includeNetWorth: true, openingBalance: "", creditLimit: "" }); setAccFormOpen(true); }}
                    className="w-full mt-3 rounded-md sans text-sm" style={{ minHeight: 44, border: "1px solid " + COLORS.cream, color: COLORS.cream }}>+ Thêm tài khoản</button>
                </>
              ))}
              {setScreen === "bud" && (
                <>
                  {budgets.map((b, i) => (
                    <div key={b.category} className="flex items-center gap-3" style={{ minHeight: 48, padding: "6px 0", borderTop: i ? "1px dashed " + COLORS.border : "none" }}>
                      <span className="flex-1 min-w-0 sans text-sm">{b.category}</span>
                      <span className="mono text-sm">{fmtVND(b.limit)}/tháng</span>
                      <button type="button" onClick={() => startEditBudget(b)} className="sans text-xs px-2" style={{ minHeight: 36, color: COLORS.textSecondary }}>Sửa</button>
                      <button type="button" onClick={() => removeBudget(b.category)} className="sans text-xs px-2" style={{ minHeight: 36, color: COLORS.expense }}>Xóa</button>
                    </div>
                  ))}
                  {!budgets.length && <p className="sans text-xs mb-2" style={{ color: COLORS.textMuted }}>Chưa đặt ngân sách nào.</p>}
                  <div className="mt-3">
            <div className="flex gap-2">
              <select value={newBudget.category} onChange={(e) => setNewBudget({ ...newBudget, category: e.target.value })} style={{ flex: 1 }}>
                {expenseCats.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <div style={{ width: 140 }}><AmountInput value={newBudget.limit} onChange={(v) => setNewBudget({ ...newBudget, limit: v })} placeholder="Hạn mức" /></div>
              <button onClick={saveBudget} className="sans px-3 rounded-md" style={{ border: "1px solid " + COLORS.border, color: COLORS.textSecondary }}>+</button>
            </div>
          </div>
                </>
              )}
              {setScreen === "rec" && (recFormOpen || editingRecurringId ? (<>
                <p className="sans text-sm mb-3" style={{ fontWeight: 600 }}>{editingRecurringId ? "Sửa khoản định kỳ" : "Thêm khoản định kỳ"}</p>
            <div className="space-y-2">
              <input placeholder="Tên khoản định kỳ (VD: Trả góp xe)" value={newRecurring.name} onChange={(e) => setNewRecurring({ ...newRecurring, name: e.target.value })} />

              <label className="sans text-xs flex items-center gap-2" style={{ color: COLORS.textSecondary }}>
                <input type="checkbox" checked={newRecurring.isInstallment} onChange={(e) => setNewRecurring({ ...newRecurring, isInstallment: e.target.checked })} style={{ width: "auto" }} />
                Khoản trả góp (tự tính số tiền mỗi kỳ theo nguyên giá)
              </label>

              {newRecurring.isInstallment ? (
                <div><label className="lbl">Nguyên giá</label><AmountInput value={newRecurring.principal} onChange={(v) => setNewRecurring({ ...newRecurring, principal: v })} /></div>
              ) : (
                <div style={{ width: "100%" }}><AmountInput value={newRecurring.amount} onChange={(v) => setNewRecurring({ ...newRecurring, amount: v })} placeholder="Số tiền mỗi lần" /></div>
              )}

              <label className="sans text-xs flex items-center gap-2" style={{ color: COLORS.textSecondary }}>
                <input type="checkbox" checked={newRecurring.isSplit} onChange={(e) => toggleRecurringSplit(e.target.checked)} style={{ width: "auto" }} />
                Khoản gộp — mỗi lần ghi nhận tách thành nhiều danh mục/thành viên
              </label>

              <div className="flex gap-2">
                {!newRecurring.isSplit && (
                  <select value={newRecurring.category} onChange={(e) => setNewRecurring({ ...newRecurring, category: e.target.value })}>
                    {expenseCats.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                )}
                <select value={newRecurring.accountId} onChange={(e) => setNewRecurring({ ...newRecurring, accountId: e.target.value })}>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              </div>
              {!newRecurring.isSplit && (
                <div><label className="lbl">Thành viên</label>
                  <select value={newRecurring.member} onChange={(e) => setNewRecurring({ ...newRecurring, member: e.target.value })}>
                    {members.map((m) => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
              )}

              {newRecurring.isSplit && (() => {
                const lines = newRecurring.splitLines;
                const remaining = (Number(newRecurring.amount) || 0) - lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
                return (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <p className="sans text-xs" style={{ color: COLORS.textSecondary }}>Tách khoản mỗi kỳ</p>
                      <span className="mono text-xs" style={{ color: remaining === 0 ? COLORS.accent : COLORS.expense }}>Còn lại: {fmtVND(remaining)}</span>
                    </div>
                    <div className="space-y-2">
                      {lines.map((l, i) => (
                        <div key={l.id} className="rounded-lg p-2.5" style={{ background: COLORS.surface2, border: "1px solid " + COLORS.border }}>
                          <div className="flex items-center justify-between mb-2">
                            <span className="sans text-xs" style={{ color: COLORS.textMuted }}>Khoản {i + 1}</span>
                            {lines.length > 2 && (
                              <button onClick={() => setNewRecurring((r) => ({ ...r, splitLines: r.splitLines.filter((x) => x.id !== l.id) }))} aria-label={`Xóa khoản ${i + 1}`} style={{ color: COLORS.expense }}><Trash2 size={13} /></button>
                            )}
                          </div>
                          <div className="chip-row flex gap-2 mb-2" style={{ overflowX: "auto" }}>
                            {expenseCats.map((c) => (
                              <Chip key={c} label={c} active={l.category === c} onClick={() => updateRecurringLine(l.id, { category: c })} />
                            ))}
                          </div>
                          <div className="mb-2">
                            <AmountInput value={l.amount} onChange={(v) => updateRecurringLine(l.id, { amount: v })} placeholder="Số tiền" />
                          </div>
                          <select value={l.member} onChange={(e) => updateRecurringLine(l.id, { member: e.target.value })}>
                            {members.map((m) => <option key={m} value={m}>{m}</option>)}
                          </select>
                        </div>
                      ))}
                    </div>
                    <button
                      onClick={() => setNewRecurring((r) => ({ ...r, splitLines: [...r.splitLines, { id: "r" + r.splitLines.length + Date.now(), category: expenseCats[0] || "", member: members[0] || "", amount: remaining > 0 ? String(remaining) : "" }] }))}
                      className="sans text-xs mt-2 w-full py-2 rounded-md flex items-center justify-center gap-1.5"
                      style={{ border: "1px dashed " + COLORS.border, color: COLORS.textSecondary }}
                    >
                      <Plus size={13} /> Thêm khoản
                    </button>
                  </div>
                );
              })()}

              <div>
                <label className="lbl">
                  {accById(newRecurring.accountId)?.type === "credit" ? "Ngày phát sinh / mua hàng" : "Ngày ghi nhận"}
                </label>
                <input type="date" value={newRecurring.startDate} onChange={(e) => setNewRecurring({ ...newRecurring, startDate: e.target.value })} />
                {accById(newRecurring.accountId)?.type === "credit" && newRecurring.startDate && (
                  <p className="sans text-xs mt-1" style={{ color: COLORS.textMuted }}>
                    Kỳ ghi nhận đầu tiên: <span className="mono" style={{ color: COLORS.textSecondary }}>
                      {fmtDate((() => {
                        const acc = accById(newRecurring.accountId);
                        const d = occurrenceDate({ startDate: newRecurring.startDate, repeatUnit: "month", repeatValue: Number(newRecurring.repeatValue) || 1 }, acc, 0);
                        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
                      })())}
                    </span>
                  </p>
                )}
              </div>

              <div className="flex gap-2 items-end">
                <div style={{ width: 90 }}><label className="lbl">Lặp mỗi</label><input type="text" inputMode="numeric" pattern="[0-9]*" value={newRecurring.repeatValue} onChange={(e) => setNewRecurring({ ...newRecurring, repeatValue: e.target.value.replace(/[^\d]/g, "") })} /></div>
                <div className="flex-1"><label className="lbl">Đơn vị</label>
                  <select value={newRecurring.repeatUnit} onChange={(e) => setNewRecurring({ ...newRecurring, repeatUnit: e.target.value })}>
                    {REPEAT_UNITS.map((u) => <option key={u.v} value={u.v}>{u.l}/lần</option>)}
                  </select>
                </div>
                <div style={{ width: 110 }}><label className="lbl">Số chu kỳ</label><input type="text" inputMode="numeric" pattern="[0-9]*" placeholder="0 = mãi" value={newRecurring.cycleCount} onChange={(e) => setNewRecurring({ ...newRecurring, cycleCount: e.target.value.replace(/[^\d]/g, "") })} /></div>
              </div>
              {newRecurring.isInstallment && newRecurring.principal && Number(newRecurring.cycleCount) > 0 && (
                <p className="sans text-xs" style={{ color: COLORS.textSecondary }}>→ Mỗi kỳ: {fmtVND(Number(newRecurring.principal) / Number(newRecurring.cycleCount))}</p>
              )}
              <button onClick={async () => { if (await saveRecurring()) setRecFormOpen(false); }} className="w-full py-2.5 rounded-md sans text-sm" style={{ border: "1px solid " + COLORS.cream, color: COLORS.cream }}>
                {editingRecurringId ? "Cập nhật khoản định kỳ" : "+ Thêm khoản định kỳ"}
              </button>
              {(
                <button
                  onClick={() => {
                    setRecFormOpen(false);
                    setEditingRecurringId(null);
                    setNewRecurring({ name: "", amount: "", category: expenseCats[0] || "", member: members[0] || "", accountId: accounts[0]?.id || "", startDate: todayISO(), repeatValue: 1, repeatUnit: "month", cycleCount: "", principal: "", isInstallment: false, isSplit: false, splitLines: [] });
                  }}
                  className="w-full py-2 rounded-md sans text-xs"
                  style={{ border: "1px solid " + COLORS.border, color: COLORS.textMuted }}
                >
                  Hủy
                </button>
              )}
            </div>
          </>) : (
                <>
                  {recurring.map((r, i) => (
                    <div key={r.id} className="flex items-center gap-3" style={{ minHeight: 52, padding: "8px 0", borderTop: i ? "1px dashed " + COLORS.border : "none", opacity: r.isActive ? 1 : 0.55 }}>
                      <div className="flex-1 min-w-0">
                        <p className="sans text-sm">{r.name}</p>
                        <p className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>{accById(r.accountId)?.name || "—"}{r.splitLines ? ` · gộp ${r.splitLines.length} khoản` : ""}{r.cycleCount > 0 ? ` · kỳ ${r.doneCount}/${r.cycleCount}` : ""}{r.isActive ? "" : " · đã tắt"}</p>
                      </div>
                      <span className="mono text-sm">{fmtVND(r.amount)}</span>
                      <button type="button" onClick={() => startEditRecurring(r)} className="sans text-xs px-2" style={{ minHeight: 36, color: COLORS.textSecondary }}>Sửa</button>
                    </div>
                  ))}
                  {!recurring.length && <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Chưa có khoản định kỳ nào.</p>}
                  <button type="button" onClick={() => setRecFormOpen(true)} className="w-full mt-3 rounded-md sans text-sm" style={{ minHeight: 44, border: "1px solid " + COLORS.cream, color: COLORS.cream }}>+ Thêm khoản định kỳ</button>
                </>
              ))}
              {setScreen === "close" && (<>
            <p className="sans mb-2" style={{ fontSize: 11, color: COLORS.textMuted, lineHeight: 1.5 }}>
              Ghi lại số dư từng tài khoản tại 31/12 làm biên bản. Vẫn sửa được giao dịch năm đã chốt; nếu sửa, biên bản sẽ báo lệch.
            </p>
            <div className="flex gap-2 mb-3">
              <select value={closingYear} onChange={(e) => setClosingYear(Number(e.target.value))} aria-label="Năm cần chốt" style={{ flex: 1 }}>
                {[0, 1, 2].map((k) => new Date().getFullYear() - 1 - k).map((y) => <option key={y} value={y}>Năm {y}</option>)}
              </select>
              <button onClick={closeYear} disabled={closingBusy} className="sans text-sm rounded-md px-4"
                style={{ minHeight: 44, background: COLORS.cream, color: COLORS.bg, fontWeight: 600 }}>
                {closingBusy ? "Đang chốt…" : "Chốt sổ"}
              </button>
            </div>
            {closings === null ? (
              <button onClick={loadClosings} className="sans text-sm w-full rounded-md"
                style={{ minHeight: 44, border: "1px solid " + COLORS.border, color: COLORS.textSecondary }}>
                Xem biên bản đã chốt
              </button>
            ) : closings.length === 0 ? (
              <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Chưa có biên bản chốt nào.</p>
            ) : (
              <div className="space-y-3">
                {closings.map((c) => {
                  const ct = new Date(c.created_at);
                  const changed = c.rows.filter((r) => r.current != null && Math.round(r.current) !== Math.round(r.balance));
                  return (
                    <div key={c.id} className="rounded-lg p-3" style={{ background: COLORS.surface2, border: "1px solid " + (changed.length ? COLORS.warn : COLORS.border) }}>
                      <div className="flex justify-between items-baseline mb-1">
                        <p className="sans text-sm" style={{ color: COLORS.cream, fontWeight: 600 }}>Số dư tại {fmtDate(c.period_end)}</p>
                        <p className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>chốt {String(ct.getDate()).padStart(2, "0")}/{String(ct.getMonth() + 1).padStart(2, "0")}/{ct.getFullYear()}</p>
                      </div>
                      {changed.length > 0 && (
                        <p className="sans mb-1" style={{ fontSize: 11, color: COLORS.warn }}>
                          {changed.length} tài khoản đã thay đổi sau khi chốt (có giao dịch năm này được sửa). Bấm "Chốt sổ" lại nếu muốn cập nhật.
                        </p>
                      )}
                      {c.rows.map((r) => {
                        const diff = r.current != null ? Math.round(r.current) - Math.round(r.balance) : 0;
                        return (
                          <div key={r.account_id} className="flex justify-between gap-2 py-1 sans text-xs" style={{ borderTop: "1px dashed " + COLORS.border }}>
                            <span style={{ color: COLORS.textSecondary }}>{r.account_name}</span>
                            <span className="mono" style={{ color: COLORS.textPrimary, textAlign: "right" }}>
                              {fmtVND(r.balance)}
                              {diff !== 0 && <span style={{ display: "block", color: COLORS.warn, fontSize: 11 }}>nay: {fmtVND(r.current)} ({diff > 0 ? "+" : ""}{fmtVND(diff)})</span>}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </>)}
              {setScreen === "trash" && (<>
            {trash === null ? (
              <button onClick={loadTrash} disabled={trashLoading} className="sans text-sm w-full rounded-md"
                style={{ minHeight: 44, border: "1px solid " + COLORS.border, color: COLORS.textSecondary }}>
                {trashLoading ? "Đang tải…" : "Xem giao dịch đã xóa"}
              </button>
            ) : trash.length === 0 ? (
              <p className="sans text-xs" style={{ color: COLORS.textMuted }}>Không có giao dịch nào đã xóa.</p>
            ) : (
              <div className="space-y-1">
                <p className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>Giao dịch đã xóa không tính vào số dư. Khôi phục để tính lại.</p>
                {trash.map((g) => {
                  const first = g.rows[0];
                  const total = g.rows.reduce((s, r) => s + Number(r.amount), 0);
                  const sign = first.type === "income" ? "+" : first.type === "expense" ? "-" : "";
                  const color = first.type === "income" ? COLORS.accent : first.type === "expense" ? COLORS.expense : COLORS.textSecondary;
                  const desc = first.note || first.vendor || first.category || (first.type === "transfer" ? "Chuyển khoản" : "—");
                  const acc = accounts.find((a) => a.id === first.account_id);
                  const dt = new Date(first.deleted_at);
                  return (
                    <div key={g.key} className="flex items-center gap-2 py-2" style={{ borderBottom: "1px dashed " + COLORS.border }}>
                      <div className="flex-1 min-w-0">
                        <p className="sans text-sm" style={{ color: COLORS.textPrimary, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {fmtDate(first.date)} · {desc}{g.rows.length > 1 ? ` · ${g.rows.length} khoản` : ""}
                        </p>
                        <p className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>
                          {acc?.name || "—"} · xóa lúc {String(dt.getDate()).padStart(2, "0")}/{String(dt.getMonth() + 1).padStart(2, "0")} {String(dt.getHours()).padStart(2, "0")}:{String(dt.getMinutes()).padStart(2, "0")}
                        </p>
                      </div>
                      <span className="mono text-sm" style={{ color, flexShrink: 0 }}>{sign}{fmtVND(total)}</span>
                      <button onClick={() => restoreTrashGroup(g)} className="sans text-xs rounded-md px-3"
                        style={{ minHeight: 36, border: "1px solid " + COLORS.accent, color: COLORS.accent, flexShrink: 0 }}>
                        Khôi phục
                      </button>
                    </div>
                  );
                })}
                <button onClick={loadTrash} className="sans text-xs w-full mt-1" style={{ minHeight: 36, color: COLORS.textMuted }}>Tải lại</button>
              </div>
            )}
          </>)}
              </div>
            </div>
          )}
        </div>
      )}

        {tab === "nhap" && (
          <button
            onClick={() => { resetEntryForm(); setEntryOpen(true); }}
            style={{ position: "fixed", bottom: 84, right: 20, width: 56, height: 56, borderRadius: "50%", background: COLORS.cream, color: COLORS.bg, display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 4px 16px rgba(0,0,0,0.4)", zIndex: 30, border: "none" }}
          >
            <Plus size={24} />
          </button>
        )}

        {entryOpen && (
          <div onClick={() => setEntryOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 45, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
             <div onClick={(e) => e.stopPropagation()} className="rounded-t-2xl p-4 w-full space-y-3 hide-scrollbar" style={{ maxWidth: 480, background: COLORS.surface, border: "1px solid " + COLORS.border, maxHeight: "88vh", overflowY: "auto" }}>
              <div className="flex items-center justify-between">
                <p className="sans text-sm" style={{ color: COLORS.textSecondary }}>{editingGroupId ? "Sửa giao dịch gộp" : editingId ? "Sửa giao dịch" : "Thêm giao dịch"}</p>
                <button onClick={() => setEntryOpen(false)} style={{ color: COLORS.textMuted }}><X size={18} /></button>
              </div>

              <div className="flex gap-2">
                {[
                  { v: "expense", l: "Chi tiêu", icon: TrendingDown },
                  { v: "income", l: "Thu nhập", icon: TrendingUp },
                  { v: "transfer", l: "Chuyển khoản", icon: ArrowRightLeft },
                ].map((o) => (
                  <button key={o.v} onClick={() => switchEntryType(o.v)} className="sans flex-1 py-2.5 rounded-md flex items-center justify-center gap-1.5"
                    style={{ fontSize: 13, border: "1px solid " + (entryType === o.v ? COLORS.cream : COLORS.border), color: entryType === o.v ? COLORS.cream : COLORS.textSecondary, background: entryType === o.v ? "#3A3624" : "transparent" }}>
                    <o.icon size={14} /> {o.l}
                  </button>
                ))}
              </div>

              <div>
                <label className="lbl" htmlFor="entry-date">Ngày bút toán</label>
                <div className="flex gap-2">
                  <div className="date-wrap">
                    <input id="entry-date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
                  </div>
                  <PostingToggle open={form.postingOpen} label="Ngày hạch toán khác"
                    onToggle={() => setForm((f) => (f.postingOpen ? { ...f, postingOpen: false, postingDate: "", costMonth: "" } : { ...f, postingOpen: true }))} />
                </div>
                {form.postingOpen && form.date && (() => {
                  const orig = !isSplitEntry && entryType === "income" ? selectedRefundTx : null;
                  const accIds = entryType === "transfer"
                    ? (isSplitEntry ? [transferDir === "out" ? form.fromAccountId : form.toAccountId, ...splitLines.map((l) => l.otherAccountId)] : [form.fromAccountId, form.toAccountId])
                    : [form.accountId];
                  return (
                    <>
                      <PostingBox id="top" value={form} date={form.date} baseDate={form.date} baseLabel="ngày bút toán"
                        onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
                        onClear={() => setForm((f) => ({ ...f, postingOpen: false, postingDate: "", costMonth: "" }))}
                        inheritCost={orig?.effCostMonth} inheritLabel={orig ? `Theo khoản chi gốc (${shortMonth(orig.effCostMonth)})` : "Theo ngày hạch toán"}
                        showCost={entryType !== "transfer" || (isSplitEntry && splitLines.some((l) => (l.kind || "transfer") !== "transfer"))}
                        card={accIds.map(accById).find((a) => a?.type === "credit")} />
                      {isSplitEntry && <p className="sans mt-1" style={{ fontSize: 11, color: COLORS.textMuted }}>Áp dụng cho cả nhóm. Khoản nào khác thì bấm icon lịch ở khoản đó.</p>}
                    </>
                  );
                })()}
              </div>
                            <div><label className="lbl">{isSplitEntry && entryType !== "transfer" ? (entryType === "income" ? "Tổng số tiền nhận" : "Tổng số tiền hóa đơn") : "Số tiền"}</label><AmountInput value={form.amount} onChange={(v) => setForm({ ...form, amount: v })} /></div>

              {!editingId && !editingGroupId && (
                <label className="sans text-xs flex items-center gap-2" style={{ color: COLORS.textSecondary }}>
                  <input
                    type="checkbox"
                    checked={isSplitEntry}
                    onChange={(e) => {
                      setIsSplitEntry(e.target.checked);
                      if (e.target.checked) { setIsRefundEntry(false); setRefundForTxId(null); setRefundSearchQuery(""); }
                    }}
                    style={{ width: "auto" }}
                  />
                  {entryType === "transfer"
                    ? "Chuyển khoản gộp — tách thành chuyển khoản, chi tiêu, hoàn tiền"
                    : entryType === "income" ? "Khoản thu gộp — tách thành nhiều danh mục/thành viên" : "Hóa đơn gộp — tách thành nhiều danh mục/thành viên"}
                </label>
              )}

              {isSplitEntry && (!editingId || editingGroupId) ? (
                <>
                  {entryType === "transfer" ? (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        {[{ v: "out", l: "Chuyển đi từ 1 TK" }, { v: "in", l: "Nhận vào 1 TK" }].map((o) => (
                          <button key={o.v} type="button" aria-pressed={transferDir === o.v}
                            onClick={() => {
                              if (o.v === transferDir) return;
                              const anchor = transferDir === "out" ? form.fromAccountId : form.toAccountId;
                              setTransferDir(o.v);
                              setForm((f) => ({ ...f, fromAccountId: o.v === "out" ? anchor : f.fromAccountId, toAccountId: o.v === "in" ? anchor : f.toAccountId }));
                              // Chi tiêu chỉ có khi chuyển đi, hoàn tiền chỉ có khi nhận vào
                              setSplitLines((ls) => ls.map((l) => (l.kind === "transfer" ? l : { ...l, kind: "transfer", refundForTxId: null, refundQuery: "" })));
                            }}
                            className="sans text-xs rounded-lg"
                            style={{ minHeight: 40, fontWeight: 600, border: "1px solid " + (transferDir === o.v ? COLORS.cream : COLORS.border), color: transferDir === o.v ? COLORS.cream : COLORS.textSecondary, background: transferDir === o.v ? COLORS.surface2 : "transparent" }}>
                            {o.l}
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <div className="flex-1"><label className="lbl">{transferDir === "out" ? "Tài khoản chuyển đi" : "Tài khoản nhận"}</label>
                          <select
                            value={transferDir === "out" ? form.fromAccountId : form.toAccountId}
                            onChange={(e) => setForm({ ...form, [transferDir === "out" ? "fromAccountId" : "toAccountId"]: e.target.value })}
                          >
                            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                          </select>
                        </div>
                        <div className="flex-1"><label className="lbl">Diễn giải chung</label>
                          <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder={transferDir === "out" ? "VD: Trả thẻ + đi chợ" : "VD: Nhận tiền tháng 11"} />
                        </div>
                      </div>
                    </>
                  ) : (
                  <div className="flex gap-2">
                    <div className="flex-1"><label className="lbl">Tài khoản</label>
                      <select value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}>
                        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    </div>
                    {entryType === "income" ? (
                      <div className="flex-1"><label className="lbl">Diễn giải chung</label>
                        <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="VD: Lương + thưởng T11" />
                      </div>
                    ) : (
                      <div className="flex-1"><label className="lbl">NCC (chung cả hóa đơn)</label>
                        <input value={form.vendor} onChange={(e) => setForm({ ...form, vendor: e.target.value })} placeholder="VD: Coopmart" />
                      </div>
                    )}
                  </div>
                  )}

                  {entryType === "expense" && (
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="lbl" style={{ marginBottom: 0 }}>Chọn NCC có sẵn</label>
                      <button onClick={() => { setEntryOpen(false); setTab("caidat"); setSetScreen("ven"); }} className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>+ Thêm mới trong Cài đặt</button>
                    </div>
                    <div className="chip-row flex gap-2" style={{ overflowX: "auto", paddingBottom: 2 }}>
                      {vendors.map((v) => (
                        <Chip key={v} label={v} active={form.vendor === v} onClick={() => setForm({ ...form, vendor: form.vendor === v ? "" : v })} />
                      ))}
                    </div>
                  </div>
                  )}

                  {(() => {
                    const splitSum = splitLines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
                    const remaining = (Number(form.amount) || 0) - splitSum;
                    return (
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <p className="sans text-xs" style={{ color: COLORS.textSecondary }}>Tách khoản</p>
                          <span className="mono text-xs" style={{ color: remaining === 0 ? COLORS.accent : COLORS.expense }}>Còn lại: {fmtVND(remaining)}</span>
                        </div>
                        <div className="space-y-2">
                          {splitLines.map((l, i) => (
                            <div key={l.id} className="rounded-lg p-2.5" style={{ background: COLORS.surface2, border: "1px solid " + COLORS.border }}>
                              <div className="flex items-center justify-between mb-2">
                                <span className="sans text-xs" style={{ color: COLORS.textMuted }}>Khoản {i + 1}</span>
                                {l.locked ? (
                                  <span className="sans" style={{ fontSize: 10, color: COLORS.textMuted }}>Khoản gốc của kỳ định kỳ</span>
                                ) : (
                                  <button onClick={() => setSplitLines((ls) => ls.length > 1 ? ls.filter((x) => x.id !== l.id) : ls)} style={{ color: COLORS.expense }}><Trash2 size={13} /></button>
                                )}
                              </div>
                              {entryType === "transfer" && (() => {
                                const kinds = transferDir === "out"
                                  ? [{ v: "transfer", l: "Chuyển sang TK" }, { v: "expense", l: "Chi tiêu" }]
                                  : [{ v: "transfer", l: "Nhận từ TK" }, { v: "refund", l: "Hoàn tiền" }];
                                const anchor = transferDir === "out" ? form.fromAccountId : form.toAccountId;
                                return (
                                  <>
                                    <div className="flex gap-2 mb-2">
                                      {kinds.map((k) => (
                                        <Chip key={k.v} label={k.l} active={(l.kind || "transfer") === k.v}
                                          onClick={() => setSplitLines((ls) => ls.map((x) => x.id === l.id
                                            ? { ...x, kind: k.v, refundForTxId: null, refundQuery: "", category: k.v === "expense" ? (expenseCats.includes(x.category) ? x.category : expenseCats[0] || "") : x.category }
                                            : x))} />
                                      ))}
                                    </div>
                                    {(l.kind || "transfer") === "transfer" && (
                                      <div className="mb-2">
                                        <select aria-label={transferDir === "out" ? "Chuyển sang tài khoản" : "Nhận từ tài khoản"} value={l.otherAccountId || ""}
                                          onChange={(e) => setSplitLines((ls) => ls.map((x) => x.id === l.id ? { ...x, otherAccountId: e.target.value } : x))}>
                                          <option value="">{transferDir === "out" ? "— Chuyển sang tài khoản —" : "— Nhận từ tài khoản —"}</option>
                                          {accounts.filter((a) => a.id !== anchor).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                                        </select>
                                      </div>
                                    )}
                                  </>
                                );
                              })()}
                              {entryType === "income" && (
                                <label className="sans text-xs flex items-center gap-2 mb-2" style={{ color: COLORS.textSecondary }}>
                                  <input
                                    type="checkbox"
                                    checked={!!l.refund}
                                    onChange={(e) => {
                                      const on = e.target.checked;
                                      setSplitLines((ls) => ls.map((x) => x.id === l.id
                                        ? { ...x, refund: on, refundForTxId: null, refundQuery: "", category: on ? "Hoàn tiền" : (incomeCats[0] || "") }
                                        : x));
                                    }}
                                    style={{ width: "auto" }}
                                  />
                                  Hoàn tiền cho 1 giao dịch chi
                                </label>
                              )}
                              {(entryType === "income" && l.refund) || (entryType === "transfer" && l.kind === "refund") ? (() => {
                                const orig = l.refundForTxId ? txs.find((t) => t.id === l.refundForTxId) : null;
                                if (orig) {
                                  return (
                                    <div className="flex items-center justify-between rounded-md px-3 py-2 mb-2" style={{ border: "1px solid " + COLORS.border, background: COLORS.surface }}>
                                      <span className="sans text-xs" style={{ color: COLORS.textSecondary }}>
                                        Hoàn cho: {fmtDate(orig.date)} · {orig.category}{orig.note ? " · " + orig.note : ""} · {fmtVND(orig.amount)}
                                        <span style={{ color: COLORS.textMuted }}> (còn hoàn được {fmtVND(refundableLeft(orig))})</span>
                                      </span>
                                      <button onClick={() => setSplitLines((ls) => ls.map((x) => x.id === l.id ? { ...x, refundForTxId: null, refundQuery: "" } : x))} className="sans text-xs" style={{ color: COLORS.textMuted, flexShrink: 0, marginLeft: 8 }}>Đổi</button>
                                    </div>
                                  );
                                }
                                const candidates = findRefundCandidates(l.refundQuery);
                                return (
                                  <div className="mb-2">
                                    <input value={l.refundQuery || ""} onChange={(e) => setSplitLines((ls) => ls.map((x) => x.id === l.id ? { ...x, refundQuery: e.target.value } : x))} placeholder="Tìm giao dịch chi: ghi chú, danh mục, NCC, số tiền..." />
                                    {candidates.length > 0 && (
                                      <div className="mt-1.5 space-y-1">
                                        {candidates.map((t) => {
                                          const left = refundableLeft(t);
                                          return (
                                            <button
                                              key={t.id}
                                              disabled={left <= 0}
                                              className="w-full flex justify-between sans text-xs rounded-md px-2 py-1.5"
                                              style={{ border: "1px solid " + COLORS.border, color: left <= 0 ? COLORS.textMuted : COLORS.textSecondary, textAlign: "left" }}
                                              onClick={() => setSplitLines((ls) => ls.map((x) => x.id === l.id
                                                ? { ...x, refundForTxId: t.id, refundQuery: "", member: t.member || x.member, amount: x.amount || String(left) }
                                                : x))}
                                            >
                                              <span>{fmtDate(t.date)} · {t.category}{t.note ? " · " + t.note : ""}</span>
                                              <span className="mono">{left <= 0 ? "đã hoàn đủ" : "còn " + fmtVND(left)}</span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })() : entryType === "transfer" && (l.kind || "transfer") === "transfer" ? null : (
                                <div className="chip-row flex gap-2 mb-2" style={{ overflowX: "auto" }}>
                                  {(entryType === "income" ? incomeCats : expenseCats).map((c) => (
                                    <Chip key={c} label={c} active={l.category === c} onClick={() => setSplitLines((ls) => ls.map((x) => x.id === l.id ? { ...x, category: c } : x))} />
                                  ))}
                                </div>
                              )}
                              <div className="mb-2">
                                <div className="flex gap-2">
                                  <div className="flex-1" style={{ minWidth: 0 }}>
                                    <AmountInput value={l.amount} onChange={(v) => setSplitLines((ls) => ls.map((x) => x.id === l.id ? { ...x, amount: v } : x))} placeholder="Số tiền" />
                                  </div>
                                  <PostingToggle open={l.postingOpen} label={`Ngày hạch toán riêng cho khoản ${i + 1}`}
                                    onToggle={() => setSplitLines((ls) => ls.map((x) => x.id === l.id ? (x.postingOpen ? { ...x, postingOpen: false, postingDate: "", costMonth: "" } : { ...x, postingOpen: true }) : x))} />
                                </div>
                                {l.postingOpen && form.date && (() => {
                                  const isTr = entryType === "transfer" && (l.kind || "transfer") === "transfer";
                                  const orig = (entryType === "income" && l.refund) || (entryType === "transfer" && l.kind === "refund") ? txById[l.refundForTxId] : null;
                                  const accIds = entryType === "transfer" ? [transferDir === "out" ? form.fromAccountId : form.toAccountId, isTr ? l.otherAccountId : null] : [form.accountId];
                                  const inherit = form.costMonth || orig?.effCostMonth;
                                  return (
                                    <PostingBox id={l.id} value={l} date={form.date} baseDate={form.postingDate || form.date}
                                      baseLabel={form.postingDate ? "ngày hạch toán của cả nhóm" : "ngày bút toán"}
                                      onChange={(patch) => setSplitLines((ls) => ls.map((x) => x.id === l.id ? { ...x, ...patch } : x))}
                                      onClear={() => setSplitLines((ls) => ls.map((x) => x.id === l.id ? { ...x, postingOpen: false, postingDate: "", costMonth: "" } : x))}
                                      inheritCost={inherit}
                                      inheritLabel={form.costMonth ? `Theo cả nhóm (${shortMonth(form.costMonth)})` : orig ? `Theo khoản chi gốc (${shortMonth(orig.effCostMonth)})` : "Theo ngày hạch toán"}
                                      showCost={!isTr} card={accIds.map(accById).find((a) => a?.type === "credit")} />
                                  );
                                })()}
                              </div>
                              {!(entryType === "transfer" && (l.kind || "transfer") === "transfer") && (
                              <div className="mb-2">
                                <select value={l.member} onChange={(e) => setSplitLines((ls) => ls.map((x) => x.id === l.id ? { ...x, member: e.target.value } : x))}>
                                  {members.map((m) => <option key={m} value={m}>{m}</option>)}
                                </select>
                              </div>
                              )}
                              <input value={l.note} onChange={(e) => setSplitLines((ls) => ls.map((x) => x.id === l.id ? { ...x, note: e.target.value } : x))} placeholder="Ghi chú khoản này" />
                            </div>
                          ))}
                        </div>
                        <button
                          onClick={() => setSplitLines((ls) => [...ls, { id: "l" + ls.length + Date.now(), category: (entryType === "income" ? incomeCats : expenseCats)[0] || "", member: members[0] || "", amount: remaining > 0 ? String(remaining) : "", note: "", kind: entryType === "transfer" ? "transfer" : undefined, otherAccountId: "" }])}
                          className="sans text-xs mt-2 w-full py-2 rounded-md flex items-center justify-center gap-1.5"
                          style={{ border: "1px dashed " + COLORS.border, color: COLORS.textSecondary }}
                        >
                          <Plus size={13} /> Thêm khoản
                        </button>
                      </div>
                    );
                  })()}
                </>
              ) : entryType === "transfer" ? (
              
                <>
                  <div className="flex items-center gap-2">
                    <div className="flex-1"><label className="lbl">Từ tài khoản</label>
                      <select value={form.fromAccountId} onChange={(e) => setForm({ ...form, fromAccountId: e.target.value })}>
                        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    </div>
                    <ArrowRight size={16} style={{ marginTop: 20, color: COLORS.textMuted }} />
                    <div className="flex-1"><label className="lbl">Đến tài khoản</label>
                      <select value={form.toAccountId} onChange={(e) => setForm({ ...form, toAccountId: e.target.value })}>
                        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    </div>
                  </div>
                  <div><label className="lbl">Ghi chú</label><input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="VD: Chuyển tiết kiệm tháng 7" /></div>
                </>
              ) : (
                <>
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="lbl" style={{ marginBottom: 0 }}>Danh mục</label>
                      <button onClick={() => { setEntryOpen(false); setTab("caidat"); setSetScreen("cat"); }} className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>+ Thêm mới trong Cài đặt</button>
                    </div>
                    <div className="chip-row flex gap-2" style={{ overflowX: "auto", paddingBottom: 2 }}>
                      {(entryType === "income" ? incomeCats : expenseCats).map((c) => (
                        <Chip key={c} label={c} active={form.category === c} onClick={() => setForm({ ...form, category: c })} />
                      ))}
                    </div>
                  </div>

                                    {entryType === "expense" && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="lbl" style={{ marginBottom: 0 }}>Nhà cung cấp / nơi mua</label>
                        <button onClick={() => { setEntryOpen(false); setTab("caidat"); setSetScreen("ven"); }} className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>+ Thêm mới trong Cài đặt</button>
                      </div>
                      <div className="chip-row flex gap-2" style={{ overflowX: "auto", paddingBottom: 2 }}>
                        {vendors.map((v) => (
                          <Chip key={v} label={v} active={form.vendor === v} onClick={() => setForm({ ...form, vendor: form.vendor === v ? "" : v })} />
                        ))}
                      </div>
                    </div>
                  )}

                                    {entryType === "income" && (!editingId || isRefundEntry) && (
                    <div>
                      {!editingId && (
                        <label className="sans text-xs flex items-center gap-2 mb-1.5" style={{ color: COLORS.textSecondary }}>
                          <input
                            type="checkbox"
                            checked={isRefundEntry}
                            onChange={(e) => {
                              setIsRefundEntry(e.target.checked);
                              if (!e.target.checked) { setRefundForTxId(null); setRefundSearchQuery(""); }
                            }}
                            style={{ width: "auto" }}
                          />
                          Đây là khoản hoàn tiền cho 1 giao dịch chi
                        </label>
                      )}
                      {isRefundEntry && (
                        selectedRefundTx ? (
                          <div className="flex items-center justify-between rounded-md px-3 py-2" style={{ border: "1px solid " + COLORS.border, background: COLORS.surface }}>
                            <span className="sans text-xs" style={{ color: COLORS.textSecondary }}>
                              Hoàn cho: {fmtDate(selectedRefundTx.date)} · {selectedRefundTx.category}{selectedRefundTx.note ? " · " + selectedRefundTx.note : ""} · {fmtVND(selectedRefundTx.amount)}
                            </span>
                            {!editingId && (
                              <button onClick={() => { setRefundForTxId(null); setRefundSearchQuery(""); }} className="sans text-xs" style={{ color: COLORS.textMuted, flexShrink: 0, marginLeft: 8 }}>Đổi</button>
                            )}
                          </div>
                        ) : (
                          !editingId && (
                            <div>
                              <input value={refundSearchQuery} onChange={(e) => setRefundSearchQuery(e.target.value)} placeholder="Tìm theo ghi chú, danh mục, NCC, số tiền..." />
                              {refundCandidates.length > 0 && (
                                <div className="mt-1.5 space-y-1">
                                  {refundCandidates.map((t) => (
                                    <div
                                      key={t.id}
                                      className="flex justify-between sans text-xs rounded-md px-2 py-1.5"
                                      style={{ border: "1px solid " + COLORS.border, cursor: "pointer", color: COLORS.textSecondary }}
                                      onClick={() => {
                                        setRefundForTxId(t.id);
                                        setForm({ ...form, category: t.category, member: t.member || form.member, accountId: t.accountId, amount: String(t.amount), vendor: t.vendor });
                                        setRefundSearchQuery("");
                                      }}
                                    >
                                      <span>{fmtDate(t.date)} · {t.category}{t.note ? " · " + t.note : ""}</span>
                                      <span className="mono">{fmtVND(t.amount)}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )
                        )
                      )}
                      {isRefundEntry && (
                        <div className="mt-2">
                          <div className="flex items-center justify-between mb-1.5">
                            <label className="lbl" style={{ marginBottom: 0 }}>Nhà cung cấp / nơi mua</label>
                            <button onClick={() => { setEntryOpen(false); setTab("caidat"); setSetScreen("ven"); }} className="sans" style={{ fontSize: 11, color: COLORS.textMuted }}>+ Thêm mới trong Cài đặt</button>
                          </div>
                          <div className="chip-row flex gap-2" style={{ overflowX: "auto", paddingBottom: 2 }}>
                            {vendors.map((v) => (
                              <Chip key={v} label={v} active={form.vendor === v} onClick={() => setForm({ ...form, vendor: form.vendor === v ? "" : v })} />
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex gap-2">
                    <div className="flex-1"><label className="lbl">Thành viên</label>
                    <select value={form.member} onChange={(e) => setForm({ ...form, member: e.target.value })}>
                        {members.map((m) => <option key={m} value={m}>{m}</option>)}
                      </select>
                    </div>
                    <div className="flex-1"><label className="lbl">Tài khoản</label>
                      <select value={form.accountId} onChange={(e) => setForm({ ...form, accountId: e.target.value })}>
                        {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    </div>
                  </div>
                  <div><label className="lbl">Ghi chú</label><input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="VD: Ăn trưa với đồng nghiệp" /></div>

                  {entryType === "expense" && accById(form.accountId)?.type === "credit" && form.date && (
                    <div className="sans text-xs rounded-md px-3 py-2 flex items-center gap-2" style={{ background: "#26301F", color: COLORS.accent, border: "1px solid " + COLORS.border }}>
                      <ArrowRight size={13} /> Tiền sẽ bị trừ thực vào {(() => { const d = getCashFlowDate(form, accById(form.accountId)); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; })()}
                    </div>
                  )}
                </>
              )}

              <button onClick={saveTx} className="w-full py-3 rounded-md sans text-sm flex items-center justify-center gap-2" style={{ background: COLORS.cream, color: COLORS.bg, fontWeight: 600, border: "none" }}>
                <Plus size={16} /> {editingId || editingGroupId ? "Cập nhật giao dịch" : "Lưu giao dịch"}
              </button>
              {editingGroupId && (
                <button onClick={async () => { if (await removeGroup(editingGroupId)) { setEntryOpen(false); resetEntryForm(); } }} className="w-full py-2.5 rounded-md sans text-sm flex items-center justify-center gap-2" style={{ border: "1px solid " + COLORS.expense, color: COLORS.expense }}>
                  <Trash2 size={14} /> Xóa cả nhóm
                </button>
              )}
              {editingId && (
                <button onClick={() => { setEntryOpen(false); resetEntryForm(); }} className="w-full py-2 rounded-md sans text-xs" style={{ border: "1px solid " + COLORS.border, color: COLORS.textMuted }}>
                  Hủy sửa
                </button>
              )}
            </div>
          </div>
        )}

        {detailTx && (() => {
          const acc = accById(detailTx.accountId);
          const toAcc = accById(detailTx.toAccountId);
          const color = detailTx.type === "income" ? COLORS.accent : detailTx.type === "transfer" ? COLORS.transfer : COLORS.expense;
          const sign = detailTx.type === "income" ? "+" : detailTx.type === "transfer" ? "" : "-";
          return (
            <div onClick={() => setDetailTx(null)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 40, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
              <div onClick={(e) => e.stopPropagation()} className="rounded-t-2xl p-4 w-full space-y-3 hide-scrollbar" style={{ maxWidth: 480, background: COLORS.surface, border: "1px solid " + COLORS.border, maxHeight: "88vh", overflowY: "auto" }}>
                <div className="flex items-center justify-between mb-4">
                  <p className="sans text-sm" style={{ color: COLORS.textSecondary }}>Chi tiết giao dịch</p>
                  <button onClick={() => setDetailTx(null)} style={{ color: COLORS.textMuted }}><X size={18} /></button>
                </div>
                <p className="mono text-2xl mb-4" style={{ color }}>{sign}{fmtVND(detailTx.amount)}</p>
                <div className="space-y-2 sans text-sm">
                  <div className="flex justify-between"><span style={{ color: COLORS.textMuted }}>Ngày bút toán</span><span>{fmtDate(detailTx.date)}</span></div>
                  {postOf(detailTx) !== detailTx.date && <div className="flex justify-between"><span style={{ color: COLORS.textMuted }}>Ngày hạch toán</span><span>{fmtDate(postOf(detailTx))}</span></div>}
                  {detailTx.type !== "transfer" && detailTx.effCostMonth && detailTx.effCostMonth !== detailTx.date.slice(0, 7) && <div className="flex justify-between"><span style={{ color: COLORS.textMuted }}>Tính chi phí vào</span><span>{monthLabel(detailTx.effCostMonth)}</span></div>}
                  <div className="flex justify-between"><span style={{ color: COLORS.textMuted }}>Loại</span><span>{detailTx.type === "income" ? "Thu" : detailTx.type === "expense" ? "Chi" : "Chuyển khoản"}</span></div>
                  {detailTx.type === "transfer" ? (
                    <div className="flex justify-between"><span style={{ color: COLORS.textMuted }}>Từ / Đến</span><span>{acc?.name} → {toAcc?.name}</span></div>
                  ) : (
                    <>
                      <div className="flex justify-between"><span style={{ color: COLORS.textMuted }}>Danh mục</span><span>{detailTx.category || "—"}</span></div>
                      <div className="flex justify-between"><span style={{ color: COLORS.textMuted }}>Tài khoản</span><span>{acc?.name}</span></div>
                                            {detailTx.vendor && <div className="flex justify-between"><span style={{ color: COLORS.textMuted }}>NCC</span><span>{detailTx.vendor}</span></div>}
                      {detailTx.member && <div className="flex justify-between"><span style={{ color: COLORS.textMuted }}>Thành viên</span><span>{detailTx.member}</span></div>}
                      {detailTx.refundForTxId && (() => {
                        const orig = txs.find((x) => x.id === detailTx.refundForTxId);
                        return orig ? (
                          <div className="flex justify-between sans" style={{ cursor: "pointer" }} onClick={() => setDetailTx(orig)}>
                            <span style={{ color: COLORS.textMuted }}>Hoàn tiền cho</span>
                            <span style={{ color: COLORS.cream, textAlign: "right", maxWidth: "60%" }}>{fmtDate(orig.date)} · {orig.category}{orig.note ? " · " + orig.note : ""}</span>
                          </div>
                        ) : null;
                      })()}
                    </>
                  )}
                  {detailTx.note && <div className="flex justify-between"><span style={{ color: COLORS.textMuted }}>Ghi chú</span><span style={{ textAlign: "right", maxWidth: "60%" }}>{detailTx.note}</span></div>}
                </div>
                <div className="flex gap-2 mt-5">
                  <button onClick={() => {
                    setDetailTx(null);
                    if (detailTx.splitGroupId) {
                      openGroupEdit(detailTx.splitGroupId);
                    } else {
                      startEditTx(detailTx);
                    }
                  }} className="flex-1 py-2.5 rounded-md sans text-sm flex items-center justify-center gap-2" style={{ border: "1px solid " + COLORS.cream, color: COLORS.cream }}>
                    <Pencil size={14} /> Sửa
                  </button>
                  <button onClick={() => { setDetailTx(null); removeTx(detailTx.id); }} className="flex-1 py-2.5 rounded-md sans text-sm flex items-center justify-center gap-2" style={{ border: "1px solid " + COLORS.expense, color: COLORS.expense }}>
                    <Trash2 size={14} /> {detailTx.splitGroupId ? "Xóa khoản này" : "Xóa"}
                  </button>
                </div>
                {detailTx.splitGroupId && (
                  <button onClick={async () => { if (await removeGroup(detailTx.splitGroupId)) setDetailTx(null); }} className="w-full py-2.5 rounded-md sans text-sm flex items-center justify-center gap-2" style={{ border: "1px solid " + COLORS.expense, color: COLORS.expense }}>
                    <Trash2 size={14} /> Xóa cả nhóm
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {toast && (
          <div className="sans" style={{
            position: "fixed", bottom: 80, left: "50%", transform: "translateX(-50%)",
            background: COLORS.cream, color: COLORS.bg, padding: "8px 16px", borderRadius: 999,
            fontSize: 12, fontWeight: 600, zIndex: 50, boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
          }}>
            {toast}
          </div>
        )}

      <div className="fixed bottom-0 left-0 right-0 flex" style={{ background: COLORS.surface, borderTop: "1px solid " + COLORS.border }}>
        {[
          { id: "nhap", label: "Nhập", icon: Plus },
          { id: "baocao", label: "Báo cáo", icon: BarChart3 },
          { id: "ngansach", label: "Ngân sách", icon: PiggyBank },
          { id: "dinhky", label: "Định kỳ", icon: Repeat },
          { id: "taikhoan", label: "Tài khoản", icon: Wallet },
          { id: "caidat", label: "Cài đặt", icon: Settings },
        ].map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className="flex-1 flex flex-col items-center gap-1 py-3 sans" style={{ color: tab === t.id ? COLORS.cream : COLORS.textMuted }}>
            <t.icon size={17} />
            <span style={{ fontSize: 10.5 }}>{t.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
