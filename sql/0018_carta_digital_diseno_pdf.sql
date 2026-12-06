-- 0018_carta_digital_diseno_pdf.sql
--
-- Casilla por restaurante "Aplicar este diseño también a la carta digital"
-- (editor de carta PDF → sección "Carta digital").
--
-- SOLO ADITIVA:
--   - una columna nueva boolean NOT NULL DEFAULT false;
--   - sin backfill (todas las filas existentes quedan en false = carta de hoy);
--   - sin RLS, sin índices, sin vistas, sin tocar filas existentes.
-- En PG 11+ ADD COLUMN con DEFAULT constante es solo metadato (sin rewrite
-- de la tabla ni bloqueo largo).
--
-- La columna solo se lee desde el servidor (service role) cuando el flag
-- de entorno CARTA_DIGITAL_DISENO_PDF está en ON para ese slug, con una
-- consulta aparte: la SELECT pública de la carta NO cambia.
--
-- IDEMPOTENTE (IF NOT EXISTS).
--
-- Aplicar:  psql "$DATABASE_URL" -f sql/0018_carta_digital_diseno_pdf.sql
--   (o pegar en Supabase → SQL Editor)
-- Rollback: psql "$DATABASE_URL" -f sql/0018_carta_digital_diseno_pdf_rollback.sql

ALTER TABLE public.restaurantes
  ADD COLUMN IF NOT EXISTS carta_digital_diseno_pdf boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.restaurantes.carta_digital_diseno_pdf IS
  'Si true (y flag CARTA_DIGITAL_DISENO_PDF ON), la carta digital pública usa el diseño guardado de la carta PDF.';

-- Verificación opcional tras aplicar:
--   SELECT column_name, data_type, column_default, is_nullable
--     FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'restaurantes'
--      AND column_name = 'carta_digital_diseno_pdf';
--   SELECT count(*) FILTER (WHERE carta_digital_diseno_pdf) AS activos FROM public.restaurantes;  -- debe ser 0
