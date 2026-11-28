-- ==============================================================================
-- Migration 0020: MCP Write Permissions, Updated-At Trigger & Realtime Publication
-- ==============================================================================

BEGIN;

-- 1. Thêm cột phân quyền ghi cho api_tokens (mặc định false = chỉ đọc)
ALTER TABLE public.api_tokens
    ADD COLUMN IF NOT EXISTS can_write BOOLEAN NOT NULL DEFAULT false;

-- Cập nhật GRANT SELECT cho authenticated để đọc được cột can_write (vẫn giấu token_hash)
REVOKE ALL ON public.api_tokens FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, user_id, name, last4, can_write, created_at, expires_at, last_used_at, revoked_at)
    ON public.api_tokens TO authenticated;

-- 2. Cập nhật RPC create_api_token(p_name text, p_can_write boolean default false)
-- Xóa signature cũ (1 tham số) để tránh mơ hồ overload khi gọi RPC
DROP FUNCTION IF EXISTS public.create_api_token(TEXT);

CREATE OR REPLACE FUNCTION public.create_api_token(
    p_name TEXT DEFAULT 'Antigravity',
    p_can_write BOOLEAN DEFAULT false
)
RETURNS TABLE (id UUID, token TEXT, expires_at TIMESTAMPTZ, can_write BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
    v_user_id UUID := auth.uid();
    v_name TEXT;
    v_can_write BOOLEAN := COALESCE(p_can_write, false);
    v_active_count INT;
    v_rate_allowed BOOLEAN;
    v_reset_at TIMESTAMPTZ;
    v_raw_token TEXT;
    v_token_hash TEXT;
    v_last4 TEXT;
    v_new_id UUID;
    v_expires_at TIMESTAMPTZ;
BEGIN
    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'unauthenticated: Vui lòng đăng nhập để tạo token.' USING ERRCODE = '28000';
    END IF;

    v_name := COALESCE(NULLIF(btrim(p_name), ''), 'Antigravity');
    IF char_length(v_name) < 1 OR char_length(v_name) > 60 THEN
        RAISE EXCEPTION 'invalid_name: Tên token phải từ 1 đến 60 ký tự.' USING ERRCODE = '22023';
    END IF;

    -- Tận dụng bảng rate_limits (0003) nếu có trên DB; nếu chưa có thì fallback đếm trực tiếp trên api_tokens
    IF to_regprocedure('public.consume_rate_limit(uuid,text,integer,interval)') IS NOT NULL THEN
        SELECT rl.allowed, rl.reset_at
        INTO v_rate_allowed, v_reset_at
        FROM public.consume_rate_limit(v_user_id, 'create_api_token'::text, 10, INTERVAL '1 hour') AS rl;

        IF NOT COALESCE(v_rate_allowed, true) THEN
            RAISE EXCEPTION 'rate_limited: Bạn tạo token quá nhanh. Vui lòng thử lại sau %.', v_reset_at USING ERRCODE = 'P0001';
        END IF;
    ELSE
        SELECT COUNT(*)
        INTO v_active_count
        FROM public.api_tokens t
        WHERE t.user_id = v_user_id
          AND t.created_at > NOW() - INTERVAL '1 hour';

        IF v_active_count >= 10 THEN
            RAISE EXCEPTION 'rate_limited: Bạn tạo token quá nhanh. Vui lòng thử lại sau ít phút.' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    -- Giới hạn tối đa 5 token còn hiệu lực (chưa thu hồi và chưa hết hạn)
    SELECT COUNT(*)
    INTO v_active_count
    FROM public.api_tokens t
    WHERE t.user_id = v_user_id
      AND t.revoked_at IS NULL
      AND t.expires_at > NOW();

    IF v_active_count >= 5 THEN
        RAISE EXCEPTION 'token_limit_reached: Mỗi tài khoản chỉ được có tối đa 5 token đang hoạt động. Vui lòng thu hồi token cũ trước.' USING ERRCODE = 'P0001';
    END IF;

    -- Sinh token: 'gl_' + 64 ký tự hex ngẫu nhiên (32 bytes)
    v_raw_token := 'gl_' || encode(gen_random_bytes(32), 'hex');
    v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');
    v_last4 := right(v_raw_token, 4);
    v_expires_at := NOW() + INTERVAL '90 days';

    INSERT INTO public.api_tokens (user_id, name, token_hash, last4, can_write, expires_at)
    VALUES (v_user_id, v_name, v_token_hash, v_last4, v_can_write, v_expires_at)
    RETURNING api_tokens.id INTO v_new_id;

    RETURN QUERY SELECT v_new_id, v_raw_token, v_expires_at, v_can_write;
END;
$$;

REVOKE ALL ON FUNCTION public.create_api_token(TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_api_token(TEXT, BOOLEAN) TO authenticated;

-- 3. Đảm bảo trigger BEFORE UPDATE trên desk_documents tự đặt updated_at = NOW()
CREATE OR REPLACE FUNCTION public.handle_desk_documents_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_desk_documents_updated ON public.desk_documents;
CREATE TRIGGER on_desk_documents_updated
    BEFORE UPDATE ON public.desk_documents
    FOR EACH ROW EXECUTE FUNCTION public.handle_desk_documents_updated_at();

-- 4. Bổ sung public.document_pages vào publication supabase_realtime nếu chưa có
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
       AND NOT EXISTS (
           SELECT 1
           FROM pg_publication_tables
           WHERE pubname = 'supabase_realtime'
             AND schemaname = 'public'
             AND tablename = 'document_pages'
       ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.document_pages;
    END IF;
END;
$$;

COMMIT;
