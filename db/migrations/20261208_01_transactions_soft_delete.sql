-- =====================================================================
-- Migration 20261208_01 · Xóa mềm giao dịch (transactions)
-- Chạy TRƯỚC khi deploy App.jsx mới. Rollback ở cuối file.
-- =====================================================================

-- ---------- UP ----------
BEGIN;

-- 1) Cột đánh dấu xóa (nullable / có default → app cũ vẫn chạy được, #12)
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS is_deleted               boolean     NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS deleted_at               timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by               uuid,
  ADD COLUMN IF NOT EXISTS restored_at              timestamptz,
  -- Kỳ của khoản định kỳ: khi xóa, occurrence_index được dời sang đây để nhường chỗ
  -- cho lần ghi nhận lại (ràng buộc unique recurring_id + occurrence_index), không mất giá trị cũ.
  ADD COLUMN IF NOT EXISTS deleted_occurrence_index integer;

COMMENT ON COLUMN public.transactions.is_deleted IS 'Xóa mềm: true = đã xóa, app không tính vào số dư.';
COMMENT ON COLUMN public.transactions.deleted_at IS 'Lần xóa gần nhất (giữ lại cả sau khi khôi phục).';
COMMENT ON COLUMN public.transactions.restored_at IS 'Lần khôi phục gần nhất.';

-- 2) Ràng buộc ở tầng DB (#7)
ALTER TABLE public.transactions
  ADD CONSTRAINT chk_transactions_deleted_has_time
  CHECK (NOT is_deleted OR deleted_at IS NOT NULL);
ALTER TABLE public.transactions
  ADD CONSTRAINT chk_transactions_deleted_no_occurrence
  CHECK (NOT is_deleted OR occurrence_index IS NULL);

-- 3) Index (#18): app tải giao dịch đang dùng theo ngày; thùng rác theo thời điểm xóa
CREATE INDEX IF NOT EXISTS idx_transactions_active_date
  ON public.transactions (date DESC, id) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_transactions_deleted_at
  ON public.transactions (deleted_at DESC) WHERE is_deleted = true;

-- 4) Xóa mềm nhiều giao dịch trong MỘT câu lệnh (nguyên tử, #16)
CREATE OR REPLACE FUNCTION public.soft_delete_transactions(p_ids uuid[])
RETURNS integer
LANGUAGE sql
SECURITY INVOKER          -- chạy với quyền người dùng, RLS vẫn áp dụng (#20)
AS $$
  WITH u AS (
    UPDATE public.transactions
       SET is_deleted               = true,
           deleted_at               = now(),
           deleted_by               = auth.uid(),
           deleted_occurrence_index = occurrence_index,
           occurrence_index         = NULL
     WHERE id = ANY(p_ids)
       AND is_deleted = false
    RETURNING 1
  )
  SELECT count(*)::integer FROM u;
$$;

-- 5) Khôi phục: trả kỳ định kỳ về chỗ cũ nếu chỗ đó còn trống
CREATE OR REPLACE FUNCTION public.restore_transactions(p_ids uuid[])
RETURNS SETOF public.transactions
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  RETURN QUERY
  UPDATE public.transactions t
     SET is_deleted       = false,
         restored_at      = now(),
         occurrence_index = CASE
           WHEN t.deleted_occurrence_index IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM public.transactions o
               WHERE o.recurring_id = t.recurring_id
                 AND o.occurrence_index = t.deleted_occurrence_index
            )
           THEN t.deleted_occurrence_index
           ELSE NULL
         END,
         deleted_occurrence_index = NULL
   WHERE t.id = ANY(p_ids)
     AND t.is_deleted = true
  RETURNING t.*;
END;
$$;

-- 6) Đưa 20 giao dịch đã gỡ ngày 08/12 (đang nằm ở bảng transactions_removed)
--    trở lại bảng chính dưới dạng ĐÃ XÓA MỀM, để xem và khôi phục được ngay trong app.
--    Bảng transactions_removed vẫn giữ nguyên làm bản lưu trữ.
DO $$
DECLARE cols text;
BEGIN
  IF to_regclass('public.transactions_removed') IS NULL THEN
    RETURN;
  END IF;

  SELECT string_agg(quote_ident(c.column_name), ', ' ORDER BY c.ordinal_position)
    INTO cols
    FROM information_schema.columns c
   WHERE c.table_schema = 'public'
     AND c.table_name   = 'transactions'
     AND c.column_name IN (
       SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'transactions_removed'
     )
     AND c.column_name NOT IN ('is_deleted', 'deleted_at', 'deleted_by', 'restored_at',
                               'deleted_occurrence_index', 'occurrence_index');

  EXECUTE format(
    'INSERT INTO public.transactions (%1$s, is_deleted, deleted_at, deleted_occurrence_index)
     SELECT %1$s, true, r.removed_at, r.occurrence_index
       FROM public.transactions_removed r
      WHERE NOT EXISTS (SELECT 1 FROM public.transactions t WHERE t.id = r.id)',
    cols
  );
END $$;

COMMIT;


-- ---------- DOWN (rollback) ----------
-- Chỉ chạy khi cần hoàn tác. Bỏ cột is_deleted thì các giao dịch đã xóa mềm sẽ
-- được tính lại vào số dư, nên bước đầu chuyển chúng sang bảng lưu trữ trước.
--
-- BEGIN;
-- CREATE TABLE IF NOT EXISTS public.transactions_soft_deleted AS
--   SELECT * FROM public.transactions WHERE false;
-- INSERT INTO public.transactions_soft_deleted
--   SELECT * FROM public.transactions WHERE is_deleted = true;
-- ALTER TABLE public.transactions_soft_deleted ENABLE ROW LEVEL SECURITY;
-- DELETE FROM public.transactions WHERE is_deleted = true;
-- DROP FUNCTION IF EXISTS public.restore_transactions(uuid[]);
-- DROP FUNCTION IF EXISTS public.soft_delete_transactions(uuid[]);
-- DROP INDEX IF EXISTS public.idx_transactions_deleted_at;
-- DROP INDEX IF EXISTS public.idx_transactions_active_date;
-- ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS chk_transactions_deleted_no_occurrence;
-- ALTER TABLE public.transactions DROP CONSTRAINT IF EXISTS chk_transactions_deleted_has_time;
-- ALTER TABLE public.transactions
--   DROP COLUMN IF EXISTS deleted_occurrence_index,
--   DROP COLUMN IF EXISTS restored_at,
--   DROP COLUMN IF EXISTS deleted_by,
--   DROP COLUMN IF EXISTS deleted_at,
--   DROP COLUMN IF EXISTS is_deleted;
-- COMMIT;
