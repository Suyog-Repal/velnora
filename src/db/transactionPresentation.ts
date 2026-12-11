// Old manual rows often have only a category label. Resolve its original id while that category still exists.
const previousCategoryId = `COALESCE(t.category_id, (
  SELECT c.id FROM categories c
  WHERE c.name = t.category COLLATE NOCASE AND c.transaction_type = t.direction
    AND (c.user_id IS t.user_id OR c.user_id IS NULL)
  ORDER BY c.user_id IS NULL, c.id LIMIT 1
))`;

/** Local classification derived from the same link and transfer mark that the ledger already uses. */
export const TRANSACTION_PRESENTATION_SQL = `
  CREATE TABLE IF NOT EXISTS transaction_category_history (
    transaction_id TEXT PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
    previous_category_id TEXT,
    previous_category TEXT NOT NULL
  );
  INSERT OR IGNORE INTO transaction_category_history
  SELECT t.id, ${previousCategoryId}, t.category FROM transactions t
  WHERE t.deleted_at IS NULL AND (
    EXISTS (SELECT 1 FROM investment_txn_links i WHERE i.transaction_id = t.id)
    OR (t.txn_kind = 'transfer' AND EXISTS (SELECT 1 FROM transaction_marks m WHERE m.transaction_id = t.id AND m.mark = 'card_bill_payment'))
  );
  CREATE TRIGGER IF NOT EXISTS remember_investment_category AFTER INSERT ON investment_txn_links BEGIN
    INSERT OR IGNORE INTO transaction_category_history
      SELECT t.id, ${previousCategoryId}, t.category FROM transactions t WHERE t.id = NEW.transaction_id;
  END;
  CREATE TRIGGER IF NOT EXISTS remember_card_bill_category AFTER INSERT ON transaction_marks WHEN NEW.mark = 'card_bill_payment' BEGIN
    INSERT OR IGNORE INTO transaction_category_history
      SELECT t.id, ${previousCategoryId}, t.category FROM transactions t WHERE t.id = NEW.transaction_id;
  END;
  CREATE TRIGGER IF NOT EXISTS move_investment_category AFTER UPDATE OF transaction_id ON investment_txn_links
  WHEN NEW.transaction_id <> OLD.transaction_id BEGIN
    INSERT OR IGNORE INTO transaction_category_history
      SELECT NEW.transaction_id, previous_category_id, previous_category FROM transaction_category_history WHERE transaction_id = OLD.transaction_id;
  END;
  CREATE TRIGGER IF NOT EXISTS move_card_bill_category AFTER UPDATE OF transaction_id ON transaction_marks
  WHEN NEW.transaction_id <> OLD.transaction_id BEGIN
    INSERT OR IGNORE INTO transaction_category_history
      SELECT NEW.transaction_id, previous_category_id, previous_category FROM transaction_category_history WHERE transaction_id = OLD.transaction_id;
  END;
  CREATE TRIGGER IF NOT EXISTS forget_investment_category AFTER DELETE ON investment_txn_links BEGIN
    DELETE FROM transaction_category_history WHERE transaction_id = OLD.transaction_id;
  END;
  CREATE TRIGGER IF NOT EXISTS forget_card_bill_category AFTER DELETE ON transaction_marks BEGIN
    DELETE FROM transaction_category_history WHERE transaction_id = OLD.transaction_id;
  END;
  CREATE VIEW IF NOT EXISTS v_transaction_presentation AS
  SELECT t.id, t.user_id, t.amount_paise, t.transaction_date, t.direction, t.possible_duplicate_of,
         h.previous_category_id, COALESCE(h.previous_category, t.category) AS previous_category,
         CASE WHEN i.transaction_id IS NOT NULL THEN 'reserved-investment' ELSE 'reserved-card-bill' END AS category_id,
         CASE WHEN i.transaction_id IS NOT NULL THEN 'Investment' ELSE 'Credit card payment' END AS category,
         CASE WHEN i.transaction_id IS NOT NULL THEN 'investment' ELSE 'card_bill' END AS classification
    FROM transactions t
    LEFT JOIN investment_txn_links i ON i.transaction_id = t.id
    LEFT JOIN transaction_category_history h ON h.transaction_id = t.id
    LEFT JOIN transaction_marks m ON m.transaction_id = t.id AND m.mark = 'card_bill_payment'
   WHERE t.deleted_at IS NULL AND (i.transaction_id IS NOT NULL OR (m.transaction_id IS NOT NULL AND t.txn_kind = 'transfer'));
`;
