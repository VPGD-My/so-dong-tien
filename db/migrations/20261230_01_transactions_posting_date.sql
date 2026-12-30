-- =====================================================================
-- Migration 20261230_01 · Ngày hạch toán + tháng tính chi phí (cách B)
-- Cần chạy SAU 20261208_01 (xóa mềm) và 20261208_02 (chốt sổ).
-- Chạy TRƯỚC khi deploy App.jsx mới. Rollback ở cuối file.
-- =====================================================================

-- ---------- UP ----------
BEGIN;

-- 0) Dừng sớm, báo rõ nếu thiếu migration trước hoặc đang mở nhầm project
DO $$
BEGIN
  IF to_regclass('public.transactions') IS NULL THEN
    RAISE EXCEPTION 'Không thấy bảng public.transactions: kiểm tra lại đang mở đúng project Supabase của MyMoney chưa';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'is_deleted') THEN
    RAISE EXCEPTION 'Chưa chạy migration 20261208_01 (xóa mềm giao dịch)';
  END IF;
  IF to_regprocedure('public.account_balances_as_of(date)') IS NULL THEN
    RAISE EXCEPTION 'Chưa chạy migration 20261208_02 (chốt sổ)';
  END IF;
END $$;

-- 1) Cột mới, đều nullable: NULL = theo mặc định, dữ liệu cũ giữ nguyên ý nghĩa (#12)
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS posting_date       date,
  ADD COLUMN IF NOT EXISTS cost_month         date,
  ADD COLUMN IF NOT EXISTS split_posting_date date,
  ADD COLUMN IF NOT EXISTS split_cost_month   date;

COMMENT ON COLUMN public.transactions.posting_date IS
  'Ngày hạch toán (ngân hàng ghi nhận) riêng của giao dịch. NULL = theo split_posting_date, rồi tới date.';
COMMENT ON COLUMN public.transactions.cost_month IS
  'Tháng tính chi phí (ngày 1 của tháng). NULL = theo split_cost_month; hoàn tiền theo khoản chi gốc; còn lại theo ngày hạch toán.';
COMMENT ON COLUMN public.transactions.split_posting_date IS
  'Ngày hạch toán chung của nhóm gộp, ghi giống nhau trên mọi khoản con.';
COMMENT ON COLUMN public.transactions.split_cost_month IS
  'Tháng tính chi phí chung của nhóm gộp, ghi giống nhau trên mọi khoản con.';

-- 2) Ràng buộc ở tầng DB (#7)
ALTER TABLE public.transactions
  DROP CONSTRAINT IF EXISTS chk_transactions_cost_month_first_day,
  DROP CONSTRAINT IF EXISTS chk_transactions_split_dates_need_group;
ALTER TABLE public.transactions
  ADD CONSTRAINT chk_transactions_cost_month_first_day
  CHECK ((cost_month IS NULL OR EXTRACT(DAY FROM cost_month) = 1)
     AND (split_cost_month IS NULL OR EXTRACT(DAY FROM split_cost_month) = 1)),
  ADD CONSTRAINT chk_transactions_split_dates_need_group
  CHECK (split_group_id IS NOT NULL OR (split_posting_date IS NULL AND split_cost_month IS NULL));

-- 3) Chốt sổ tính theo NGÀY HẠCH TOÁN. Hàm này chỉ dùng cho biên bản chốt;
--    số dư hiện tại trong app vẫn tính theo ngày bút toán.
CREATE OR REPLACE FUNCTION public.account_balances_as_of(p_before date)
RETURNS TABLE (account_id public.accounts.id%TYPE, balance numeric)
LANGUAGE sql
STABLE
SECURITY INVOKER          -- RLS vẫn áp dụng (#20)
AS $$
  SELECT
    a.id,
    (CASE WHEN a.type = 'payable' THEN -COALESCE(a.opening_balance, 0) ELSE COALESCE(a.opening_balance, 0) END)
    + COALESCE((
        SELECT SUM(
          CASE
            WHEN t.type = 'income'   AND t.account_id    = a.id THEN  t.amount
            WHEN t.type = 'expense'  AND t.account_id    = a.id THEN -t.amount
            WHEN t.type = 'transfer' AND t.account_id    = a.id THEN -t.amount
            WHEN t.type = 'transfer' AND t.to_account_id = a.id THEN  t.amount
            ELSE 0
          END)
        FROM public.transactions t
        WHERE (t.account_id = a.id OR t.to_account_id = a.id)
          AND t.is_deleted = false
          AND COALESCE(t.posting_date, t.split_posting_date, t.date) < p_before
      ), 0)
  FROM public.accounts a;
$$;

COMMIT;

-- Báo cho API của Supabase nạp lại danh sách cột
NOTIFY pgrst, 'reload schema';


-- ---------- DOWN (rollback) ----------
-- Chỉ chạy khi cần hoàn tác, sau khi đã đưa App.jsx về bản cũ.
-- Bước đầu lưu lại các ngày đã nhập vì bỏ cột là mất.
--
-- BEGIN;
-- CREATE TABLE IF NOT EXISTS public.transactions_posting_backup AS
--   SELECT id, posting_date, cost_month, split_posting_date, split_cost_month, now() AS backed_up_at
--     FROM public.transactions
--    WHERE num_nonnulls(posting_date, cost_month, split_posting_date, split_cost_month) > 0;
-- ALTER TABLE public.transactions_posting_backup ENABLE ROW LEVEL SECURITY;
-- Chạy lại mục 2 trong 20261208_02_period_closing.sql để trả hàm account_balances_as_of về bản cũ.
-- ALTER TABLE public.transactions
--   DROP CONSTRAINT IF EXISTS chk_transactions_split_dates_need_group,
--   DROP CONSTRAINT IF EXISTS chk_transactions_cost_month_first_day,
--   DROP COLUMN IF EXISTS split_cost_month,
--   DROP COLUMN IF EXISTS split_posting_date,
--   DROP COLUMN IF EXISTS cost_month,
--   DROP COLUMN IF EXISTS posting_date;
-- COMMIT;
