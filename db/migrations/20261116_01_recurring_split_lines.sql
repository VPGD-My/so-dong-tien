-- =====================================================================
-- Migration 20261116_01 · Khoản định kỳ gộp (recurring_items.split_lines)
-- Chạy thử trên staging trước production (#13). Rollback ở cuối file.
-- =====================================================================

-- ---------- UP ----------
BEGIN;

-- 1) Cột mới, nullable → tương thích ngược với app cũ (#12)
ALTER TABLE public.recurring_items
  ADD COLUMN IF NOT EXISTS split_lines jsonb;

COMMENT ON COLUMN public.recurring_items.split_lines IS
  'Khoản định kỳ gộp: mảng [{category, member, amount}] (>= 2 phần tử). NULL = khoản thường.';

-- 2) Ràng buộc ở tầng DB (#7)
ALTER TABLE public.recurring_items
  ADD CONSTRAINT chk_recurring_items_split_lines
  CHECK (
    split_lines IS NULL
    OR (jsonb_typeof(split_lines) = 'array' AND jsonb_array_length(split_lines) >= 2)
  );

-- 3) Ghi nhận 1 kỳ của khoản định kỳ gộp trong MỘT transaction (#16):
--    - gọi log_recurring_occurrence sẵn có cho khoản đầu tiên (giữ nguyên kiểm tra
--      STALE_DONE_COUNT, unique occurrence_index và tăng done_count),
--    - gắn split_group_id cho khoản đó,
--    - thêm các khoản còn lại (occurrence_index = NULL) cùng split_group_id.
--    Lỗi ở bất kỳ bước nào → toàn bộ kỳ được rollback.
CREATE OR REPLACE FUNCTION public.log_recurring_occurrence_split(
  p_recurring_id     transactions.recurring_id%TYPE,
  p_occurrence_index integer,
  p_date             date,
  p_account_id       transactions.account_id%TYPE,
  p_note             text,
  p_lines            jsonb
)
RETURNS SETOF public.transactions
LANGUAGE plpgsql
SECURITY INVOKER          -- chạy với quyền người dùng, RLS vẫn áp dụng (#20)
AS $$
DECLARE
  v_first     jsonb;
  v_amount    transactions.amount%TYPE;
  v_category  transactions.category%TYPE;
  v_member    transactions.member%TYPE;
  v_anchor_id transactions.id%TYPE;
  v_type      transactions.type%TYPE;
  v_group     transactions.split_group_id%TYPE := gen_random_uuid();
BEGIN
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) < 2 THEN
    RAISE EXCEPTION 'SPLIT_NEEDS_2_LINES';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_lines) AS l(x)
    WHERE COALESCE((x->>'amount')::numeric, 0) <= 0
       OR COALESCE(x->>'category', '') = ''
  ) THEN
    RAISE EXCEPTION 'SPLIT_LINE_INVALID';
  END IF;

  v_first    := p_lines->0;
  v_amount   := (v_first->>'amount')::numeric;
  v_category := v_first->>'category';
  v_member   := NULLIF(v_first->>'member', '');

  -- Khoản đầu tiên: đi qua RPC sẵn có (kiểm tra trùng kỳ + tăng done_count)
  PERFORM public.log_recurring_occurrence(
    p_recurring_id     := p_recurring_id,
    p_occurrence_index := p_occurrence_index,
    p_date             := p_date,
    p_amount           := v_amount,
    p_category         := v_category,
    p_member           := v_member,
    p_account_id       := p_account_id,
    p_note             := p_note
  );

  SELECT t.id, t.type
    INTO v_anchor_id, v_type
    FROM public.transactions t
   WHERE t.recurring_id = p_recurring_id
     AND t.occurrence_index = p_occurrence_index;

  IF v_anchor_id IS NULL THEN
    RAISE EXCEPTION 'SPLIT_ANCHOR_NOT_FOUND';
  END IF;

  UPDATE public.transactions
     SET split_group_id = v_group
   WHERE id = v_anchor_id;

  INSERT INTO public.transactions
    (type, date, amount, category, member, account_id, note, recurring_id, split_group_id)
  SELECT v_type, p_date, (l.x->>'amount')::numeric, l.x->>'category',
         NULLIF(l.x->>'member', ''), p_account_id, p_note, p_recurring_id, v_group
    FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS l(x, ord)
   WHERE l.ord > 1;

  RETURN QUERY
    SELECT t.* FROM public.transactions t
     WHERE t.split_group_id = v_group
     ORDER BY t.occurrence_index NULLS LAST;
END;
$$;

COMMIT;


-- ---------- DOWN (rollback) ----------
-- Chỉ chạy khi cần hoàn tác. Trước khi xoá cột, chuyển các khoản định kỳ gộp
-- về khoản thường hoặc lưu bản sao split_lines nếu cần giữ lại.
--
-- BEGIN;
-- DROP FUNCTION IF EXISTS public.log_recurring_occurrence_split;
-- ALTER TABLE public.recurring_items DROP CONSTRAINT IF EXISTS chk_recurring_items_split_lines;
-- ALTER TABLE public.recurring_items DROP COLUMN IF EXISTS split_lines;
-- COMMIT;
