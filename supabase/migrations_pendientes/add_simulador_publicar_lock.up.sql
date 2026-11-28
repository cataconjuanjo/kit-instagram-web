-- ─────────────────────────────────────────────────────────────────────────
-- Simulador: bloqueo real de publicación por restaurante_id
-- ─────────────────────────────────────────────────────────────────────────
--
-- MOTIVO
--   /api/simulador/publicar usaba un Set en memoria para evitar dobles
--   clics que duplicaran inserts en `vinos`. No sobrevive a múltiples
--   instancias serverless: si dos lambdas reciben POST simultáneos, el
--   bloqueo falla. Movemos el lock a Postgres: tabla con PRIMARY KEY
--   restaurante_id + RPC atómica que reclama el lock o devuelve false.
--
-- CARACTERÍSTICAS
--   - Aditiva: CREATE TABLE IF NOT EXISTS + CREATE OR REPLACE FUNCTION.
--     Si la migración NO está aplicada, /api/simulador/publicar degrada
--     al Set en memoria (compatibilidad con producción actual).
--   - Lock auto-expira a los 2 minutos (constante configurable en la
--     llamada). Evita bloqueos permanentes si el proceso cae antes de
--     liberar.
--   - RLS activo sin políticas públicas: el acceso es solo vía RPC
--     SECURITY DEFINER (la llamada procede del backend con service_role).
--
-- BACKUP ANTES DE APLICAR
--   La tabla no existe todavía, así que no hay datos que respaldar. Para
--   mantener la convención del proyecto, dejar constancia en
--   backup_privado/ con una copia de este fichero antes de ejecutar.
--
-- COMANDO (SQL Editor de Supabase, una sola vez):
--   -- Opción A: copiar/pegar este fichero completo.
--   -- Opción B: psql -h <host> -U postgres -d postgres -f
--   --          supabase/migrations_pendientes/add_simulador_publicar_lock.up.sql
--
-- VERIFICACIÓN POSTERIOR:
--   SELECT * FROM public.simulador_publicar_locks LIMIT 1;    -- debe existir
--   SELECT public.claim_publicar_lock(                        -- debe devolver true la 1ª vez
--     '<uuid-restaurante>'::uuid, 120, 'demo@demo.com');
--   SELECT public.claim_publicar_lock(                        -- debe devolver false la 2ª vez
--     '<uuid-restaurante>'::uuid, 120, 'demo@demo.com');
--   SELECT public.release_publicar_lock('<uuid-restaurante>'::uuid);  -- libera
-- ─────────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.simulador_publicar_locks (
  restaurante_id uuid PRIMARY KEY REFERENCES public.restaurantes(id) ON DELETE CASCADE,
  claimed_at     timestamptz NOT NULL DEFAULT now(),
  claimed_by     text
);

ALTER TABLE public.simulador_publicar_locks ENABLE ROW LEVEL SECURITY;
-- Sin políticas: solo service_role (vía RPC SECURITY DEFINER) toca la tabla.

COMMENT ON TABLE public.simulador_publicar_locks IS
  'Bloqueo distribuido para /api/simulador/publicar. Un registro por restaurante en publicación. Auto-expira por antigüedad.';

-- Reclama el lock si está libre o si está viejo (más antiguo que
-- stale_seconds). Devuelve true si se obtuvo; false si ya lo tiene otro.
CREATE OR REPLACE FUNCTION public.claim_publicar_lock(
  p_restaurante_id uuid,
  p_stale_seconds  int DEFAULT 120,
  p_claimed_by     text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_rows int;
BEGIN
  -- Limpia locks obsoletos (el dueño nunca liberó: crash o timeout).
  DELETE FROM public.simulador_publicar_locks
   WHERE restaurante_id = p_restaurante_id
     AND claimed_at < now() - make_interval(secs => p_stale_seconds);

  -- Intenta reclamar. Si ya existe, ON CONFLICT DO NOTHING ⇒ 0 filas.
  INSERT INTO public.simulador_publicar_locks(restaurante_id, claimed_by)
       VALUES (p_restaurante_id, p_claimed_by)
       ON CONFLICT (restaurante_id) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;

  RETURN v_rows > 0;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.claim_publicar_lock(uuid, int, text) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.claim_publicar_lock(uuid, int, text) TO service_role;

-- Libera el lock. Idempotente: si ya no existe, no hace nada.
CREATE OR REPLACE FUNCTION public.release_publicar_lock(
  p_restaurante_id uuid
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.simulador_publicar_locks
   WHERE restaurante_id = p_restaurante_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.release_publicar_lock(uuid) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION public.release_publicar_lock(uuid) TO service_role;
