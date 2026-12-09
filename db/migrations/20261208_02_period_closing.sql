-- =====================================================================
-- Migration 20261208_02 · Số dư đầu kỳ do DB tính + Biên bản chốt cuối năm
-- Cần chạy SAU migration 20261208_01 (xóa mềm). Chạy TRƯỚC khi deploy App.jsx mới.
-- Rollback ở cuối file.
-- =====================================================================

-- ---------- UP ----------
BEGIN;

-- 1) Index cho việc cộng số dư theo tài khoản (#18)
CREATE INDEX IF NOT EXISTS idx_transactions_account_date
  ON public.transactions (account_id, date) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_transactions_to_account_date
  ON public.transactions (to_account_id, date) WHERE is_deleted = false AND to_account_id IS NOT NULL;

-- 2) Số dư mọi tài khoản NGAY TRƯỚC một ngày (không tính giao dịch của ngày đó).
--    Cùng công thức với app: số dư đầu kỳ (tài khoản phải trả tính âm) + thu − chi − chuyển đi + chuyển đến.
--    App gọi hàm này với ngày đầu cửa sổ 12 tháng, nên không cần tải giao dịch cũ hơn.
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
          AND t.date < p_before
      ), 0)
  FROM public.accounts a;
$$;

-- 3) Biên bản chốt: phần đầu (mỗi lần chốt một dòng)
CREATE TABLE IF NOT EXISTS public.period_closings (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL DEFAULT auth.uid(),
  period_end  date        NOT NULL,                       -- ngày chốt, vd 2026-12-31
  note        varchar(500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid        DEFAULT auth.uid(),
  is_deleted  boolean     NOT NULL DEFAULT false,         -- chốt lại thì biên bản cũ được đánh dấu xóa, không ghi đè (#2)
  deleted_at  timestamptz,
  deleted_by  uuid,
  CONSTRAINT chk_period_closings_deleted_has_time CHECK (NOT is_deleted OR deleted_at IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_period_closings_active
  ON public.period_closings (user_id, period_end) WHERE is_deleted = false;

-- 4) Biên bản chốt: số dư từng tài khoản tại ngày chốt (khóa ngoại cùng kiểu với accounts.id)
DO $$
DECLARE acc_id_type text;
BEGIN
  SELECT format_type(atttypid, atttypmod) INTO acc_id_type
    FROM pg_attribute
   WHERE attrelid = 'public.accounts'::regclass AND attname = 'id';

  EXECUTE format($f$
    CREATE TABLE IF NOT EXISTS public.period_closing_balances (
      id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id       uuid          NOT NULL DEFAULT auth.uid(),
      closing_id    uuid          NOT NULL REFERENCES public.period_closings(id),
      account_id    %s            NOT NULL REFERENCES public.accounts(id),
      account_name  varchar(200)  NOT NULL,    -- lưu lại tên lúc chốt, đổi tên tài khoản sau này không ảnh hưởng
      account_type  varchar(50),
      balance       numeric(18,2) NOT NULL,
      created_at    timestamptz   NOT NULL DEFAULT now(),
      created_by    uuid          DEFAULT auth.uid()
    )$f$, acc_id_type);
END $$;
CREATE INDEX IF NOT EXISTS idx_period_closing_balances_closing
  ON public.period_closing_balances (closing_id);

-- 5) RLS: mỗi người chỉ thấy biên bản của mình
ALTER TABLE public.period_closings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.period_closing_balances ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS period_closings_own ON public.period_closings;
CREATE POLICY period_closings_own ON public.period_closings
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS period_closing_balances_own ON public.period_closing_balances;
CREATE POLICY period_closing_balances_own ON public.period_closing_balances
  FOR ALL USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- 6) Chốt sổ trong MỘT transaction (#16): đánh dấu xóa biên bản cũ cùng ngày (nếu chốt lại),
--    tạo biên bản mới và ghi số dư từng tài khoản tại cuối ngày p_period_end.
CREATE OR REPLACE FUNCTION public.close_period(p_period_end date, p_note text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE v_id uuid;
BEGIN
  IF p_period_end >= current_date THEN
    RAISE EXCEPTION 'CLOSE_PERIOD_NOT_ENDED: chỉ chốt được kỳ đã kết thúc';
  END IF;

  UPDATE public.period_closings
     SET is_deleted = true, deleted_at = now(), deleted_by = auth.uid()
   WHERE period_end = p_period_end
     AND user_id = auth.uid()
     AND is_deleted = false;

  INSERT INTO public.period_closings (period_end, note)
  VALUES (p_period_end, p_note)
  RETURNING id INTO v_id;

  INSERT INTO public.period_closing_balances (closing_id, account_id, account_name, account_type, balance)
  SELECT v_id, a.id, a.name, a.type, b.balance
    FROM public.account_balances_as_of(p_period_end + 1) b
    JOIN public.accounts a ON a.id = b.account_id;

  RETURN v_id;
END;
$$;

COMMIT;


-- ---------- DOWN (rollback) ----------
-- Biên bản chốt là dữ liệu lịch sử: trước khi bỏ bảng, sao lưu ra CSV nếu cần giữ.
--
-- BEGIN;
-- DROP FUNCTION IF EXISTS public.close_period(date, text);
-- DROP TABLE IF EXISTS public.period_closing_balances;
-- DROP TABLE IF EXISTS public.period_closings;
-- DROP FUNCTION IF EXISTS public.account_balances_as_of(date);
-- DROP INDEX IF EXISTS public.idx_transactions_to_account_date;
-- DROP INDEX IF EXISTS public.idx_transactions_account_date;
-- COMMIT;
