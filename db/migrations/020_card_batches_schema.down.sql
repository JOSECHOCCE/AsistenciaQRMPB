-- Rollback migración 020: Lotes de Carnets Escolares
DROP TABLE IF EXISTS app.card_batch_items CASCADE;
DROP TABLE IF EXISTS app.card_batches CASCADE;
