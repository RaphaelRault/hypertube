-- Hypertube database schema (idempotent, executed at every start)

CREATE TABLE IF NOT EXISTS users (
	id             SERIAL PRIMARY KEY,
	email          VARCHAR(254) NOT NULL,
	username       VARCHAR(30)  NOT NULL,
	first_name     VARCHAR(50)  NOT NULL,
	last_name      VARCHAR(50)  NOT NULL,
	password_hash  TEXT,
	avatar         TEXT,
	language       VARCHAR(5)   NOT NULL DEFAULT 'en',
	token_version  INTEGER      NOT NULL DEFAULT 0,
	created_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_key ON users (lower(email));
CREATE UNIQUE INDEX IF NOT EXISTS users_username_key ON users (lower(username));

CREATE TABLE IF NOT EXISTS oauth_accounts (
	provider          VARCHAR(20)  NOT NULL,
	provider_user_id  VARCHAR(100) NOT NULL,
	user_id           INTEGER      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
	PRIMARY KEY (provider, provider_user_id)
);

CREATE TABLE IF NOT EXISTS password_resets (
	token_hash  CHAR(64)    PRIMARY KEY,
	user_id     INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at  TIMESTAMPTZ NOT NULL,
	used        BOOLEAN     NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS movies (
	id               SERIAL PRIMARY KEY,
	source           VARCHAR(20)  NOT NULL,
	source_id        VARCHAR(255) NOT NULL,
	title            TEXT         NOT NULL,
	year             INTEGER,
	rating           NUMERIC(3,1),
	vote_count       INTEGER      NOT NULL DEFAULT 0,
	popularity       BIGINT       NOT NULL DEFAULT 0,
	poster           TEXT,
	backdrop         TEXT,
	summary          TEXT,
	genres           TEXT[]       NOT NULL DEFAULT '{}',
	runtime          INTEGER,
	original_language VARCHAR(10),
	imdb_id          VARCHAR(20),
	tmdb_id          INTEGER,
	directors        TEXT[]       NOT NULL DEFAULT '{}',
	producers        TEXT[]       NOT NULL DEFAULT '{}',
	writers          TEXT[]       NOT NULL DEFAULT '{}',
	cast_members     JSONB        NOT NULL DEFAULT '[]',
	torrent_url      TEXT,
	magnet           TEXT,
	source_url       TEXT,
	extra            JSONB        NOT NULL DEFAULT '{}',
	added_by         INTEGER      REFERENCES users(id) ON DELETE SET NULL,
	enriched_at      TIMESTAMPTZ,
	details_at       TIMESTAMPTZ,
	-- download / streaming state
	download_status  VARCHAR(20)  NOT NULL DEFAULT 'idle',
	download_error   TEXT,
	info_hash        CHAR(40),
	file_name        TEXT,
	file_size        BIGINT,
	video_info       JSONB,
	downloaded_at    TIMESTAMPTZ,
	last_watched_at  TIMESTAMPTZ,
	created_at       TIMESTAMPTZ  NOT NULL DEFAULT now(),
	UNIQUE (source, source_id)
);

CREATE TABLE IF NOT EXISTS watched (
	user_id     INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	movie_id    INTEGER     NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
	position    REAL        NOT NULL DEFAULT 0,
	watched_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
	PRIMARY KEY (user_id, movie_id)
);

CREATE TABLE IF NOT EXISTS comments (
	id          SERIAL PRIMARY KEY,
	user_id     INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	movie_id    INTEGER     NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
	content     TEXT        NOT NULL,
	created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
	updated_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS comments_movie_idx ON comments (movie_id, created_at DESC);

CREATE TABLE IF NOT EXISTS subtitles (
	id          SERIAL PRIMARY KEY,
	movie_id    INTEGER     NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
	lang        VARCHAR(10) NOT NULL,
	label       TEXT        NOT NULL,
	source      VARCHAR(20) NOT NULL,
	file        TEXT        NOT NULL,
	created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
	UNIQUE (movie_id, lang, source)
);

CREATE TABLE IF NOT EXISTS api_clients (
	id           SERIAL PRIMARY KEY,
	user_id      INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	name         VARCHAR(50) NOT NULL,
	client_id    CHAR(32)    NOT NULL UNIQUE,
	secret_hash  TEXT        NOT NULL,
	created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS api_tokens (
	token_hash  CHAR(64)    PRIMARY KEY,
	client_id   INTEGER     NOT NULL REFERENCES api_clients(id) ON DELETE CASCADE,
	user_id     INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at  TIMESTAMPTZ NOT NULL
);

-- "Hypertube Awards": each member elects one film per category
CREATE TABLE IF NOT EXISTS award_votes (
	user_id     INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	category    VARCHAR(30) NOT NULL,
	movie_id    INTEGER     NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
	created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
	PRIMARY KEY (user_id, category)
);
CREATE INDEX IF NOT EXISTS award_votes_category_idx ON award_votes (category, movie_id);
