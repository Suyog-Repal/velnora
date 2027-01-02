import { TRANSACTION_PRESENTATION_SQL } from './transactionPresentation.ts';
export const MIGRATIONS = [
  {
    version: 1,
    description: 'Initial normalized offline-first schema',
    up: `
      -- 1. Schema Migrations Table
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      );

      -- 2. Metadata Key-Value Table
      CREATE TABLE IF NOT EXISTS app_metadata (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 3. Categories Table
      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        name TEXT NOT NULL,
        transaction_type TEXT NOT NULL CHECK(transaction_type IN ('income', 'expense', 'both')),
        icon TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      -- 4. Transactions Table
      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        amount REAL NOT NULL CHECK(amount > 0),
        direction TEXT NOT NULL CHECK(direction IN ('income', 'expense')),
        counterparty TEXT NOT NULL,
        category_id TEXT,
        category TEXT NOT NULL,
        description TEXT DEFAULT '',
        transaction_date TEXT NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('manual', 'sms')),
        reference_id TEXT,
        fingerprint TEXT,
        sync_status TEXT NOT NULL CHECK(sync_status IN ('synced', 'pending_create', 'pending_update', 'pending_delete', 'failed')),
        server_version INTEGER DEFAULT 1,
        deleted_at TEXT DEFAULT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
      CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(transaction_date DESC);
      CREATE INDEX IF NOT EXISTS idx_transactions_sync ON transactions(sync_status);
      CREATE INDEX IF NOT EXISTS idx_transactions_reference ON transactions(reference_id);
      CREATE INDEX IF NOT EXISTS idx_transactions_fingerprint ON transactions(fingerprint);

      -- 5. Devices Table
      CREATE TABLE IF NOT EXISTS devices (
        device_id TEXT PRIMARY KEY,
        user_id TEXT,
        device_name TEXT NOT NULL,
        last_sync_at TEXT,
        created_at TEXT NOT NULL
      );

      -- 6. Sync Queue Table
      CREATE TABLE IF NOT EXISTS sync_queue (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL CHECK(entity_type IN ('transaction', 'category', 'device')),
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL CHECK(operation IN ('create', 'update', 'delete')),
        payload TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_attempt_at TEXT,
        next_retry_at TEXT,
        error_code TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_sync_queue_retry ON sync_queue(next_retry_at, retry_count);
    `,
  },
  {
    version: 2,
    description: 'Monetary precision (integer paise) and sync queue uniqueness',
    up: `
      -- 1. Add amount_paise column to transactions table for exact integer precision
      ALTER TABLE transactions ADD COLUMN amount_paise INTEGER;

      -- 2. Backfill existing amounts as integer paise (1 INR = 100 paise)
      UPDATE transactions
      SET amount_paise = CAST(ROUND(amount * 100) AS INTEGER)
      WHERE amount_paise IS NULL;

      -- 3. Enforce strict uniqueness on sync_queue so each entity has at most one pending operation
      CREATE UNIQUE INDEX IF NOT EXISTS uq_sync_queue_entity ON sync_queue(entity_type, entity_id);
    `,
  },
  {
    version: 3,
    description: 'Transaction details (merchant phone, receipt, location), category colors/archive, merchant aliases, budgets',
    up: `
      ALTER TABLE transactions ADD COLUMN merchant_phone TEXT;
      ALTER TABLE transactions ADD COLUMN payment_method TEXT;
      ALTER TABLE transactions ADD COLUMN receipt_local_path TEXT;
      ALTER TABLE transactions ADD COLUMN receipt_remote_id TEXT;
      ALTER TABLE transactions ADD COLUMN receipt_upload_pending INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE transactions ADD COLUMN location_lat REAL;
      ALTER TABLE transactions ADD COLUMN location_lng REAL;
      ALTER TABLE transactions ADD COLUMN location_name TEXT;
      ALTER TABLE transactions ADD COLUMN location_address TEXT;
      ALTER TABLE transactions ADD COLUMN location_confirmed INTEGER NOT NULL DEFAULT 0;

      ALTER TABLE categories ADD COLUMN color TEXT;
      ALTER TABLE categories ADD COLUMN archived_at TEXT;

      CREATE TABLE IF NOT EXISTS merchant_aliases (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        match_key TEXT NOT NULL,
        original_text TEXT NOT NULL,
        display_name TEXT NOT NULL,
        category TEXT,
        sync_status TEXT NOT NULL DEFAULT 'pending_create',
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_merchant_alias_user_key ON merchant_aliases(user_id, match_key) WHERE deleted_at IS NULL;

      CREATE TABLE IF NOT EXISTS budgets (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        category TEXT,
        amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
        sync_status TEXT NOT NULL DEFAULT 'pending_create',
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_budgets_user ON budgets(user_id);

      -- sync_queue CHECK constraint cannot be altered in place: copy -> drop -> rename (data preserved)
      CREATE TABLE sync_queue_v3 (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL CHECK(entity_type IN ('transaction', 'category', 'device', 'budget', 'merchant_alias')),
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL CHECK(operation IN ('create', 'update', 'delete')),
        payload TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_attempt_at TEXT,
        next_retry_at TEXT,
        error_code TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO sync_queue_v3 (id, entity_type, entity_id, operation, payload, retry_count, last_attempt_at, next_retry_at, error_code, created_at)
        SELECT id, entity_type, entity_id, operation, payload, retry_count, last_attempt_at, next_retry_at, error_code, created_at FROM sync_queue;
      DROP TABLE sync_queue;
      ALTER TABLE sync_queue_v3 RENAME TO sync_queue;
      CREATE INDEX IF NOT EXISTS idx_sync_queue_retry ON sync_queue(next_retry_at, retry_count);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_sync_queue_entity ON sync_queue(entity_type, entity_id);
    `,
  },
  {
    version: 4,
    description: 'Custom-category ownership flag, more default categories with colors',
    up: `
      ALTER TABLE categories ADD COLUMN is_custom INTEGER NOT NULL DEFAULT 0;
      INSERT INTO categories (id, user_id, name, transaction_type, icon, color, created_at, updated_at) SELECT 'cat-shopping', NULL, 'Shopping', 'expense', 'ShoppingCart', '#8B5CF6', datetime('now'), datetime('now') WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id IS NULL AND lower(name) = lower('Shopping'));
      INSERT INTO categories (id, user_id, name, transaction_type, icon, color, created_at, updated_at) SELECT 'cat-health', NULL, 'Health', 'expense', 'HeartPulse', '#EF4444', datetime('now'), datetime('now') WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id IS NULL AND lower(name) = lower('Health'));
      INSERT INTO categories (id, user_id, name, transaction_type, icon, color, created_at, updated_at) SELECT 'cat-education', NULL, 'Education', 'expense', 'GraduationCap', '#3B82F6', datetime('now'), datetime('now') WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id IS NULL AND lower(name) = lower('Education'));
      INSERT INTO categories (id, user_id, name, transaction_type, icon, color, created_at, updated_at) SELECT 'cat-entertainment', NULL, 'Entertainment', 'expense', 'Film', '#EC4899', datetime('now'), datetime('now') WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id IS NULL AND lower(name) = lower('Entertainment'));
      INSERT INTO categories (id, user_id, name, transaction_type, icon, color, created_at, updated_at) SELECT 'cat-travel', NULL, 'Travel', 'expense', 'Plane', '#14B8A6', datetime('now'), datetime('now') WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id IS NULL AND lower(name) = lower('Travel'));
      INSERT INTO categories (id, user_id, name, transaction_type, icon, color, created_at, updated_at) SELECT 'cat-personal-care', NULL, 'Personal Care', 'expense', 'Sparkles', '#F59E0B', datetime('now'), datetime('now') WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id IS NULL AND lower(name) = lower('Personal Care'));
      INSERT INTO categories (id, user_id, name, transaction_type, icon, color, created_at, updated_at) SELECT 'cat-rent', NULL, 'Rent', 'expense', 'Home', '#6366F1', datetime('now'), datetime('now') WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id IS NULL AND lower(name) = lower('Rent'));
      INSERT INTO categories (id, user_id, name, transaction_type, icon, color, created_at, updated_at) SELECT 'cat-freelance', NULL, 'Freelance', 'income', 'Laptop', '#10B981', datetime('now'), datetime('now') WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id IS NULL AND lower(name) = lower('Freelance'));
      INSERT INTO categories (id, user_id, name, transaction_type, icon, color, created_at, updated_at) SELECT 'cat-business', NULL, 'Business', 'income', 'Store', '#059669', datetime('now'), datetime('now') WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id IS NULL AND lower(name) = lower('Business'));
      INSERT INTO categories (id, user_id, name, transaction_type, icon, color, created_at, updated_at) SELECT 'cat-investment', NULL, 'Investment', 'income', 'TrendingUp', '#0EA5E9', datetime('now'), datetime('now') WHERE NOT EXISTS (SELECT 1 FROM categories WHERE user_id IS NULL AND lower(name) = lower('Investment'));
      UPDATE categories SET color = '#F97316' WHERE id = 'cat-food' AND color IS NULL;
      UPDATE categories SET color = '#84CC16' WHERE id = 'cat-groceries' AND color IS NULL;
      UPDATE categories SET color = '#0EA5E9' WHERE id = 'cat-transport' AND color IS NULL;
      UPDATE categories SET color = '#64748B' WHERE id = 'cat-utilities' AND color IS NULL;
      UPDATE categories SET color = '#94A3B8' WHERE id = 'cat-other-exp' AND color IS NULL;
      UPDATE categories SET color = '#10B981' WHERE id = 'cat-salary' AND color IS NULL;
      UPDATE categories SET color = '#22C55E' WHERE id = 'cat-other-inc' AND color IS NULL;
    `,
  },
  {
    version: 5,
    description: 'Expected payments (money owed to / by the user), sync queue accepts expected_payment',
    up: `
      CREATE TABLE IF NOT EXISTS expected_payments (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        person TEXT NOT NULL,
        person_key TEXT NOT NULL,
        direction TEXT NOT NULL DEFAULT 'receive' CHECK(direction IN ('receive', 'pay')),
        amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
        paid_paise INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        due_date TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'settled')),
        settled_at TEXT,
        payments_json TEXT NOT NULL DEFAULT '[]',
        sync_status TEXT NOT NULL DEFAULT 'pending_create',
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_expected_user ON expected_payments(user_id, status);

      CREATE TABLE sync_queue_v5 (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL CHECK(entity_type IN ('transaction', 'category', 'device', 'budget', 'merchant_alias', 'expected_payment')),
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL CHECK(operation IN ('create', 'update', 'delete')),
        payload TEXT NOT NULL,
        retry_count INTEGER NOT NULL DEFAULT 0,
        last_attempt_at TEXT,
        next_retry_at TEXT,
        error_code TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO sync_queue_v5 (id, entity_type, entity_id, operation, payload, retry_count, last_attempt_at, next_retry_at, error_code, created_at)
        SELECT id, entity_type, entity_id, operation, payload, retry_count, last_attempt_at, next_retry_at, error_code, created_at FROM sync_queue;
      DROP TABLE sync_queue;
      ALTER TABLE sync_queue_v5 RENAME TO sync_queue;
      CREATE INDEX IF NOT EXISTS idx_sync_queue_retry ON sync_queue(next_retry_at, retry_count);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_sync_queue_entity ON sync_queue(entity_type, entity_id);
    `,
  },
  {
    version: 6,
    description: 'Cross-source (SMS + Truecaller) detection: unique identity keys and per-source detection metadata',
    up: `
      -- One row per identity key of a detected transaction. UNIQUE(scope, key) is the database-level arbiter: the
      -- same bank event can never be attached to two transactions, even under concurrent or retried processing.
      -- Keys: 'ref:<bank reference>' (authoritative), 'fp:<legacy fingerprint>', 'ev:<cross-source event key>'.
      CREATE TABLE IF NOT EXISTS transaction_keys (
        scope TEXT NOT NULL,
        key TEXT NOT NULL,
        transaction_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (scope, key),
        FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_transaction_keys_txn ON transaction_keys(transaction_id);

      -- Which detection sources saw a transaction. Local-only debug metadata; never holds a raw message body.
      CREATE TABLE IF NOT EXISTS transaction_sources (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_id TEXT NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('sms', 'truecaller_notification')),
        detected_at TEXT NOT NULL,
        processed_at TEXT NOT NULL,
        seen_count INTEGER NOT NULL DEFAULT 1,
        metadata TEXT NOT NULL DEFAULT '{}',
        UNIQUE (transaction_id, source),
        FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
      );

      -- Existing auto-detected transactions keep working: register their identity keys.
      -- OR IGNORE: legacy data containing duplicates must never fail the migration.
      INSERT OR IGNORE INTO transaction_keys (scope, key, transaction_id, created_at)
        SELECT COALESCE(user_id, ''), 'ref:' || reference_id, id, created_at FROM transactions
        WHERE deleted_at IS NULL AND reference_id IS NOT NULL AND reference_id != '';
      INSERT OR IGNORE INTO transaction_keys (scope, key, transaction_id, created_at)
        SELECT COALESCE(user_id, ''), 'fp:' || fingerprint, id, created_at FROM transactions
        WHERE deleted_at IS NULL AND source = 'sms' AND fingerprint IS NOT NULL AND fingerprint != ''
          AND (reference_id IS NULL OR reference_id = '');
      INSERT OR IGNORE INTO transaction_sources (transaction_id, source, detected_at, processed_at, metadata)
        SELECT id, 'sms', created_at, created_at, '{"backfilled":true}' FROM transactions
        WHERE source = 'sms' AND deleted_at IS NULL;
    `,
  },
  {
    version: 7,
    description: 'Unified ledger: transaction kind, verification, capture source, account evidence, possible duplicates, account profiles',
    up: `
      -- Additive only. Existing rows keep every value; defaults describe what they already were.
      ALTER TABLE transactions ADD COLUMN txn_kind TEXT NOT NULL DEFAULT 'payment';
      ALTER TABLE transactions ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'verified';
      ALTER TABLE transactions ADD COLUMN capture_source TEXT;
      ALTER TABLE transactions ADD COLUMN account_last4 TEXT;
      ALTER TABLE transactions ADD COLUMN bank_name TEXT;
      ALTER TABLE transactions ADD COLUMN payment_app TEXT;
      ALTER TABLE transactions ADD COLUMN possible_duplicate_of TEXT;
      ALTER TABLE transactions ADD COLUMN confidence REAL;

      UPDATE transactions SET capture_source = 'manual' WHERE source = 'manual';
      UPDATE transactions SET capture_source = 'sms', verification_status = 'detected' WHERE source = 'sms';
      UPDATE transactions SET capture_source = 'notification'
        WHERE source = 'sms' AND NOT EXISTS (SELECT 1 FROM transaction_sources s WHERE s.transaction_id = transactions.id AND s.source = 'sms')
          AND EXISTS (SELECT 1 FROM transaction_sources s WHERE s.transaction_id = transactions.id);
      CREATE INDEX IF NOT EXISTS idx_transactions_review ON transactions(user_id, verification_status);

      -- transaction_sources CHECK cannot be altered in place: copy -> drop -> rename (data preserved).
      CREATE TABLE transaction_sources_v7 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        transaction_id TEXT NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('sms', 'truecaller_notification', 'payment_notification', 'csv_import')),
        detected_at TEXT NOT NULL,
        processed_at TEXT NOT NULL,
        seen_count INTEGER NOT NULL DEFAULT 1,
        metadata TEXT NOT NULL DEFAULT '{}',
        UNIQUE (transaction_id, source),
        FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
      );
      INSERT INTO transaction_sources_v7 (id, transaction_id, source, detected_at, processed_at, seen_count, metadata)
        SELECT id, transaction_id, source, detected_at, processed_at, seen_count, metadata FROM transaction_sources;
      DROP TABLE transaction_sources;
      ALTER TABLE transaction_sources_v7 RENAME TO transaction_sources;

      -- Bank accounts discovered from evidence (never connected). Only a suffix is stored, never a full number.
      CREATE TABLE IF NOT EXISTS account_profiles (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        bank_name TEXT,
        last4 TEXT,
        label TEXT,
        status TEXT NOT NULL DEFAULT 'suggested' CHECK(status IN ('suggested', 'confirmed')),
        merged_into TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_account_profile
        ON account_profiles(COALESCE(user_id, ''), COALESCE(bank_name, ''), COALESCE(last4, '')) WHERE merged_into IS NULL;
    `,
  },
  {
    version: 8,
    description: 'Review notification state: which transactions have been announced on this device',
    up: `
      -- Device-local and never synced. Deliberately no foreign key: a row must outlive its transaction just long enough
      -- for the notification of a deleted transaction to be cancelled.
      CREATE TABLE IF NOT EXISTS review_notifications (
        transaction_id TEXT PRIMARY KEY,
        state TEXT NOT NULL CHECK(state IN ('posted', 'summarized')),
        reason TEXT NOT NULL DEFAULT '',
        notified_at TEXT NOT NULL
      );
    `,
  },
  {
    version: 9,
    description: 'Multi-attachment support: transaction_attachments table',
    up: `
      -- transaction_attachments: one row per attachment, many per transaction
      CREATE TABLE IF NOT EXISTS transaction_attachments (
        id TEXT PRIMARY KEY,                       -- UUID v4, stable across devices
        transaction_id TEXT NOT NULL,
        user_id TEXT,
        local_path TEXT,                           -- app-private file path; NULL if only remote
        remote_id TEXT,                            -- server-assigned receipt id after upload
        upload_status TEXT NOT NULL DEFAULT 'local'
          CHECK(upload_status IN ('local','pending','uploading','synced','failed')),
        attachment_type TEXT NOT NULL DEFAULT 'photo'
          CHECK(attachment_type IN ('photo','scan')),
        page_index INTEGER NOT NULL DEFAULT 0,     -- for multi-page scans
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_attachments_tx ON transaction_attachments(transaction_id);
      CREATE INDEX IF NOT EXISTS idx_attachments_pending ON transaction_attachments(upload_status) WHERE upload_status IN ('pending','failed');
    `,
  },
  {
    version: 10,
    description: 'Attachment metadata (file name, MIME type, size, dimensions) and upload retry bookkeeping',
    up: `
      ALTER TABLE transaction_attachments ADD COLUMN file_name TEXT;
      ALTER TABLE transaction_attachments ADD COLUMN mime_type TEXT;
      ALTER TABLE transaction_attachments ADD COLUMN size_bytes INTEGER;
      ALTER TABLE transaction_attachments ADD COLUMN width INTEGER;
      ALTER TABLE transaction_attachments ADD COLUMN height INTEGER;
      ALTER TABLE transaction_attachments ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE transaction_attachments ADD COLUMN next_retry_at TEXT;
      ALTER TABLE transaction_attachments ADD COLUMN last_error TEXT;
    `,
  },
  {
    version: 11,
    description: 'Split payments (local only): contacts, groups, split expenses, shares, settlements, and the v_spend view',
    up: `
      -- Local-only by design (v1): no sync_status column and nothing is ever queued. Phone numbers and UPI ids stay on the device.
      -- Money is integer paise. 'me' is the reserved party id of the device owner; every other party id is a contacts.id.
      CREATE TABLE IF NOT EXISTS contacts (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        name TEXT NOT NULL,
        name_key TEXT NOT NULL,
        phone TEXT,
        upi_id TEXT,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_contacts_user ON contacts(user_id, name_key);

      CREATE TABLE IF NOT EXISTS split_groups (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        name TEXT NOT NULL,
        archived_at TEXT,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_split_groups_user ON split_groups(user_id);

      -- The device owner is always a member and is not stored here.
      CREATE TABLE IF NOT EXISTS group_members (
        group_id TEXT NOT NULL,
        contact_id TEXT NOT NULL,
        added_at TEXT NOT NULL,
        PRIMARY KEY (group_id, contact_id),
        FOREIGN KEY (group_id) REFERENCES split_groups(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_group_members_contact ON group_members(contact_id);

      CREATE TABLE IF NOT EXISTS split_expenses (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        group_id TEXT,
        transaction_id TEXT,
        title TEXT NOT NULL,
        category TEXT NOT NULL,
        total_paise INTEGER NOT NULL CHECK(total_paise > 0),
        expense_date TEXT NOT NULL,
        mode TEXT NOT NULL CHECK(mode IN ('equal', 'exact', 'percent', 'shares')),
        note TEXT,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_split_expenses_user_date ON split_expenses(user_id, expense_date);
      CREATE INDEX IF NOT EXISTS idx_split_expenses_group ON split_expenses(group_id);
      -- One split per transaction: also guarantees the v_spend join can never duplicate a transaction row.
      CREATE UNIQUE INDEX IF NOT EXISTS uq_split_expenses_tx ON split_expenses(transaction_id) WHERE transaction_id IS NOT NULL AND deleted_at IS NULL;

      -- One row per party of an expense. net = paid_paise - share_paise. Both columns sum to total_paise across the expense.
      CREATE TABLE IF NOT EXISTS split_shares (
        expense_id TEXT NOT NULL,
        party_id TEXT NOT NULL,
        paid_paise INTEGER NOT NULL DEFAULT 0 CHECK(paid_paise >= 0),
        share_paise INTEGER NOT NULL DEFAULT 0 CHECK(share_paise >= 0),
        PRIMARY KEY (expense_id, party_id),
        FOREIGN KEY (expense_id) REFERENCES split_expenses(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_split_shares_party ON split_shares(party_id);

      -- A payment between two parties. Never income or expense: it is not part of v_spend or any total.
      CREATE TABLE IF NOT EXISTS settlements (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        group_id TEXT,
        from_party TEXT NOT NULL,
        to_party TEXT NOT NULL,
        amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
        settled_on TEXT NOT NULL,
        note TEXT,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK(from_party != to_party)
      );
      CREATE INDEX IF NOT EXISTS idx_settlements_user ON settlements(user_id, settled_on);
      CREATE INDEX IF NOT EXISTS idx_settlements_group ON settlements(group_id);

      -- The ONE definition of "what counts as my spending". Same column names as transactions, so a spending query only swaps its FROM.
      --  1. Every transaction. If it is split, an expense counts only MY share (0 when I am not a participant).
      --  2. Split expenses with no linked transaction (a friend paid, nothing hit my bank): my share, on the expense's own date and category.
      -- Income, refunds and unsplit rows pass through unchanged. Settlements are not in here at all.
      CREATE VIEW IF NOT EXISTS v_spend AS
        SELECT t.id AS id, t.user_id AS user_id, t.direction AS direction, t.txn_kind AS txn_kind,
               t.possible_duplicate_of AS possible_duplicate_of, t.category AS category, t.counterparty AS counterparty,
               t.transaction_date AS transaction_date, t.deleted_at AS deleted_at, t.verification_status AS verification_status,
               t.description AS description, t.reference_id AS reference_id, t.created_at AS created_at,
               CASE WHEN t.direction = 'expense' AND se.id IS NOT NULL THEN COALESCE(me.share_paise, 0)
                    ELSE COALESCE(t.amount_paise, CAST(ROUND(t.amount * 100) AS INTEGER)) END AS amount_paise,
               CASE WHEN t.direction = 'expense' AND se.id IS NOT NULL THEN COALESCE(me.share_paise, 0) / 100.0
                    ELSE t.amount END AS amount
        FROM transactions t
        LEFT JOIN split_expenses se ON se.transaction_id = t.id AND se.deleted_at IS NULL
        LEFT JOIN split_shares me ON me.expense_id = se.id AND me.party_id = 'me'
        UNION ALL
        SELECT se.id, se.user_id, 'expense', 'payment', NULL, se.category, se.title,
               se.expense_date, se.deleted_at, 'verified',
               se.note, NULL, se.created_at,
               COALESCE(me.share_paise, 0), COALESCE(me.share_paise, 0) / 100.0
        FROM split_expenses se
        LEFT JOIN split_shares me ON me.expense_id = se.id AND me.party_id = 'me'
        WHERE se.transaction_id IS NULL;
    `,
  },
  {
    version: 12,
    description: 'Accounts foundation (local only): bank key and archive on account profiles, account balance snapshots',
    up: `
      -- Additive only. account_profiles stays the one bank-account record (label is the nickname). bank_key points at the
      -- bank registry for the logo and name; NULL means "resolve from bank_name" (custom banks keep NULL for good).
      -- archived_at hides an account from pickers without touching its history.
      ALTER TABLE account_profiles ADD COLUMN bank_key TEXT;
      ALTER TABLE account_profiles ADD COLUMN archived_at TEXT;

      -- Local only by design: no sync_status column and nothing is ever queued. A balance is never inferred from
      -- transactions; every row is one stated balance with where it came from and whether it can be trusted.
      -- amount_paise may be zero or negative (an overdrawn account). source_ref de-duplicates the same SMS seen twice.
      CREATE TABLE IF NOT EXISTS account_balance_snapshots (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        account_id TEXT NOT NULL,
        amount_paise INTEGER NOT NULL,
        captured_at TEXT NOT NULL,
        source TEXT NOT NULL CHECK(source IN ('manual', 'sms', 'verified_integration')),
        reliable INTEGER NOT NULL DEFAULT 1 CHECK(reliable IN (0, 1)),
        source_ref TEXT,
        created_at TEXT NOT NULL,
        FOREIGN KEY (account_id) REFERENCES account_profiles(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_balance_snapshots_account ON account_balance_snapshots(account_id, captured_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS uq_balance_snapshots_ref ON account_balance_snapshots(account_id, source_ref) WHERE source_ref IS NOT NULL;
    `,
  },
  {
    version: 13,
    description: 'Investment plans (local only): plans, their change history and pause periods',
    up: `
      -- Local only by design: no sync_status column and nothing is ever queued (see src/investments).
      -- Money is integer paise. Dates are local calendar dates 'YYYY-MM-DD'; reminder_time is local 'HH:mm'.
      -- investment_type and platform are validated in code so new kinds need no table rebuild.
      -- A plan is never hard-deleted: deleted_at hides it, and its history and (later) transactions stay.
      CREATE TABLE IF NOT EXISTS investment_plans (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        name TEXT NOT NULL,
        investment_type TEXT NOT NULL DEFAULT 'mutual_fund',
        platform TEXT NOT NULL,
        platform_name TEXT,
        amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
        frequency TEXT NOT NULL CHECK(frequency IN ('daily', 'weekly', 'monthly')),
        weekday INTEGER CHECK(weekday BETWEEN 0 AND 6),
        day_of_month INTEGER CHECK(day_of_month BETWEEN 1 AND 31),
        start_date TEXT NOT NULL,
        end_date TEXT,
        reminder_time TEXT NOT NULL,
        funding_account_id TEXT,
        buffer_paise INTEGER NOT NULL DEFAULT 0 CHECK(buffer_paise >= 0),
        check_mode TEXT NOT NULL DEFAULT 'smart' CHECK(check_mode IN ('smart', 'reminder', 'manual')),
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'paused', 'completed', 'archived')),
        notes TEXT,
        archived_at TEXT,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        CHECK((frequency = 'weekly') = (weekday IS NOT NULL)),
        CHECK((frequency = 'monthly') = (day_of_month IS NOT NULL)),
        CHECK(end_date IS NULL OR end_date >= start_date),
        -- A removed account leaves the plan without a funding account (shown as missing), never deletes the plan.
        FOREIGN KEY (funding_account_id) REFERENCES account_profiles(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_investment_plans_user ON investment_plans(user_id, status);
      CREATE INDEX IF NOT EXISTS idx_investment_plans_account ON investment_plans(funding_account_id);

      -- One row per change, with the plan as it was right after it. History survives edits, pauses and archiving.
      CREATE TABLE IF NOT EXISTS investment_plan_events (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        user_id TEXT,
        kind TEXT NOT NULL CHECK(kind IN ('created', 'edited', 'paused', 'resumed', 'archived', 'restored', 'completed', 'deleted')),
        effective_date TEXT NOT NULL,
        snapshot TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (plan_id) REFERENCES investment_plans(id)
      );
      CREATE INDEX IF NOT EXISTS idx_investment_plan_events_plan ON investment_plan_events(plan_id, created_at);

      -- No occurrences on days >= paused_from and < resumed_on. At most one open pause per plan.
      CREATE TABLE IF NOT EXISTS investment_plan_pauses (
        id TEXT PRIMARY KEY,
        plan_id TEXT NOT NULL,
        user_id TEXT,
        paused_from TEXT NOT NULL,
        resumed_on TEXT,
        created_at TEXT NOT NULL,
        CHECK(resumed_on IS NULL OR resumed_on >= paused_from),
        FOREIGN KEY (plan_id) REFERENCES investment_plans(id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS uq_investment_plan_open_pause ON investment_plan_pauses(plan_id) WHERE resumed_on IS NULL;
    `,
  },
  {
    version: 14,
    description: 'Investment transactions and their links to ledger rows; credit-card bill marks (local only)',
    up: `
      -- Local only: no sync_status, never queued. Confirmed investment events, kept apart from planned reminders.
      -- amount_paise is positive, except an adjustment, which may be either sign (never zero).
      -- scheduled_date ties a contribution to one plan date; cost_basis_paise (redemptions only) is what the redeemed
      -- units cost, so a realized gain or loss is only ever worked out when it is known.
      -- platform is copied from the plan when recorded, so editing the plan later never rewrites history.
      CREATE TABLE IF NOT EXISTS investment_transactions (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        plan_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('contribution', 'redemption', 'dividend', 'fee', 'realized_gain', 'realized_loss', 'adjustment')),
        amount_paise INTEGER NOT NULL CHECK((kind = 'adjustment' AND amount_paise != 0) OR (kind != 'adjustment' AND amount_paise > 0)),
        occurred_at TEXT NOT NULL,
        occurred_date TEXT NOT NULL,
        scheduled_date TEXT,
        account_id TEXT,
        platform TEXT NOT NULL,
        platform_name TEXT,
        status TEXT NOT NULL CHECK(status IN ('pending', 'completed', 'failed', 'cancelled', 'confirmed')),
        source TEXT NOT NULL CHECK(source IN ('manual', 'sms', 'statement', 'verified_integration')),
        cost_basis_paise INTEGER CHECK(cost_basis_paise IS NULL OR (kind = 'redemption' AND cost_basis_paise >= 0)),
        external_ref TEXT,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        CHECK(scheduled_date IS NULL OR kind = 'contribution'),
        FOREIGN KEY (plan_id) REFERENCES investment_plans(id),
        FOREIGN KEY (account_id) REFERENCES account_profiles(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_investment_txn_plan ON investment_transactions(plan_id, occurred_date);
      CREATE INDEX IF NOT EXISTS idx_investment_txn_user ON investment_transactions(user_id, occurred_date);
      -- One live contribution per plan date: recording the same SIP twice is refused.
      CREATE UNIQUE INDEX IF NOT EXISTS uq_investment_txn_schedule ON investment_transactions(plan_id, scheduled_date)
        WHERE scheduled_date IS NOT NULL AND deleted_at IS NULL AND status IN ('pending', 'completed', 'confirmed');

      -- A bank debit or credit the person confirmed IS an investment contribution or redemption. Linked rows are no longer
      -- ordinary spending or income (see ledgerRules.ts), so one event is never counted both ways. Both sides are unique.
      -- The ledger row itself is not changed (it still syncs exactly as before); only this local link knows.
      CREATE TABLE IF NOT EXISTS investment_txn_links (
        transaction_id TEXT PRIMARY KEY,
        investment_txn_id TEXT NOT NULL UNIQUE,
        user_id TEXT,
        -- 1: the entry was created from this payment (removing the link removes it); 0: an entry typed earlier was attached.
        created_entry INTEGER NOT NULL DEFAULT 1 CHECK(created_entry IN (0, 1)),
        created_at TEXT NOT NULL,
        FOREIGN KEY (investment_txn_id) REFERENCES investment_transactions(id) ON DELETE CASCADE
      );

      -- How the person described a ledger row, shown instead of the generic kind. 'card_bill_payment' goes with
      -- txn_kind 'transfer' (paying the card is repaying a debt, not a second expense).
      CREATE TABLE IF NOT EXISTS transaction_marks (
        transaction_id TEXT PRIMARY KEY,
        user_id TEXT,
        mark TEXT NOT NULL CHECK(mark IN ('card_bill_payment')),
        created_at TEXT NOT NULL
      );
    `,
  },
  { version: 15, description: 'Local transaction presentation for investment and card bills', up: TRANSACTION_PRESENTATION_SQL },
  {
    version: 16,
    description: 'Local payment schedules and occurrence history',
    up: `
      CREATE TABLE IF NOT EXISTS payment_schedules (
        id TEXT PRIMARY KEY, user_id TEXT, name TEXT NOT NULL,
        amount INTEGER NOT NULL CHECK(amount > 0), due TEXT NOT NULL,
        account_id TEXT, category TEXT, monthly INTEGER NOT NULL, remind INTEGER NOT NULL,
        anchor INTEGER NOT NULL, first_index INTEGER NOT NULL DEFAULT 0,
        revision INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_schedules_owner ON payment_schedules(user_id);
      -- Occurrences are derived until paid or preserved by a forward edit.
      CREATE TABLE IF NOT EXISTS payment_occurrences (
        schedule_id TEXT NOT NULL REFERENCES payment_schedules(id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL, name TEXT NOT NULL, amount INTEGER NOT NULL, due TEXT NOT NULL,
        account_id TEXT, category TEXT, monthly INTEGER NOT NULL, remind INTEGER NOT NULL,
        paid_at TEXT, transaction_id TEXT UNIQUE,
        PRIMARY KEY(schedule_id, ordinal)
      );
    `,
  },
  {
    version: 17,
    description: 'Planned group expenses, separate from paid split balances',
    up: `
      ALTER TABLE split_expenses ADD COLUMN planned_id TEXT;
      CREATE UNIQUE INDEX IF NOT EXISTS uq_split_expenses_planned ON split_expenses(planned_id) WHERE planned_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS planned_group_expenses (
        id TEXT PRIMARY KEY, user_id TEXT, group_id TEXT NOT NULL,
        title TEXT NOT NULL, category TEXT NOT NULL, total_paise INTEGER NOT NULL CHECK(total_paise > 0),
        due_date TEXT NOT NULL, mode TEXT NOT NULL, participants_json TEXT NOT NULL,
        payer_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'paid')),
        paid_expense_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_planned_group_expenses_group ON planned_group_expenses(group_id, status, due_date);
    `,
  },
  {
    version: 18,
    description: 'Names: the UPI ID of a payee, and the bank name of a transaction the person renamed on its own',
    up: `
      ALTER TABLE transactions ADD COLUMN payee_vpa TEXT;
      ALTER TABLE transactions ADD COLUMN original_counterparty TEXT;
    `,
  },
];

export const DEFAULT_CATEGORIES = [
  { id: 'cat-food', name: 'Food & Dining', transaction_type: 'expense' as const, icon: 'Utensils' },
  { id: 'cat-groceries', name: 'Groceries', transaction_type: 'expense' as const, icon: 'ShoppingBag' },
  { id: 'cat-transport', name: 'Transportation', transaction_type: 'expense' as const, icon: 'Car' },
  { id: 'cat-utilities', name: 'Bills & Utilities', transaction_type: 'expense' as const, icon: 'Receipt' },
  { id: 'cat-other-exp', name: 'Other Expenses', transaction_type: 'expense' as const, icon: 'MoreHorizontal' },
  { id: 'cat-salary', name: 'Salary', transaction_type: 'income' as const, icon: 'Briefcase' },
  { id: 'cat-other-inc', name: 'Other Income', transaction_type: 'income' as const, icon: 'TrendingUp' },
];
