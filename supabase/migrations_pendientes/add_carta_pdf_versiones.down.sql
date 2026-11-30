-- ─────────────────────────────────────────────────────────────────────────
-- F4 — Rollback de add_carta_pdf_versiones.up.sql
-- ─────────────────────────────────────────────────────────────────────────
--
-- MOTIVO
--   Revertir la migración F4. Idempotente (IF EXISTS) y conservador con
--   el bucket: SOLO se borra si está vacío. Si contiene objetos, el
--   DELETE no corre (hay que vaciarlo a mano confirmando que no se
--   quiere conservar nada).
--
-- ORDEN DE OPERACIONES:
--   1. DROP POLICY IF EXISTS, DROP INDEX IF EXISTS, DROP TABLE IF EXISTS
--      (en ese orden para que las FK/índices no bloqueen).
--   2. DELETE del bucket solo si NO quedan objetos dentro.
--
-- AVISO: Borrar el bucket borra todos los PDFs guardados. SOLO ejecutar
-- si se está seguro de que no se quieren recuperar.
-- ─────────────────────────────────────────────────────────────────────────

-- 1) Policies, índices y tabla ------------------------------------------
DROP POLICY IF EXISTS carta_pdf_versiones_select ON public.carta_pdf_versiones;
DROP INDEX IF EXISTS public.carta_pdf_versiones_rest_fecha_idx;
DROP INDEX IF EXISTS public.carta_pdf_versiones_rest_ratelimit_idx;
DROP TABLE IF EXISTS public.carta_pdf_versiones;

-- 2) Bucket (solo si está vacío) ----------------------------------------
-- Si el bucket tiene objetos, este DELETE se salta: hay que vaciarlo
-- manualmente antes (DELETE FROM storage.objects WHERE bucket_id='cartas-pdf')
-- confirmando que no se quiere conservar nada.
DELETE FROM storage.buckets
 WHERE id = 'cartas-pdf'
   AND NOT EXISTS (
     SELECT 1 FROM storage.objects WHERE bucket_id = 'cartas-pdf'
   );
