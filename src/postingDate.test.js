// Chạy: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { postOf, enrichTxs, getCashFlowDate, statementCutoffOf, refundView, addMonths, monthToDb, monthFromDb } from "./postingDate.js";

const visa = { type: "credit", statementDay: 22, dueDay: 16, dueMonthOffset: 1 };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const one = (t, others = []) => enrichTxs([t, ...others])[0];

test("không nhập gì: hạch toán và tháng chi phí theo ngày bút toán", () => {
  const t = one({ id: "a", type: "expense", date: "2027-01-15" });
  assert.equal(postOf(t), "2027-01-15");
  assert.equal(t.effCostDate, "2027-01-15");
});

test("thẻ chốt 22: hạch toán 22 ở kỳ này, hạch toán 23 sang kỳ sau", () => {
  assert.equal(iso(getCashFlowDate({ date: "2027-01-22" }, visa)), "2027-02-16");
  assert.equal(iso(getCashFlowDate({ date: "2027-01-22", postingDate: "2027-01-23" }, visa)), "2027-03-16");
  assert.equal(iso(statementCutoffOf("2027-01-22", visa)), "2027-01-22");
  assert.equal(iso(statementCutoffOf("2027-12-23", visa)), "2028-01-22");
});

test("tài khoản thường: tiền ra theo ngày bút toán", () => {
  assert.equal(iso(getCashFlowDate({ date: "2027-01-31", postingDate: "2027-02-01" }, { type: "debit" })), "2027-01-31");
});

test("nhóm gộp: khoản riêng thắng ngày chung, ngày chung thắng bút toán", () => {
  const base = { type: "expense", date: "2027-01-19", splitGroupId: "g", splitPostingDate: "2027-01-22" };
  assert.equal(postOf({ ...base }), "2027-01-22");
  assert.equal(postOf({ ...base, postingDate: "2027-01-24" }), "2027-01-24");
  assert.equal(one({ ...base, id: "a", splitCostMonth: "2027-02" }).effCostMonth, "2027-02");
  assert.equal(one({ ...base, id: "a", splitCostMonth: "2027-02", costMonth: "2027-03" }).effCostMonth, "2027-03");
});

test("tháng chi phí tự chọn không đổi ngày hạch toán", () => {
  const t = one({ id: "a", type: "expense", date: "2027-01-20", postingDate: "2027-01-21", costMonth: "2027-02" });
  assert.equal(t.effPost, "2027-01-21");
  assert.equal(t.effCostDate, "2027-02-01");
  assert.equal(one({ id: "b", type: "expense", date: "2027-03-20", costMonth: "2027-02" }).effCostDate, "2027-02-28");
});

test("hoàn tiền theo tháng của khoản chi gốc, sửa được", () => {
  const giay = { id: "giay", type: "expense", date: "2027-01-28", amount: 1200 };
  const hoan = { id: "h", type: "income", refundForTxId: "giay", date: "2027-02-03", postingDate: "2027-02-04", amount: 400 };
  assert.equal(one(hoan, [giay]).effCostMonth, "2027-01");
  assert.equal(one(hoan, [giay]).effPost, "2027-02-04");
  assert.equal(one({ ...hoan, costMonth: "2027-02" }, [giay]).effCostMonth, "2027-02");
  assert.equal(one(hoan).effCostMonth, "2027-02"); // khoản gốc đã xóa
});

test("refundView: cùng tháng trừ vào khoản gốc, khác tháng đứng riêng", () => {
  const giay = { id: "giay", type: "expense", date: "2027-01-28", amount: 1200 };
  const h1 = { id: "h1", type: "income", refundForTxId: "giay", date: "2027-02-03", amount: 400 };
  const h2 = { id: "h2", type: "income", refundForTxId: "giay", date: "2027-02-03", amount: 100, costMonth: "2027-02" };
  const v = refundView(enrichTxs([giay, h1, h2]));
  assert.equal(v.netted.giay, 400);
  assert.deepEqual(v.moved.map((m) => m.refund.id), ["h2"]);
  assert.equal(v.moved[0].orig.id, "giay");
});

test("chuyển khoản không có tháng chi phí riêng", () => {
  assert.equal(one({ id: "a", type: "transfer", date: "2027-01-31", postingDate: "2027-02-01", costMonth: "2027-05" }).effCostMonth, "2027-02");
});

test("đổi tháng", () => {
  assert.equal(addMonths("2027-12", 1), "2028-01");
  assert.equal(monthToDb("2027-02"), "2027-02-01");
  assert.equal(monthFromDb("2027-02-01"), "2027-02");
  assert.equal(monthToDb(""), null);
});
