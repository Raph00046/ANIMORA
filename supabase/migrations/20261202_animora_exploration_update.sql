-- ============================================================================
-- ANIMORA UNESA Field-Test Update Migration
-- Safe & idempotent migration: preserves all existing users & progress.
-- Covers:
--   1. Per-user, per-animal quiz completion & point deduplication (max 160 pts)
--   2. Server-authoritative 10-minute exploration timer
--   3. Idempotent NesaMate event sync log (started & completed)
--   4. Atomic PL/pgSQL RPCs + RLS hardening
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Extend public.users with server-side exploration timer columns
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS exploration_status text NOT NULL DEFAULT 'not_started',
  ADD COLUMN IF NOT EXISTS exploration_started_at timestamptz,
  ADD COLUMN IF NOT EXISTS exploration_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS exploration_ended_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_exploration_status_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_exploration_status_check
      CHECK (exploration_status IN ('not_started', 'active', 'completed', 'expired'));
  END IF;
END $$;

-- 2. Extend public.quiz_sessions for resumable & atomic per-question tracking
ALTER TABLE public.quiz_sessions
  ADD COLUMN IF NOT EXISTS answered_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS points_awarded integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- Clean up any legacy duplicate open quiz sessions before adding partial unique index
WITH ranked_open_sessions AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY user_id, animal_key ORDER BY created_at DESC, id DESC) AS rn
  FROM public.quiz_sessions
  WHERE completed_at IS NULL
)
UPDATE public.quiz_sessions qs
SET completed_at = now()
FROM ranked_open_sessions ros
WHERE qs.id = ros.id
  AND ros.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_quiz_sessions_active_user_animal
  ON public.quiz_sessions (user_id, animal_key)
  WHERE completed_at IS NULL;

-- 3. Per-user, per-animal completion table (1x points per species per user)
CREATE TABLE IF NOT EXISTS public.user_animal_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  animal_key text NOT NULL CHECK (animal_key IN (
    'rusa_biasa', 'rusa_tutul', 'iguana', 'merak',
    'burung_dara', 'angsa', 'ayam', 'bebek'
  )),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  points_awarded integer NOT NULL DEFAULT 0 CHECK (points_awarded >= 0 AND points_awarded <= 20),
  questions_answered integer NOT NULL DEFAULT 0 CHECK (questions_answered >= 0 AND questions_answered <= 2),
  first_scanned_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (user_id, animal_key)
);

CREATE INDEX IF NOT EXISTS idx_user_animal_progress_user_status
  ON public.user_animal_progress (user_id, status);

-- Backfill existing completed animals from users.scanned_animals (supports text[] or jsonb)
DO $$
DECLARE
  v_col_type text;
BEGIN
  SELECT data_type INTO v_col_type
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name = 'users'
    AND column_name = 'scanned_animals';

  IF v_col_type = 'ARRAY' THEN
    INSERT INTO public.user_animal_progress (
      user_id, animal_key, status, points_awarded, questions_answered, first_scanned_at, completed_at
    )
    SELECT
      u.id,
      a.animal_key,
      'completed',
      0,
      2,
      COALESCE(u.registered_at, now()),
      COALESCE(u.last_active, now())
    FROM public.users u
    CROSS JOIN LATERAL unnest(COALESCE(u.scanned_animals, ARRAY[]::text[])) AS a(animal_key)
    WHERE a.animal_key IN (
      'rusa_biasa', 'rusa_tutul', 'iguana', 'merak',
      'burung_dara', 'angsa', 'ayam', 'bebek'
    )
    ON CONFLICT (user_id, animal_key) DO NOTHING;
  ELSIF v_col_type = 'jsonb' THEN
    INSERT INTO public.user_animal_progress (
      user_id, animal_key, status, points_awarded, questions_answered, first_scanned_at, completed_at
    )
    SELECT
      u.id,
      a.animal_key,
      'completed',
      0,
      2,
      COALESCE(u.registered_at, now()),
      COALESCE(u.last_active, now())
    FROM public.users u
    CROSS JOIN LATERAL jsonb_array_elements_text(COALESCE(u.scanned_animals, '[]'::jsonb)) AS a(animal_key)
    WHERE a.animal_key IN (
      'rusa_biasa', 'rusa_tutul', 'iguana', 'merak',
      'burung_dara', 'angsa', 'ayam', 'bebek'
    )
    ON CONFLICT (user_id, animal_key) DO NOTHING;
  END IF;
END $$;

-- Mark any open quiz_sessions belonging to already-completed animals as closed
UPDATE public.quiz_sessions qs
SET completed_at = COALESCE(uap.completed_at, now())
FROM public.user_animal_progress uap
WHERE qs.user_id = uap.user_id
  AND qs.animal_key = uap.animal_key
  AND uap.status = 'completed'
  AND qs.completed_at IS NULL;

-- Mark users who already completed all 8 animals before this migration as completed
UPDATE public.users u
SET
  exploration_status = 'completed',
  exploration_started_at = COALESCE(u.exploration_started_at, u.registered_at, now()),
  exploration_ends_at = COALESCE(u.exploration_ends_at, COALESCE(u.exploration_started_at, u.registered_at, now()) + interval '10 minutes'),
  exploration_ended_at = COALESCE(u.exploration_ended_at, u.last_active, now())
WHERE u.exploration_status = 'not_started'
  AND (
    SELECT COUNT(*)
    FROM public.user_animal_progress uap
    WHERE uap.user_id = u.id AND uap.status = 'completed'
  ) >= 8;

-- 4. NesaMate idempotent event sync log
CREATE TABLE IF NOT EXISTS public.nesamate_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  visitor_id bigint NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('started', 'completed')),
  event_id text NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  http_status integer,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, event_type)
);

CREATE INDEX IF NOT EXISTS idx_nesamate_events_user_status
  ON public.nesamate_events (user_id, status);

-- 5. Enable Row Level Security (backend uses service_role / secret key)
ALTER TABLE public.user_animal_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nesamate_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.user_animal_progress FROM anon, authenticated;
REVOKE ALL ON public.nesamate_events FROM anon, authenticated;

-- 6. Internal helper to sync users.scanned_animals & users.badges from user_animal_progress
CREATE OR REPLACE FUNCTION public._sync_user_animal_arrays(p_user_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_scanned_type text;
  v_badges_type text;
BEGIN
  SELECT data_type INTO v_scanned_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'scanned_animals';

  SELECT data_type INTO v_badges_type
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'badges';

  IF v_scanned_type = 'ARRAY' THEN
    UPDATE public.users u
    SET scanned_animals = COALESCE((
      SELECT array_agg(uap.animal_key ORDER BY uap.first_scanned_at, uap.animal_key)
      FROM public.user_animal_progress uap
      WHERE uap.user_id = p_user_id AND uap.status = 'completed'
    ), ARRAY[]::text[])
    WHERE u.id = p_user_id;
  ELSIF v_scanned_type = 'jsonb' THEN
    UPDATE public.users u
    SET scanned_animals = COALESCE((
      SELECT jsonb_agg(uap.animal_key ORDER BY uap.first_scanned_at, uap.animal_key)
      FROM public.user_animal_progress uap
      WHERE uap.user_id = p_user_id AND uap.status = 'completed'
    ), '[]'::jsonb)
    WHERE u.id = p_user_id;
  END IF;

  IF v_badges_type = 'ARRAY' THEN
    UPDATE public.users u
    SET badges = COALESCE((
      SELECT array_agg(uap.animal_key ORDER BY uap.first_scanned_at, uap.animal_key)
      FROM public.user_animal_progress uap
      WHERE uap.user_id = p_user_id AND uap.status = 'completed'
    ), ARRAY[]::text[])
    WHERE u.id = p_user_id;
  ELSIF v_badges_type = 'jsonb' THEN
    UPDATE public.users u
    SET badges = COALESCE((
      SELECT jsonb_agg(uap.animal_key ORDER BY uap.first_scanned_at, uap.animal_key)
      FROM public.user_animal_progress uap
      WHERE uap.user_id = p_user_id AND uap.status = 'completed'
    ), '[]'::jsonb)
    WHERE u.id = p_user_id;
  END IF;
END;
$$;

-- 7. Helper to build canonical exploration state snapshot
CREATE OR REPLACE FUNCTION public._build_exploration_state(p_user_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_now timestamptz := now();
  v_completed_animals jsonb;
  v_in_progress_animals jsonb;
  v_remaining_seconds integer := 600;
  v_duration_seconds integer := 0;
BEGIN
  SELECT * INTO v_user FROM public.users WHERE id = p_user_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(jsonb_agg(animal_key ORDER BY first_scanned_at, animal_key), '[]'::jsonb)
  INTO v_completed_animals
  FROM public.user_animal_progress
  WHERE user_id = p_user_id AND status = 'completed';

  SELECT COALESCE(jsonb_agg(animal_key ORDER BY first_scanned_at, animal_key), '[]'::jsonb)
  INTO v_in_progress_animals
  FROM public.user_animal_progress
  WHERE user_id = p_user_id AND status = 'in_progress';

  IF v_user.exploration_status = 'not_started' THEN
    v_remaining_seconds := 600;
    v_duration_seconds := 0;
  ELSIF v_user.exploration_status = 'active' THEN
    v_remaining_seconds := GREATEST(0, CEIL(EXTRACT(EPOCH FROM (v_user.exploration_ends_at - v_now)))::integer);
    v_duration_seconds := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (v_now - v_user.exploration_started_at)))::integer);
  ELSIF v_user.exploration_status IN ('completed', 'expired') THEN
    v_remaining_seconds := 0;
    IF v_user.exploration_started_at IS NOT NULL THEN
      v_duration_seconds := GREATEST(
        1,
        FLOOR(EXTRACT(EPOCH FROM (
          LEAST(COALESCE(v_user.exploration_ended_at, v_now), COALESCE(v_user.exploration_ends_at, v_now))
          - v_user.exploration_started_at
        )))::integer
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'status', v_user.exploration_status,
    'startedAt', v_user.exploration_started_at,
    'endsAt', v_user.exploration_ends_at,
    'endedAt', v_user.exploration_ended_at,
    'serverNow', v_now,
    'remainingSeconds', v_remaining_seconds,
    'durationSeconds', v_duration_seconds,
    'totalPoints', LEAST(160, COALESCE(v_user.total_points, 0)),
    'rawTotalPoints', COALESCE(v_user.total_points, 0),
    'maxPoints', 160,
    'completedAnimals', v_completed_animals,
    'inProgressAnimals', v_in_progress_animals,
    'completedCount', jsonb_array_length(v_completed_animals),
    'totalAnimals', 8
  );
END;
$$;

-- 8. RPC: get_exploration_state (authoritative server check + auto-expire on timeout)
CREATE OR REPLACE FUNCTION public.get_exploration_state(p_user_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_now timestamptz := now();
  v_completed_count integer;
BEGIN
  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  SELECT COUNT(*) INTO v_completed_count
  FROM public.user_animal_progress
  WHERE user_id = p_user_id AND status = 'completed';

  IF v_user.exploration_status IN ('not_started', 'active') AND v_completed_count >= 8 THEN
    UPDATE public.users
    SET
      exploration_status = 'completed',
      exploration_started_at = COALESCE(exploration_started_at, v_now),
      exploration_ends_at = COALESCE(exploration_ends_at, v_now + interval '10 minutes'),
      exploration_ended_at = COALESCE(exploration_ended_at, v_now)
    WHERE id = p_user_id;
  ELSIF v_user.exploration_status = 'active'
    AND v_user.exploration_ends_at IS NOT NULL
    AND v_now >= v_user.exploration_ends_at THEN
    UPDATE public.users
    SET
      exploration_status = 'expired',
      exploration_ended_at = v_user.exploration_ends_at
    WHERE id = p_user_id;
  END IF;

  RETURN public._build_exploration_state(p_user_id);
END;
$$;

-- 9. RPC: record_exploration_scan (starts 10-min timer ONLY on 1st scan, checks duplicate animal)
CREATE OR REPLACE FUNCTION public.record_exploration_scan(p_user_id text, p_animal_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_now timestamptz := now();
  v_just_started boolean := false;
  v_already_completed boolean := false;
  v_completed_count integer := 0;
BEGIN
  IF p_animal_key NOT IN (
    'rusa_biasa', 'rusa_tutul', 'iguana', 'merak',
    'burung_dara', 'angsa', 'ayam', 'bebek'
  ) THEN
    RAISE EXCEPTION 'INVALID_ANIMAL_KEY';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  SELECT COUNT(*) INTO v_completed_count
  FROM public.user_animal_progress
  WHERE user_id = p_user_id AND status = 'completed';

  IF v_user.exploration_status IN ('not_started', 'active') AND v_completed_count >= 8 THEN
    UPDATE public.users
    SET
      exploration_status = 'completed',
      exploration_started_at = COALESCE(exploration_started_at, v_now),
      exploration_ends_at = COALESCE(exploration_ends_at, v_now + interval '10 minutes'),
      exploration_ended_at = COALESCE(exploration_ended_at, v_now)
    WHERE id = p_user_id;
    SELECT * INTO v_user FROM public.users WHERE id = p_user_id;
  ELSIF v_user.exploration_status = 'active'
    AND v_user.exploration_ends_at IS NOT NULL
    AND v_now >= v_user.exploration_ends_at THEN
    UPDATE public.users
    SET
      exploration_status = 'expired',
      exploration_ended_at = v_user.exploration_ends_at
    WHERE id = p_user_id;
    SELECT * INTO v_user FROM public.users WHERE id = p_user_id;
  END IF;

  IF v_user.exploration_status IN ('completed', 'expired') THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'justStarted', false,
      'alreadyCompleted', false,
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  -- Start 10-minute timer only on the very first successful scan
  IF v_user.exploration_status = 'not_started' OR v_user.exploration_started_at IS NULL THEN
    UPDATE public.users
    SET
      exploration_status = 'active',
      exploration_started_at = v_now,
      exploration_ends_at = v_now + interval '10 minutes',
      last_active = v_now
    WHERE id = p_user_id;
    v_just_started := true;
  ELSE
    UPDATE public.users
    SET last_active = v_now
    WHERE id = p_user_id;
  END IF;

  -- Check whether this species quiz is already completed for this participant
  SELECT EXISTS (
    SELECT 1
    FROM public.user_animal_progress
    WHERE user_id = p_user_id
      AND animal_key = p_animal_key
      AND status = 'completed'
  ) INTO v_already_completed;

  RETURN jsonb_build_object(
    'allowed', true,
    'justStarted', v_just_started,
    'alreadyCompleted', v_already_completed,
    'exploration', public._build_exploration_state(p_user_id)
  );
END;
$$;

-- 10. RPC: prepare_quiz_session (atomic check + resume unfinished quiz or create new)
CREATE OR REPLACE FUNCTION public.prepare_quiz_session(
  p_user_id text,
  p_animal_key text,
  p_questions jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_now timestamptz := now();
  v_progress public.user_animal_progress%ROWTYPE;
  v_session public.quiz_sessions%ROWTYPE;
  v_completed_count integer := 0;
BEGIN
  IF p_animal_key NOT IN (
    'rusa_biasa', 'rusa_tutul', 'iguana', 'merak',
    'burung_dara', 'angsa', 'ayam', 'bebek'
  ) THEN
    RAISE EXCEPTION 'INVALID_ANIMAL_KEY';
  END IF;

  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  SELECT COUNT(*) INTO v_completed_count
  FROM public.user_animal_progress
  WHERE user_id = p_user_id AND status = 'completed';

  IF v_user.exploration_status IN ('not_started', 'active') AND v_completed_count >= 8 THEN
    UPDATE public.users
    SET
      exploration_status = 'completed',
      exploration_started_at = COALESCE(exploration_started_at, v_now),
      exploration_ends_at = COALESCE(exploration_ends_at, v_now + interval '10 minutes'),
      exploration_ended_at = COALESCE(exploration_ended_at, v_now)
    WHERE id = p_user_id;
    SELECT * INTO v_user FROM public.users WHERE id = p_user_id;
  ELSIF v_user.exploration_status = 'active'
    AND v_user.exploration_ends_at IS NOT NULL
    AND v_now >= v_user.exploration_ends_at THEN
    UPDATE public.users
    SET
      exploration_status = 'expired',
      exploration_ended_at = v_user.exploration_ends_at
    WHERE id = p_user_id;
    SELECT * INTO v_user FROM public.users WHERE id = p_user_id;
  END IF;

  IF v_user.exploration_status = 'expired' THEN
    RETURN jsonb_build_object(
      'rejected', true,
      'code', 'EXPLORATION_EXPIRED',
      'message', 'Waktu eksplorasi telah habis.',
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  IF v_user.exploration_status = 'completed' THEN
    RETURN jsonb_build_object(
      'rejected', true,
      'code', 'EXPLORATION_COMPLETED',
      'message', 'Seluruh misi eksplorasi telah selesai.',
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  IF v_user.exploration_status = 'not_started' OR v_user.exploration_started_at IS NULL THEN
    RETURN jsonb_build_object(
      'rejected', true,
      'code', 'SCAN_REQUIRED',
      'message', 'Silakan pindai satwa terlebih dahulu sebelum memulai kuis.',
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  -- Block if this animal has already been completed
  SELECT * INTO v_progress
  FROM public.user_animal_progress
  WHERE user_id = p_user_id AND animal_key = p_animal_key
  FOR UPDATE;

  IF FOUND AND v_progress.status = 'completed' THEN
    RETURN jsonb_build_object(
      'rejected', true,
      'code', 'ANIMAL_ALREADY_COMPLETED',
      'message', 'Hewan ini sudah ditemukan dan kuisnya sudah diselesaikan. Tidak dapat memberikan poin tambahan.',
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  IF NOT FOUND THEN
    INSERT INTO public.user_animal_progress (user_id, animal_key, status, points_awarded, questions_answered)
    VALUES (p_user_id, p_animal_key, 'in_progress', 0, 0)
    RETURNING * INTO v_progress;
  END IF;

  -- Resume existing uncompleted quiz session so participant cannot replay Q0 after refresh
  SELECT * INTO v_session
  FROM public.quiz_sessions
  WHERE user_id = p_user_id
    AND animal_key = p_animal_key
    AND completed_at IS NULL
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'rejected', false,
      'resumed', true,
      'sessionId', v_session.id,
      'questions', v_session.questions,
      'answeredQuestions', COALESCE(v_session.answered_questions, '[]'::jsonb),
      'sessionPoints', COALESCE(v_session.points_awarded, 0),
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  INSERT INTO public.quiz_sessions (user_id, animal_key, questions, answered_questions, points_awarded)
  VALUES (p_user_id, p_animal_key, p_questions, '[]'::jsonb, 0)
  RETURNING * INTO v_session;

  RETURN jsonb_build_object(
    'rejected', false,
    'resumed', false,
    'sessionId', v_session.id,
    'questions', v_session.questions,
    'answeredQuestions', '[]'::jsonb,
    'sessionPoints', 0,
    'exploration', public._build_exploration_state(p_user_id)
  );
END;
$$;

-- 11. RPC: submit_quiz_answer (atomic, race-proof, timer-enforced, 1x per animal, max 160 pts)
CREATE OR REPLACE FUNCTION public.submit_quiz_answer(
  p_user_id text,
  p_session_id uuid,
  p_question_index integer,
  p_selected_option integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user public.users%ROWTYPE;
  v_session public.quiz_sessions%ROWTYPE;
  v_progress public.user_animal_progress%ROWTYPE;
  v_now timestamptz := now();
  v_question jsonb;
  v_correct_index integer;
  v_explanation text;
  v_is_correct boolean;
  v_raw_delta integer;
  v_points_delta integer;
  v_new_answered jsonb;
  v_new_session_points integer;
  v_new_animal_points integer;
  v_new_questions_answered integer;
  v_new_total_points integer;
  v_animal_completed boolean := false;
  v_completed_count integer := 0;
  v_mission_completed boolean := false;
  v_animal_label text;
BEGIN
  IF p_question_index NOT IN (0, 1) OR p_selected_option < 0 OR p_selected_option > 3 THEN
    RAISE EXCEPTION 'INVALID_ANSWER_PARAMETERS';
  END IF;

  -- Lock user row first to serialize concurrent quiz requests for this user
  SELECT * INTO v_user FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND';
  END IF;

  -- Auto-expire if timer has elapsed
  IF v_user.exploration_status = 'active'
    AND v_user.exploration_ends_at IS NOT NULL
    AND v_now > v_user.exploration_ends_at THEN
    UPDATE public.users
    SET
      exploration_status = 'expired',
      exploration_ended_at = v_user.exploration_ends_at
    WHERE id = p_user_id;

    RETURN jsonb_build_object(
      'rejected', true,
      'code', 'EXPLORATION_EXPIRED',
      'message', 'Waktu eksplorasi sudah habis. Jawaban tidak dapat menambah poin.',
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  IF v_user.exploration_status <> 'active' THEN
    RETURN jsonb_build_object(
      'rejected', true,
      'code', CASE
        WHEN v_user.exploration_status = 'expired' THEN 'EXPLORATION_EXPIRED'
        WHEN v_user.exploration_status = 'completed' THEN 'EXPLORATION_COMPLETED'
        ELSE 'EXPLORATION_NOT_ACTIVE'
      END,
      'message', 'Sesi eksplorasi sudah berakhir atau belum aktif.',
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  -- Lock quiz session
  SELECT * INTO v_session
  FROM public.quiz_sessions
  WHERE id = p_session_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND OR v_session.completed_at IS NOT NULL THEN
    RETURN jsonb_build_object(
      'rejected', true,
      'code', 'QUIZ_SESSION_INACTIVE',
      'message', 'Sesi kuis sudah selesai atau tidak aktif.',
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  -- Prevent duplicate submission for the same question index
  IF COALESCE(v_session.answered_questions, '[]'::jsonb) @> jsonb_build_array(p_question_index) THEN
    RETURN jsonb_build_object(
      'rejected', true,
      'code', 'QUESTION_ALREADY_ANSWERED',
      'message', 'Pertanyaan ini sudah dijawab.',
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  -- Lock per-animal progress
  SELECT * INTO v_progress
  FROM public.user_animal_progress
  WHERE user_id = p_user_id AND animal_key = v_session.animal_key
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO public.user_animal_progress (user_id, animal_key, status, points_awarded, questions_answered)
    VALUES (p_user_id, v_session.animal_key, 'in_progress', 0, 0)
    RETURNING * INTO v_progress;
  END IF;

  IF v_progress.status = 'completed' OR v_progress.questions_answered >= 2 THEN
    UPDATE public.quiz_sessions SET completed_at = v_now WHERE id = p_session_id;
    RETURN jsonb_build_object(
      'rejected', true,
      'code', 'ANIMAL_ALREADY_COMPLETED',
      'message', 'Hewan ini sudah ditemukan dan kuisnya sudah diselesaikan. Tidak dapat memberikan poin tambahan.',
      'exploration', public._build_exploration_state(p_user_id)
    );
  END IF;

  v_question := v_session.questions -> p_question_index;
  IF v_question IS NULL THEN
    RAISE EXCEPTION 'MISSING_QUESTION';
  END IF;

  v_correct_index := (v_question ->> 'correctIndex')::integer;
  v_explanation := COALESCE(v_question ->> 'explanation', '');
  v_is_correct := (p_selected_option = v_correct_index);

  v_raw_delta := CASE WHEN v_is_correct THEN 10 ELSE 0 END;
  v_points_delta := LEAST(
    v_raw_delta,
    GREATEST(0, 20 - COALESCE(v_progress.points_awarded, 0)),
    GREATEST(0, 160 - COALESCE(v_user.total_points, 0))
  );

  v_new_answered := COALESCE(v_session.answered_questions, '[]'::jsonb) || jsonb_build_array(p_question_index);
  v_new_session_points := COALESCE(v_session.points_awarded, 0) + v_points_delta;
  v_new_animal_points := COALESCE(v_progress.points_awarded, 0) + v_points_delta;
  v_new_questions_answered := COALESCE(v_progress.questions_answered, 0) + 1;
  v_new_total_points := COALESCE(v_user.total_points, 0) + v_points_delta;
  v_animal_completed := (v_new_questions_answered >= 2) OR (jsonb_array_length(v_new_answered) >= 2);

  UPDATE public.quiz_sessions
  SET
    answered_questions = v_new_answered,
    points_awarded = v_new_session_points,
    completed_at = CASE WHEN v_animal_completed THEN v_now ELSE NULL END
  WHERE id = p_session_id;

  UPDATE public.user_animal_progress
  SET
    points_awarded = v_new_animal_points,
    questions_answered = v_new_questions_answered,
    status = CASE WHEN v_animal_completed THEN 'completed' ELSE 'in_progress' END,
    completed_at = CASE WHEN v_animal_completed THEN v_now ELSE NULL END
  WHERE id = v_progress.id;

  UPDATE public.users
  SET
    total_points = v_new_total_points,
    last_active = v_now,
    sessions_count = COALESCE(sessions_count, 0) + CASE WHEN v_animal_completed THEN 1 ELSE 0 END
  WHERE id = p_user_id;

  IF v_animal_completed THEN
    PERFORM public._sync_user_animal_arrays(p_user_id);

    v_animal_label := CASE v_session.animal_key
      WHEN 'rusa_tutul' THEN 'Rusa Tutul'
      WHEN 'rusa_biasa' THEN 'Rusa Biasa / Rusa Jawa'
      WHEN 'iguana' THEN 'Iguana Hijau'
      WHEN 'merak' THEN 'Burung Merak'
      WHEN 'burung_dara' THEN 'Burung Dara / Merpati'
      WHEN 'angsa' THEN 'Angsa Putih'
      WHEN 'ayam' THEN 'Ayam'
      WHEN 'bebek' THEN 'Bebek'
      ELSE v_session.animal_key
    END;

    INSERT INTO public.game_sessions (
      timestamp, user_id, user_name, user_email, user_age,
      animal_key, animal_name, points_earned, new_total_score
    )
    VALUES (
      v_now, v_user.id, v_user.name, v_user.email, v_user.age,
      v_session.animal_key, v_animal_label, v_new_animal_points, v_new_total_points
    );

    SELECT COUNT(*) INTO v_completed_count
    FROM public.user_animal_progress
    WHERE user_id = p_user_id AND status = 'completed';

    IF v_completed_count >= 8 THEN
      v_mission_completed := true;
      UPDATE public.users
      SET
        exploration_status = 'completed',
        exploration_ended_at = v_now
      WHERE id = p_user_id;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'rejected', false,
    'correct', v_is_correct,
    'correctIndex', v_correct_index,
    'explanation', v_explanation,
    'pointsAwarded', v_points_delta,
    'sessionPoints', v_new_session_points,
    'totalPoints', v_new_total_points,
    'animalCompleted', v_animal_completed,
    'missionCompleted', v_mission_completed,
    'exploration', public._build_exploration_state(p_user_id)
  );
END;
$$;

-- Restrict RPC execution to backend service_role (never public/anon)
REVOKE ALL ON FUNCTION public._sync_user_animal_arrays(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public._build_exploration_state(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_exploration_state(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_exploration_scan(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.prepare_quiz_session(text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.submit_quiz_answer(text, uuid, integer, integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_exploration_state(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_exploration_scan(text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.prepare_quiz_session(text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.submit_quiz_answer(text, uuid, integer, integer) TO service_role;
