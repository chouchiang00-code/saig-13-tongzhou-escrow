-- 同舟云端 v4。所有时间为毫秒，按北京时间划分业务日期。每次发布只追加新迁移。
CREATE TABLE members (
 id TEXT PRIMARY KEY NOT NULL,
 handle TEXT NOT NULL UNIQUE,
 display TEXT NOT NULL,
 salt TEXT NOT NULL,
 verifier TEXT NOT NULL,
 recovery_hash TEXT NOT NULL UNIQUE,
 auth_version INTEGER NOT NULL DEFAULT 1 CHECK(auth_version>=1),
 is_admin INTEGER NOT NULL DEFAULT 0 CHECK(is_admin IN (0,1)),
 created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE accounts (
 user_id TEXT PRIMARY KEY NOT NULL REFERENCES members(id),
 available INTEGER NOT NULL CHECK(available>=0),
 frozen INTEGER NOT NULL CHECK(frozen>=0),
 received INTEGER NOT NULL DEFAULT 0 CHECK(received>=0),
 spent INTEGER NOT NULL DEFAULT 0 CHECK(spent>=0),
 CHECK(available+frozen=100+received-spent)
);
--> statement-breakpoint
CREATE TABLE sessions (
 digest TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL REFERENCES members(id),
 version INTEGER NOT NULL,
 expires INTEGER NOT NULL,
 created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX sessions_user ON sessions(user_id,expires);
--> statement-breakpoint
CREATE INDEX sessions_expiry ON sessions(expires);
--> statement-breakpoint
CREATE TABLE rate_windows (
 key TEXT PRIMARY KEY NOT NULL,
 volume INTEGER NOT NULL,
 expires INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX rate_expiry ON rate_windows(expires);
--> statement-breakpoint
CREATE TABLE admin_grants (
 slot INTEGER PRIMARY KEY CHECK(slot=1),
 user_id TEXT NOT NULL UNIQUE REFERENCES members(id),
 granted INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE rules (
 slot INTEGER PRIMARY KEY CHECK(slot=1),
 single_limit INTEGER NOT NULL CHECK(single_limit BETWEEN 1 AND 50),
 daily_limit INTEGER NOT NULL CHECK(daily_limit BETWEEN 1 AND 10000),
 changed INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE tasks (
 id TEXT PRIMARY KEY NOT NULL,
 requester TEXT NOT NULL REFERENCES members(id),
 helper TEXT REFERENCES members(id),
 title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 48),
 amount INTEGER NOT NULL CHECK(amount BETWEEN 1 AND 50),
 state TEXT NOT NULL CHECK(state IN ('waiting','accepted','delivered','disputed','released','refunded')),
 day TEXT NOT NULL,
 created INTEGER NOT NULL,
 deadline INTEGER NOT NULL CHECK(deadline-created BETWEEN 1000 AND 86400000),
 updated INTEGER NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 CHECK(helper IS NULL OR helper<>requester),
 CHECK((state='waiting' AND helper IS NULL) OR state='refunded' OR (state<>'waiting' AND helper IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX tasks_requester_day ON tasks(requester,day,state);
--> statement-breakpoint
CREATE INDEX tasks_requester ON tasks(requester,updated DESC);
--> statement-breakpoint
CREATE INDEX tasks_helper ON tasks(helper,updated DESC);
--> statement-breakpoint
CREATE INDEX tasks_lobby ON tasks(state,updated DESC);
--> statement-breakpoint
CREATE INDEX tasks_deadline ON tasks(state,deadline);
--> statement-breakpoint
CREATE TABLE events (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 id TEXT NOT NULL UNIQUE,
 task_id TEXT REFERENCES tasks(id),
 actor TEXT REFERENCES members(id),
 kind TEXT NOT NULL CHECK(kind IN ('grant','hold','accept','deliver','dispute','release','expire','ruleRelease','ruleRefund','limits')),
 before_state TEXT,
 after_state TEXT,
 note TEXT NOT NULL,
 image_key TEXT UNIQUE,
 image_hash TEXT,
 at INTEGER NOT NULL,
 request_id TEXT,
 intent TEXT,
 UNIQUE(actor,request_id),
 CHECK((image_key IS NULL)=(image_hash IS NULL)),
 CHECK(image_key IS NULL OR kind IN ('deliver','dispute')),
 CHECK((task_id IS NULL)=(kind IN ('grant','limits'))),
 CHECK((actor IS NULL)=(kind='expire'))
);
--> statement-breakpoint
CREATE INDEX events_by_task ON events(task_id,seq);
--> statement-breakpoint
CREATE UNIQUE INDEX events_once ON events(task_id,kind) WHERE task_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX one_settlement ON events(task_id) WHERE kind IN ('release','expire','ruleRelease','ruleRefund');
--> statement-breakpoint
CREATE UNIQUE INDEX grant_once ON events(actor) WHERE kind='grant';
--> statement-breakpoint
CREATE TABLE journal (
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 event_id TEXT NOT NULL REFERENCES events(id),
 user_id TEXT NOT NULL REFERENCES accounts(user_id),
 before_available INTEGER NOT NULL CHECK(before_available>=0),
 delta_available INTEGER NOT NULL,
 available INTEGER NOT NULL CHECK(available=before_available+delta_available AND available>=0),
 before_frozen INTEGER NOT NULL CHECK(before_frozen>=0),
 delta_frozen INTEGER NOT NULL,
 frozen INTEGER NOT NULL CHECK(frozen=before_frozen+delta_frozen AND frozen>=0),
 UNIQUE(event_id,user_id),
 CHECK(delta_available<>0 OR delta_frozen<>0)
);
--> statement-breakpoint
CREATE INDEX journal_by_member ON journal(user_id,seq DESC);
--> statement-breakpoint
-- 条件不满足时向空表写入 0 触发 CHECK，撤销整个 D1 batch。成功时不会产生记录。
CREATE TABLE transaction_guard (
 valid INTEGER NOT NULL CHECK(valid=1)
);
