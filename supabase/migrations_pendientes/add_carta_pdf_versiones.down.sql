-- ─────────────────────────────────────────────────────────────────────────
-- F4 — Rollback de add_carta_pdf_versiones.up.sql
-- ─────────────────────────────────────────────────────────────────────────
--
-- MOTIVO
--   Revertir la migración F4. No borra los PDFs ya subidos al bucket (eso
--   requiere una llamada aparte al Storage); solo elimina la tabla y el
--   bucket vacío. Si el bucket contiene objetos, DELETE FROM storage.buckets
--   fallará por restricción, y hay que vaciarlo primero manualmente
--   (confirmando que no se quiere conservar nada).
--
-- ORDEN DE OPERACIONES:
--   1. DROP policy, luego DROP table.
--   2. Vaciar bucket si procede (comentado para evitar borrado accidental).
--   3. DELETE del bucket.
--
-- AVISO: Borrar el bucket borra todos los PDFs guardados. SOLO ejecutar
-- si se está seguro de que no se quieren recuperar.
-- ─────────────────────────────────────────────────────────────────────────

-- 1) Policies y tabla ----------------------------------------------------
DROP POLICY IF EXISTS carta_pdf_versiones_select ON public.carta_pdf_versiones;
DROP INDEX IF EXISTS public.carta_pdf_versiones_rest_fecha_idx;
DROP INDEX IF EXISTS public.carta_pdf_versiones_rest_ratelimit_idx;
DROP TABLE IF EXISTS public.carta_pdf_versiones;

-- 2) (Opcional, destructivo) Vaciar el bucket ---------------------------
-- DELETE FROM storage.objects WHERE bucket_id = 'cartas-pdf';

-- 3) Bucket --------------------------------------------------------------
-- Si el bucket tiene objetos, este DELETE fallará por FK. Es intencional:
-- obliga a confirmar el borrado.
DELETE FROM storage.buckets WHERE id = 'cartas-pdf';
