<?php
// Documents in one MySQL table. Everything that changes data runs inside tx(), one at a
// time, so two people pressing a button at the same moment cannot undo each other's work.
declare(strict_types=1);

final class Store
{
    private const DOCS = 'vpropbets_docs';
    private const TRIES = 'vpropbets_tries';
    private bool $busy = false;
    private array $ready = [];

    public function __construct(private PDO $db)
    {
    }

    public static function open(array $c): self
    {
        $host = trim($c['db_host'] ?? '');
        $port = '';
        if (preg_match('/^(.+):(\d+)$/D', $host, $m)) [$host, $port] = [$m[1], ";port=$m[2]"];
        return new self(new PDO("mysql:host=$host$port;dbname=" . trim($c['db_name'] ?? '') . ';charset=utf8mb4', trim($c['db_user'] ?? ''), $c['db_password'] ?? '', [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_NUM,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_TIMEOUT => 5,
        ]));
    }

    // Returns true the first time, when the tables were not there.
    public function install(): bool
    {
        if ($this->db->query("SHOW TABLES LIKE '" . self::TRIES . "'")->fetch()) return false;
        $key = 'CHARACTER SET ascii COLLATE ascii_bin NOT NULL';
        $this->db->exec('CREATE TABLE IF NOT EXISTS ' . self::DOCS . " (
            coll VARCHAR(16) $key, id VARCHAR(64) $key, user_id VARCHAR(64) $key, bet_id VARCHAR(64) $key,
            json LONGTEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
            PRIMARY KEY (coll, id), KEY by_user (coll, user_id), KEY by_bet (coll, bet_id)) ENGINE=InnoDB");
        $this->db->exec('INSERT IGNORE INTO ' . self::DOCS . " VALUES ('lock', 'lock', '', '', '{}')");
        $this->db->exec('CREATE TABLE IF NOT EXISTS ' . self::TRIES . " (id CHAR(64) $key PRIMARY KEY, n INT NOT NULL, ends BIGINT NOT NULL) ENGINE=InnoDB");
        return true;
    }

    private function run(string $sql, array $values = []): PDOStatement
    {
        $q = $this->ready[$sql] ??= $this->db->prepare(strtr($sql, ['{docs}' => self::DOCS, '{tries}' => self::TRIES]));
        $q->execute($values);
        return $q;
    }

    private static function read(string $json): array
    {
        return json_decode($json, true, 64, JSON_THROW_ON_ERROR);
    }

    public function get(string $coll, string $id): ?array
    {
        if (!preg_match('/^[\w-]{1,64}$/D', $id)) return null;
        $row = $this->run('SELECT json FROM {docs} WHERE coll = ? AND id = ?', [$coll, $id])->fetchAll();
        return $row ? self::read($row[0][0]) : null;
    }

    public function all(string $coll, ?string $userId = null): array
    {
        $q = $userId === null
            ? $this->run('SELECT json FROM {docs} WHERE coll = ?', [$coll])
            : $this->run('SELECT json FROM {docs} WHERE coll = ? AND user_id = ?', [$coll, $userId]);
        return array_map(fn ($r) => self::read($r[0]), $q->fetchAll());
    }

    // The bets behind one user's tracked bets, by id.
    public function betsTrackedBy(string $userId): array
    {
        $rows = $this->run("SELECT b.id, b.json FROM {docs} t JOIN {docs} b ON b.coll = 'bets' AND b.id = t.bet_id WHERE t.coll = 'tracks' AND t.user_id = ?", [$userId])->fetchAll();
        return array_map(self::read(...), array_column($rows, 1, 0));
    }

    // How many tracked bets there are per bet_id or user_id.
    public function trackedPer(string $column): array
    {
        $column = $column === 'bet_id' ? 'bet_id' : 'user_id';
        return array_column($this->run("SELECT $column, COUNT(*) FROM {docs} WHERE coll = 'tracks' GROUP BY $column")->fetchAll(), 1, 0);
    }

    public function put(string $coll, array $doc): void
    {
        $this->run('INSERT INTO {docs} (coll, id, user_id, bet_id, json) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE json = VALUES(json)',
            [$coll, $doc['id'], $doc['userId'] ?? '', $doc['betId'] ?? '', json_encode($doc, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)]);
    }

    // Only if it is still there, so a page view cannot bring back a session that was just ended.
    public function change(string $coll, array $doc): void
    {
        $this->run('UPDATE {docs} SET json = ? WHERE coll = ? AND id = ?', [json_encode($doc, JSON_THROW_ON_ERROR), $coll, $doc['id']]);
    }

    public function del(string $coll, string $id): void
    {
        $this->run('DELETE FROM {docs} WHERE coll = ? AND id = ?', [$coll, $id]);
    }

    public function tx(callable $work): mixed
    {
        if ($this->busy) return $work();
        $this->db->beginTransaction();
        $this->busy = true;
        try {
            $this->run("SELECT id FROM {docs} WHERE coll = 'lock' AND id = 'lock' FOR UPDATE")->fetchAll();
            $out = $work();
            $this->db->commit();
            return $out;
        } catch (Throwable $e) {
            if ($this->db->inTransaction()) $this->db->rollBack();
            throw $e;
        } finally {
            $this->busy = false;
        }
    }

    // Counts an attempt and returns how many there were in the running window. Kept outside
    // tx(), so the count stands when the request is refused.
    public function attempt(string $key, int $now, int $window): int
    {
        $id = hash('sha256', $key);
        $this->run('INSERT INTO {tries} (id, n, ends) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE n = IF(ends > ?, n + 1, 1), ends = IF(ends > ?, ends, VALUES(ends))', [$id, $now + $window, $now, $now]);
        return (int) $this->run('SELECT n FROM {tries} WHERE id = ?', [$id])->fetchAll()[0][0];
    }

    // After a success the attempts on $clear are forgotten and the last one on $undo is taken back.
    public function forgive(int $now, string $clear, string $undo = ''): void
    {
        $this->run('DELETE FROM {tries} WHERE id = ? OR ends <= ?', [hash('sha256', $clear), $now]);
        if ($undo !== '') $this->run('UPDATE {tries} SET n = n - 1 WHERE id = ? AND n > 0', [hash('sha256', $undo)]);
    }
}
