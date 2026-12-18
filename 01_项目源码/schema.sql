-- 同舟 3.0，本地 SQLite。时间采用毫秒，业务日期按 UTC+8 分日，每份账本独立。
PRAGMA application_id=1415188785;
PRAGMA user_version=3;
CREATE TABLE instance (
  id INTEGER PRIMARY KEY CHECK(id=1), uuid TEXT UNIQUE NOT NULL, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE books (
  id TEXT PRIMARY KEY, epoch TEXT UNIQUE NOT NULL, title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 20),
  opening INTEGER NOT NULL CHECK(opening BETWEEN 1 AND 10000),
  opened_at INTEGER NOT NULL, last_event_at INTEGER NOT NULL CHECK(last_event_at>=opened_at),
  offset_ms INTEGER NOT NULL CHECK(offset_ms BETWEEN 0 AND 316224000000),
  single_limit INTEGER NOT NULL CHECK(single_limit BETWEEN 1 AND 50),
  daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 10000),
  revision INTEGER NOT NULL CHECK(revision>=0),
  legacy_events INTEGER NOT NULL CHECK(legacy_events BETWEEN 0 AND revision),
  next_due INTEGER, saved_at INTEGER NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('demo','lab','new','legacy','import')),
  source_digest TEXT UNIQUE CHECK(source_digest IS NULL OR length(source_digest)=64)
) STRICT;
CREATE INDEX idx_due ON books(next_due) WHERE next_due IS NOT NULL;
CREATE TABLE accounts (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  code TEXT NOT NULL CHECK(code IN ('available','frozen','earned')),
  balance INTEGER NOT NULL CHECK(balance BETWEEN 0 AND 10000),
  PRIMARY KEY(book_id,code)
) STRICT;
CREATE TABLE orders (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  id TEXT NOT NULL, seq INTEGER NOT NULL CHECK(seq>0), title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 48),
  amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 50),
  state TEXT NOT NULL CHECK(state IN ('waiting','accepted','delivered','disputed','released','refunded')),
  created_at INTEGER NOT NULL, deadline INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  accepted_at INTEGER, outcome TEXT,
  CHECK(deadline-created_at BETWEEN 1000 AND 86400000 AND updated_at>=created_at),
  CHECK(accepted_at IS NULL OR (accepted_at>=created_at AND accepted_at<deadline AND updated_at>=accepted_at)),
  CHECK((state IN ('waiting','accepted','disputed','delivered') AND outcome IS NULL)
     OR (state='released' AND coalesce(outcome,'') IN ('release','ruleRelease'))
     OR (state='refunded' AND coalesce(outcome,'') IN ('expire','ruleRefund'))),
  PRIMARY KEY(book_id,id), UNIQUE(book_id,seq)
) STRICT;
CREATE INDEX idx_order_status ON orders(book_id,state,deadline);
CREATE INDEX idx_order_created ON orders(book_id,created_at);
CREATE TABLE events (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  id TEXT NOT NULL, seq INTEGER NOT NULL CHECK(seq>0), at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('hold','accept','deliver','release','dispute','expire','ruleRelease','ruleRefund','limits','advance')),
  actor TEXT NOT NULL CHECK(actor IN ('requester','helper','reviewer','operator','system')),
  order_id TEXT, from_state TEXT, to_state TEXT, note TEXT NOT NULL,
  before_available INTEGER NOT NULL, before_frozen INTEGER NOT NULL, before_earned INTEGER NOT NULL,
  after_available INTEGER NOT NULL, after_frozen INTEGER NOT NULL, after_earned INTEGER NOT NULL,
  single_limit INTEGER, daily_limit INTEGER, old_single INTEGER, old_daily INTEGER,
  hold_title TEXT, hold_deadline INTEGER, step_ms INTEGER,
  photo_digest TEXT CHECK(photo_digest IS NULL OR (length(photo_digest)=64 AND kind IN ('deliver','dispute'))),
  CHECK((order_id IS NULL)=(kind IN ('limits','advance'))),
  CHECK(min(before_available,before_frozen,before_earned,after_available,after_frozen,after_earned)>=0),
  CHECK(before_available+before_frozen+before_earned=after_available+after_frozen+after_earned),
  PRIMARY KEY(book_id,id), UNIQUE(book_id,seq),
  FOREIGN KEY(book_id,order_id) REFERENCES orders(book_id,id) ON DELETE CASCADE
) STRICT;
CREATE INDEX idx_events_order ON events(book_id,order_id,seq);
CREATE UNIQUE INDEX one_transition ON events(book_id,order_id,kind) WHERE order_id IS NOT NULL;
CREATE UNIQUE INDEX one_settlement ON events(book_id,order_id) WHERE kind IN ('release','expire','ruleRelease','ruleRefund');

-- 送达及争议说明在 events 中。照片仅保存一份二进制，拒绝无凭证的照片。
CREATE TABLE attachments (
  book_id TEXT NOT NULL, event_id TEXT NOT NULL,
  jpeg BLOB NOT NULL CHECK(length(jpeg) BETWEEN 8 AND 75000),
  sha256 TEXT NOT NULL CHECK(length(sha256)=64),
  PRIMARY KEY(book_id,event_id),
  FOREIGN KEY(book_id,event_id) REFERENCES events(book_id,id) ON DELETE CASCADE
) STRICT;
CREATE TRIGGER attachment_guard BEFORE INSERT ON attachments
WHEN NOT EXISTS (SELECT 1 FROM events WHERE book_id=NEW.book_id AND id=NEW.event_id
   AND kind IN ('deliver','dispute') AND photo_digest=NEW.sha256)
BEGIN SELECT RAISE(ABORT,'attachment must belong to delivery or dispute'); END;

-- 每笔积分变动的第 1 行扣减，第 2 行增加。下单、全额放款、原路退回均由分录驱动账户更新。
CREATE TABLE ledger_entries (
  book_id TEXT NOT NULL, event_id TEXT NOT NULL, line_no INTEGER NOT NULL CHECK(line_no IN (1,2)),
  account TEXT NOT NULL, delta INTEGER NOT NULL, balance_before INTEGER NOT NULL, balance_after INTEGER NOT NULL,
  CHECK(balance_before>=0 AND balance_after>=0 AND balance_before+delta=balance_after),
  CHECK((line_no=1 AND delta<0) OR (line_no=2 AND delta>0)),
  PRIMARY KEY(book_id,event_id,line_no), UNIQUE(book_id,event_id,account),
  FOREIGN KEY(book_id,event_id) REFERENCES events(book_id,id) ON DELETE CASCADE,
  FOREIGN KEY(book_id,account) REFERENCES accounts(book_id,code) ON DELETE CASCADE
) STRICT;
CREATE INDEX idx_entries_account ON ledger_entries(book_id,account);
CREATE TRIGGER ledger_guard BEFORE INSERT ON ledger_entries
BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM events e JOIN orders o ON o.book_id=e.book_id AND o.id=e.order_id
    JOIN accounts a ON a.book_id=e.book_id AND a.code=NEW.account
    WHERE e.book_id=NEW.book_id AND e.id=NEW.event_id
      AND (NEW.line_no=1 OR EXISTS (
        SELECT 1 FROM ledger_entries d WHERE d.book_id=NEW.book_id AND d.event_id=NEW.event_id
        AND d.line_no=1 AND d.delta=-NEW.delta))
      AND abs(NEW.delta)=o.amount AND a.balance=NEW.balance_before
      AND NEW.account=CASE
        WHEN e.kind='hold' THEN iif(NEW.line_no=1,'available','frozen')
        WHEN e.kind IN ('release','ruleRelease') THEN iif(NEW.line_no=1,'frozen','earned')
        WHEN e.kind IN ('expire','ruleRefund') THEN iif(NEW.line_no=1,'frozen','available')
      END
  ) THEN RAISE(ABORT,'invalid amount, direction or prior balance') END;
END;
CREATE TRIGGER ledger_post AFTER INSERT ON ledger_entries
BEGIN
  UPDATE accounts SET balance=NEW.balance_after WHERE book_id=NEW.book_id AND code=NEW.account;
END;
-- 仅保存请求指纹及必要响应，不重复存储照片、原始指令或整本 JSON。
CREATE TABLE requests (
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE, request_id TEXT NOT NULL,
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64 AND fingerprint NOT GLOB '*[^0-9a-f]*'),
  result TEXT NOT NULL CHECK(json_valid(result) AND json_type(result,'$.ok') IS 'true'),
  PRIMARY KEY(book_id,request_id)
) STRICT;

-- 业务记录只追加。重置示例时由删除父账本级联清理。
CREATE TRIGGER immutable_events BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER retain_events BEFORE DELETE ON events
WHEN EXISTS (SELECT 1 FROM books WHERE id=OLD.book_id)
BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER immutable_ledger_entries BEFORE UPDATE ON ledger_entries
BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER retain_ledger_entries BEFORE DELETE ON ledger_entries
WHEN EXISTS (SELECT 1 FROM books WHERE id=OLD.book_id)
BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER immutable_attachments BEFORE UPDATE ON attachments
BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER retain_attachments BEFORE DELETE ON attachments
WHEN EXISTS (SELECT 1 FROM books WHERE id=OLD.book_id)
BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER immutable_requests BEFORE UPDATE ON requests
BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER retain_requests BEFORE DELETE ON requests
WHEN EXISTS (SELECT 1 FROM books WHERE id=OLD.book_id)
BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER keep_books BEFORE DELETE ON books WHEN OLD.id<>'demo'
BEGIN SELECT RAISE(ABORT,'only demo can be reset'); END;

-- SQL 独立复算：余额同时与期初、订单状态、分录之和比对。
CREATE VIEW v_book_balances AS
WITH a AS (
  SELECT book_id,
    max(balance) FILTER(WHERE code='available') AS available,
    max(balance) FILTER(WHERE code='frozen') AS frozen,
    max(balance) FILTER(WHERE code='earned') AS earned
  FROM accounts GROUP BY book_id
), o AS (
  SELECT book_id,count(*) AS order_count,
    total(CASE WHEN state='waiting' THEN amount ELSE 0 END) AS waiting,
    total(CASE WHEN state IN ('accepted','delivered','disputed') THEN amount ELSE 0 END) AS pending,
    total(CASE WHEN state='released' THEN amount ELSE 0 END) AS paid,
    total(CASE WHEN state='refunded' THEN amount ELSE 0 END) AS returned
  FROM orders GROUP BY book_id
), l AS (
  SELECT book_id,count(*) AS entry_count,
    sum(CASE WHEN account='available' THEN delta ELSE 0 END) AS net_available,
    sum(CASE WHEN account='frozen' THEN delta ELSE 0 END) AS net_frozen,
    sum(CASE WHEN account='earned' THEN delta ELSE 0 END) AS net_earned
  FROM ledger_entries GROUP BY book_id
)
SELECT b.id AS book_id,b.title,b.opening,a.available,a.frozen,a.earned,
       a.available+a.frozen+a.earned-b.opening AS difference,
       coalesce(o.order_count,0) AS order_count,coalesce(l.entry_count,0) AS entry_count,
       coalesce(o.waiting,0) AS waiting,coalesce(o.pending,0) AS pending,
       coalesce(o.paid,0) AS paid,coalesce(o.returned,0) AS returned,
       b.opening+coalesce(l.net_available,0) AS posted_available,
       coalesce(l.net_frozen,0) AS posted_frozen,coalesce(l.net_earned,0) AS posted_earned
FROM books b LEFT JOIN a ON b.id=a.book_id LEFT JOIN o ON b.id=o.book_id LEFT JOIN l ON b.id=l.book_id;
CREATE VIEW v_daily_usage AS
SELECT book_id,date(created_at/1000,'unixepoch','+8 hours') AS day,
       sum(iif(state='refunded',0,amount)) AS used
FROM orders GROUP BY book_id,day;
CREATE VIEW v_journal AS
SELECT e.book_id,e.order_id,o.title,e.seq,e.id AS event_id,e.at,e.kind,e.actor,
       l.line_no,l.account,l.delta,l.balance_before,l.balance_after
FROM ledger_entries l JOIN events e ON l.book_id=e.book_id AND l.event_id=e.id
JOIN orders o ON e.book_id=o.book_id AND e.order_id=o.id;
