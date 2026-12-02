// Dev only: `node tools/raid-rules.mjs` (nothing to install). Never loaded by the app.
//
// Writes the raid rules row into sql/2026-12-kindlekeep-raids.sql, between
// `-- rules:begin` and `-- rules:end`, from serverRules() in
// js/keep-balance.js, so the server's copy is exactly the app's. Run it after
// any change to BALANCE that serverRules() mirrors; tests/raid-sim.mjs fails
// while the two differ.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serverRules } from '../js/keep-balance.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'sql', '2026-12-kindlekeep-raids.sql');

export function rulesBlock() {
  const json = JSON.stringify(serverRules(), null, 2).replace(/'/g, "''");
  return `-- rules:begin\ninsert into public.game_battle_rules (id, rules) values (1, '${json}'::jsonb)\non conflict (id) do update set rules = excluded.rules, updated_at = now();\n-- rules:end`;
}

/** The rules as the SQL file has them (null when the block is empty). */
export function rulesInSql(text = fs.readFileSync(FILE, 'utf8')) {
  const m = text.replace(/\r\n/g, '\n').match(/-- rules:begin\n[\s\S]*?values \(1, '([\s\S]*?)'::jsonb\)[\s\S]*?-- rules:end/);
  return m ? JSON.parse(m[1].replace(/''/g, "'")) : null;
}

if (process.argv[1] && process.argv[1].endsWith('raid-rules.mjs')) {
  const text = fs.readFileSync(FILE, 'utf8');
  const crlf = text.includes('\r\n');
  const lf = text.replace(/\r\n/g, '\n');
  const next = lf.replace(/-- rules:begin\n[\s\S]*?-- rules:end/, rulesBlock());
  fs.writeFileSync(FILE, crlf ? next.replace(/\n/g, '\r\n') : next);
  console.log(`raid rules v${serverRules().version} written to ${path.relative(ROOT, FILE)}`);
}
