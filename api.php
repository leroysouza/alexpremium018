<?php
/*
 * Alex Premium 018 — api.php (OPCIONAL: backend HostGator PHP/MySQL)
 * Uso: envie este arquivo ao public_html do HostGator e, no db.js, defina BACKEND: 'php' e PHP_API_URL.
 * As tabelas são criadas automaticamente no primeiro acesso.
 */

// CONFIGURAR: credenciais MySQL (cPanel > Bancos de dados MySQL)
const DB_HOST = 'localhost';
const DB_NAME = 'usuario_ap018';
const DB_USER = 'usuario_ap018';
const DB_PASS = 'SENHA_DO_BANCO';
// CONFIGURAR: mesma senha digitada no login do admin.html
const ADMIN_KEY = 'alex018';
// CONFIGURAR: origem autorizada, ex.: 'https://seuusuario.github.io' ('*' libera qualquer origem)
const ALLOWED_ORIGIN = '*';

header('Access-Control-Allow-Origin: ' . ALLOWED_ORIGIN);
header('Access-Control-Allow-Headers: Content-Type, X-Admin-Key');
header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
header('Content-Type: application/json; charset=utf-8');
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

function out($data, $code = 200) {
  http_response_code($code);
  echo json_encode($data, JSON_UNESCAPED_UNICODE);
  exit;
}

$TABLES  = ['products', 'orders', 'events', 'coupons'];
$action  = $_GET['action'] ?? '';
$table   = $_GET['table'] ?? '';
$body    = json_decode(file_get_contents('php://input') ?: '{}', true) ?: [];
$hdrKey  = $_SERVER['HTTP_X_ADMIN_KEY'] ?? '';
$isAdmin = $hdrKey !== '' && hash_equals(ADMIN_KEY, $hdrKey);

try {
  $pdo = new PDO('mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=utf8mb4', DB_USER, DB_PASS, [
    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION
  ]);
  foreach ($TABLES as $t) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS `$t` (
      id VARCHAR(64) PRIMARY KEY,
      data LONGTEXT NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) DEFAULT CHARSET=utf8mb4");
  }
} catch (Throwable $e) {
  out(['error' => 'Falha na conexão com o banco'], 500);
}

function need_admin() { global $isAdmin; if (!$isAdmin) out(['error' => 'Não autorizado'], 401); }
function need_table() { global $table, $TABLES; if (!in_array($table, $TABLES, true)) out(['error' => 'Tabela inválida'], 400); }
function rows_of($pdo, $t) {
  $rows = $pdo->query("SELECT data FROM `$t` ORDER BY updated_at DESC LIMIT 5000")->fetchAll(PDO::FETCH_COLUMN);
  return array_map(fn($d) => json_decode($d, true), $rows);
}
function upsert_rows($pdo, $t, $rows) {
  $st = $pdo->prepare("INSERT INTO `$t` (id, data) VALUES (?, ?) ON DUPLICATE KEY UPDATE data = VALUES(data)");
  foreach ($rows as $r) {
    if (empty($r['id'])) continue;
    $st->execute([(string)$r['id'], json_encode($r, JSON_UNESCAPED_UNICODE)]);
  }
}

switch ($action) {
  case 'login':
    if (!hash_equals(ADMIN_KEY, (string)($body['key'] ?? ''))) out(['error' => 'Senha inválida'], 401);
    out(['ok' => true]);

  case 'list':
    need_table();
    if ($table !== 'products') need_admin();
    out(['rows' => rows_of($pdo, $table)]);

  case 'insert':
    need_table();
    if (!in_array($table, ['orders', 'events'], true)) need_admin();
    $row = $body['row'] ?? null;
    if (!is_array($row) || empty($row['id'])) out(['error' => 'Registro inválido'], 400);
    try {
      $pdo->prepare("INSERT INTO `$table` (id, data) VALUES (?, ?)")->execute([(string)$row['id'], json_encode($row, JSON_UNESCAPED_UNICODE)]);
    } catch (PDOException $e) {
      out(['error' => 'duplicate'], 409);
    }
    out(['ok' => true]);

  case 'upsert':
    need_table(); need_admin();
    upsert_rows($pdo, $table, $body['rows'] ?? []);
    out(['ok' => true]);

  case 'delete':
    need_table(); need_admin();
    $pdo->prepare("DELETE FROM `$table` WHERE id = ?")->execute([(string)($body['id'] ?? '')]);
    out(['ok' => true]);

  case 'replace':
    need_table(); need_admin();
    $pdo->beginTransaction();
    $pdo->exec("DELETE FROM `$table`");
    upsert_rows($pdo, $table, $body['rows'] ?? []);
    $pdo->commit();
    out(['ok' => true]);

  case 'coupon':
    $st = $pdo->prepare("SELECT data FROM coupons WHERE id = ?");
    $st->execute([strtoupper(trim((string)($body['code'] ?? '')))]);
    $d = $st->fetchColumn();
    $c = $d ? json_decode($d, true) : null;
    out(['row' => ($c && ($c['active'] ?? true)) ? $c : null]);

  case 'reserve':
    $short = [];
    $pdo->beginTransaction();
    $sel = $pdo->prepare("SELECT data FROM products WHERE id = ? FOR UPDATE");
    $upd = $pdo->prepare("UPDATE products SET data = ? WHERE id = ?");
    foreach (($body['items'] ?? []) as $it) {
      $pid = (string)($it['productId'] ?? '');
      $sel->execute([$pid]);
      $d = $sel->fetchColumn();
      if (!$d) continue;
      $p = json_decode($d, true);
      $q = max(0, (int)($it['qty'] ?? 0));
      if ((int)($p['stock'] ?? 0) < $q) $short[] = $p['name'] ?? $pid;
      $p['stock'] = max(0, (int)($p['stock'] ?? 0) - $q);
      $p['sold']  = (int)($p['sold'] ?? 0) + $q;
      $upd->execute([json_encode($p, JSON_UNESCAPED_UNICODE), $pid]);
    }
    $pdo->commit();
    out(['ok' => true, 'shortages' => $short]);

  default:
    out(['error' => 'Ação inválida'], 400);
}
