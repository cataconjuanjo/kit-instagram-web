-- Rollback de 0018_carta_digital_diseno_pdf.sql
--
-- Antes de ejecutarlo: el código tolera que la columna no exista (la
-- lectura va en consulta aparte con try/catch y el guardado degrada con
-- 42703), así que el rollback no rompe la carta digital ni el editor.
-- Se pierden las casillas marcadas (vuelven a "OFF" de facto).

ALTER TABLE public.restaurantes
  DROP COLUMN IF EXISTS carta_digital_diseno_pdf;
