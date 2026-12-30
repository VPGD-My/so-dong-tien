// Quy tắc ngày của giao dịch (cách B, chốt 30/12/2026)
//  - Ngày bút toán (date): số dư / dư nợ hiện tại, thứ tự danh sách.
//  - Ngày hạch toán (postingDate): ngày ngân hàng ghi nhận → kỳ sao kê, hạn trả thẻ, chốt sổ.
//  - Tháng chi phí (costMonth, "YYYY-MM"): báo cáo và hạn mức; mặc định theo ngày hạch toán.
// Bỏ trống = theo mặc định. splitPostingDate / splitCostMonth là giá trị chung của cả nhóm gộp.

const p2 = (n) => String(n).padStart(2, "0");

export const monthToDb = (m) => (m ? `${m}-01` : null);
export const monthFromDb = (d) => (d ? d.slice(0, 7) : null);

export function addMonths(month, n) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}`;
}

export function postOf(t) {
  return t.postingDate || t.splitPostingDate || t.date;
}

// Ngày dùng cho báo cáo. Nếu tháng chi phí khác tháng hạch toán thì lấy ngày gần nhất trong tháng đó.
function costDateOf(t, byId) {
  const post = postOf(t);
  if (t.type === "transfer") return post;
  const own = t.costMonth || t.splitCostMonth;
  if (own) {
    if (own === post.slice(0, 7)) return post;
    if (own > post.slice(0, 7)) return `${own}-01`;
    const [y, m] = own.split("-").map(Number);
    return `${own}-${p2(new Date(y, m, 0).getDate())}`;
  }
  const orig = t.refundForTxId ? byId.get(t.refundForTxId) : null;
  return orig && !orig.refundForTxId ? costDateOf(orig, byId) : post; // hoàn tiền: theo khoản chi gốc
}

// Gắn sẵn ngày đã tính vào từng giao dịch
export function enrichTxs(list) {
  const byId = new Map(list.map((t) => [t.id, t]));
  return list.map((t) => {
    const effCostDate = costDateOf(t, byId);
    return { ...t, effPost: postOf(t), effCostDate, effCostMonth: effCostDate.slice(0, 7) };
  });
}

// Ngày chốt của kỳ sao kê chứa ngày hạch toán (hạch toán đúng ngày chốt vẫn thuộc kỳ đó)
export function statementCutoffOf(post, account) {
  const d = new Date(post + "T00:00:00");
  const next = d.getDate() > account.statementDay ? 1 : 0;
  return new Date(d.getFullYear(), d.getMonth() + next, account.statementDay);
}

// Ngày tiền thực sự ra: thẻ tín dụng là hạn trả của kỳ sao kê, tài khoản khác là ngày bút toán
export function getCashFlowDate(tx, account) {
  if (!account || account.type !== "credit") return new Date(tx.date + "T00:00:00");
  const d = new Date(postOf(tx) + "T00:00:00");
  const next = d.getDate() > account.statementDay ? 1 : 0;
  const offset = account.dueMonthOffset ?? 1; // 0 = hạn TT cùng tháng chốt sao kê, 1 = tháng sau
  return new Date(d.getFullYear(), d.getMonth() + next + offset, account.dueDay);
}

// Hoàn tiền tính cùng tháng với khoản gốc → trừ thẳng vào khoản gốc (netted);
// tính ở tháng khác hoặc khoản gốc đã xóa → dòng giảm chi riêng (moved).
export function refundView(txs) {
  const byId = new Map(txs.map((t) => [t.id, t]));
  const netted = {}, moved = [];
  txs.forEach((t) => {
    if (t.type !== "income" || !t.refundForTxId) return;
    const orig = byId.get(t.refundForTxId) || null;
    if (orig && orig.effCostMonth === t.effCostMonth) netted[orig.id] = (netted[orig.id] || 0) + t.amount;
    else moved.push({ refund: t, orig });
  });
  return { netted, moved };
}
