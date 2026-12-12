// SPDX-License-Identifier: AGPL-3.0-only

// `axtime import-rm <backup> [--club <short name>] [--dry-run] [--cone-penalty scored|setting]`
// (phase-09 P9.4): bring a club's history over from an RM 2.x backup zip or unzipped backup
// folder. The web app's Import from RM 2 page does the same with a preview first.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.js';
import { migrate } from '../db/migrate.js';
import { clubsRepo } from '../db/repos/clubs.js';
import { DB_FILE_NAME, openDatabase } from '../db/sqlite.js';
import { REASONS } from '../domain/importers/rm/diff.js';
import { createLogger } from '../log.js';
import { createHub } from '../realtime/hub.js';
import { createBackupService } from '../services/backup.js';
import {
  previewRmImport,
  readRmBackupFrom,
  runRmImport,
  targetProblem,
} from '../services/rmImport.js';
import { createTimingService } from '../services/timing.js';
import { VERSION } from '../version.js';
import { portState } from './doctor.js';

/**
 * @param {object} input
 * @param {Record<string, string | undefined>} input.env
 * @param {string} input.cwd
 * @param {string} input.file
 * @param {string} [input.club] Short name of an existing club to import into.
 * @param {boolean} [input.dryRun]
 * @param {string} [input.conePenalty]
 * @param {(text: string) => void} input.out Progress and results.
 * @returns {Promise<{ ok: boolean, message: string }>}
 */
export async function importRm({
  env,
  cwd,
  file,
  club,
  dryRun = false,
  conePenalty = 'scored',
  out,
}) {
  if (conePenalty !== 'scored' && conePenalty !== 'setting') {
    return { ok: false, message: '--cone-penalty must be "scored" or "setting".' };
  }
  const config = loadConfig({ env, cwd });
  const source = path.resolve(cwd, file);
  if (!existsSync(source)) return { ok: false, message: `No such file or folder: ${source}` };
  // The running server keeps events in memory: import through its page, or stop it first.
  if (!dryRun && (await portState(config.host, config.port)) === 'axtime') {
    return {
      ok: false,
      message: `AXti.me is running on port ${config.port}. Stop it first, or use its Import from RM 2 page.`,
    };
  }

  const read = readRmBackupFrom(source);
  if ('problem' in read) return { ok: false, message: read.problem };

  const db = openDatabase(path.join(config.dataDir, DB_FILE_NAME));
  try {
    migrate(db);
    const preview = previewRmImport(db, read.model, read.report);
    out(previewText(preview));

    /** @type {import('../services/rmImport.js').ClubTargets} */
    const targets = {};
    if (club) {
      if (preview.clubs.length !== 1) {
        return { ok: false, message: '--club works only with a backup that holds one club.' };
      }
      const target = clubsRepo(db).getByShortName(club.toLowerCase());
      if (!target) return { ok: false, message: `No club with the short name "${club}".` };
      targets[preview.clubs[0].rmId] = target.id;
      const problem = targetProblem(db, read.model, targets);
      if (problem) return { ok: false, message: problem.message };
    }
    if (dryRun) return { ok: true, message: 'Dry run: nothing was imported.' };

    const backups = createBackupService({
      db,
      dataDir: config.dataDir,
      version: VERSION,
      log: createLogger({ level: 'warn', stdout: null }),
    });
    const before = backups.create('before-import');
    out(`Backup made first: ${path.join(backups.dir, before.name)}`);

    const timing = createTimingService({ db, hub: createHub() });
    const done = runRmImport(
      { db, timing, importsDir: path.join(config.dataDir, 'imports') },
      read.model,
      {
        targets,
        conePenalty,
        readWarnings: read.report.warnings,
        actor: 'axtime import-rm',
      },
    );
    return { ok: true, message: resultText(done, config.dataDir) };
  } finally {
    db.close();
  }
}

/** @param {ReturnType<typeof previewRmImport>} p */
function previewText(p) {
  const lines = [`RM ${p.version || '?'} backup (database ${p.dbVersion || '?'}).`];
  for (const c of p.clubs) {
    lines.push(
      `  ${c.name}: ${c.members} members, ${c.events} events (${c.firstDate ?? '-'} to ${c.lastDate ?? '-'}), ${c.runs} runs.` +
        (c.importedAs
          ? ` Imported before as /c/${c.importedAs.shortName}; importing again updates it.`
          : ''),
    );
    if (c.settledEvents > 0) {
      lines.push(
        `  ${c.settledEvents} events from before ${p.settledBefore} keep the results RM 2 stored.`,
      );
    }
    if (c.conePenaltyEvents > 0) {
      lines.push(
        `  ${c.conePenaltyEvents} events were scored with another cone penalty than their setting (see --cone-penalty).`,
      );
    }
  }
  for (const w of p.warnings) lines.push(`  Note (${w.count}): ${w.message}`);
  return lines.join('\n');
}

/**
 * @param {ReturnType<typeof runRmImport>} r
 * @param {string} dataDir
 */
function resultText(r, dataDir) {
  const lines = [];
  for (const c of r.clubs) {
    const n = (/** @type {string} */ k) =>
      (c.counts[k]?.created ?? 0) + (c.counts[k]?.updated ?? 0);
    lines.push(
      `Imported ${c.name} into /c/${c.shortName}${c.created ? ' (new club)' : ''}: ${n('members')} members, ${n('seasons')} seasons, ${n('events')} events, ${n('participants')} entries, ${n('runs')} runs.`,
    );
  }
  for (const w of r.warnings) lines.push(`Note (${w.count}): ${w.message}`);
  const d = r.diff;
  if (d.settled) lines.push(d.settled);
  if (d.events > 0)
    lines.push(
      `Results compared with RM 2: ${d.eventsMatching} of ${d.events} events match exactly; ${d.changes} results differ.`,
    );
  for (const [reason, count] of Object.entries(d.reasons)) {
    lines.push(`  ${count}: ${REASONS[/** @type {keyof typeof REASONS} */ (reason)] ?? reason}`);
  }
  for (const s of d.standings) lines.push(s.text);
  lines.push(
    `Report: ${path.join(dataDir, 'imports', r.report.html)} (and .csv)`,
    '',
    'Next:',
    "  1. Imported users have no password: give each a temporary one with Reset password on the club's Users page, or `axtime reset-password <user> --club <short name>`.",
    '  2. Read the report and check the events it lists.',
    '  3. Delete the old RM 2 backup files once you are happy: they hold passwords and PINs in a form anyone can read.',
  );
  return lines.join('\n');
}
