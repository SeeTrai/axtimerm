// SPDX-License-Identifier: AGPL-3.0-only

// The `axtime` command (phase-08 P8.2). The single executable runs it; from a source checkout
// it is `node server/src/cli.js <command>`. A small hand-written parser (node:util parseArgs):
// the commands are few and fixed.
//
//   axtime [start]                         run the server (the default)
//   axtime doctor                          check this machine; paste the output when asking for help
//   axtime reset-password <user> [--club <short name>]
//   axtime demo [remove]                   add (or remove) the demo club
//   axtime backup [--out <file>] | restore <file>   (P8.5)
//   axtime import-rm <backup> [--club <short name>] [--dry-run] [--cone-penalty scored|setting]  (P9.4)
//   axtime install-service | uninstall-service   start with the computer (P8.3, ADR 004)
//   axtime --version | --help
//
// Options for every command: --data-dir <folder> (or AXTIME_DATA_DIR), and --service, which the
// service installers (P8.3) pass so a service uses the machine-wide data folder.

import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { defaultDataDir } from './dataDir.js';
import { BUILD, VERSION } from './version.js';

export const HELP = `AXti.me RM ${VERSION}: autocross registration, timing and live results.

Usage: axtime [command] [options]

Commands:
  start                    Run AXti.me (what happens with no command).
  doctor                   Check this computer and print a report to paste when asking for help.
  reset-password <user>    Give a user a temporary password (add --club <short name> or
                           --owner when more than one account has that name).
  demo                     Add the demo club: made-up members, a season of events and
                           today's event, to try things out beside your own club.
  demo remove              Remove the demo club again (no other club is touched).
  backup [--out <file>]    Make a backup now (kept in the data folder's backups folder).
  restore <file>           Restore a backup (.axtbak), or a USB live backup (the drive, its
                           AXtime Backup folder or the .db in it). Stop AXti.me first; what
                           is there now is kept as a backup.
  import-rm <backup>       Bring a club's history over from an RM 2.x backup (the zip, or the
                           unzipped folder): members, seasons, events, runs and results.
                           --club <short name> imports into a club you already made;
                           --dry-run only shows what is in the backup. Stop AXti.me first.
                           --cone-penalty setting rescores events whose results used
                           another cone penalty than their setting (default: keep them).
  install-service          Start AXti.me whenever the computer starts (and after a crash).
                           Linux: run with sudo. Windows: run as administrator.
  uninstall-service        Stop that again. Your data stays where it is.

Options:
  --data-dir <folder>      Where the database, settings, logs and uploads live
                           (or set AXTIME_DATA_DIR).
  --service                Use the data folder of the installed service.
  --version                Print the version.
  --help                   Print this help.

The port and the network address are set in axtime.config.json in the data folder.`;

/**
 * @typedef {object} CliIo
 * @property {Record<string, string | undefined>} env
 * @property {string} cwd
 * @property {(text: string) => void} out
 * @property {(text: string) => void} err
 */

/**
 * Runs one command. Resolves to the exit code; `start` resolves once the server is up and leaves
 * it running.
 * @param {string[]} argv Arguments after the program name.
 * @param {CliIo} io
 * @returns {Promise<number>}
 */
export async function runCli(argv, io) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        'data-dir': { type: 'string' },
        service: { type: 'boolean', default: false },
        club: { type: 'string' },
        owner: { type: 'boolean', default: false },
        out: { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        'cone-penalty': { type: 'string' },
        version: { type: 'boolean', short: 'v', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    io.err(`${err instanceof Error ? err.message : String(err)}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command = 'start', ...rest] = positionals;

  if (values.version) {
    io.out(`${VERSION}${BUILD ? ` (${BUILD.commit})` : ''}`);
    return 0;
  }
  if (values.help || command === 'help') {
    io.out(HELP);
    return 0;
  }

  // One place decides the data folder; everything below reads AXTIME_DATA_DIR from `env`.
  const dataDir = path.resolve(
    io.cwd,
    values['data-dir'] ||
      io.env.AXTIME_DATA_DIR ||
      defaultDataDir({
        platform: process.platform,
        env: io.env,
        home: os.homedir(),
        cwd: io.cwd,
        packaged: BUILD !== null,
        // An installed service uses the machine-wide folder, except on macOS, where it is a
        // launchd agent of the signed-in user.
        service: values.service || (command === 'install-service' && process.platform !== 'darwin'),
      }),
  );
  const env = { ...io.env, AXTIME_DATA_DIR: dataDir };

  switch (command) {
    // Not in the help: the USB backup's helper process (usb/writerProcess.js), started by the
    // server. It runs until the server tells it to stop or goes away.
    case 'usb-writer': {
      const { runWriterProcess } = await import('./usb/writer.js');
      runWriterProcess();
      return 0;
    }
    case 'start': {
      if (rest.length > 0) return usage(io, `start takes no arguments`);
      const { main } = await import('./index.js');
      await main({ env, cwd: io.cwd });
      return Number(process.exitCode ?? 0);
    }
    case 'doctor': {
      if (rest.length > 0) return usage(io, 'doctor takes no arguments');
      const { formatReport, runDoctor } = await import('./cli/doctor.js');
      const { checks, failed } = await runDoctor({ env, cwd: io.cwd });
      io.out(formatReport(checks));
      return failed ? 1 : 0;
    }
    case 'reset-password': {
      if (rest.length !== 1) return usage(io, 'reset-password needs one username');
      if (values.owner && values.club !== undefined) {
        return usage(io, 'Use either --owner or --club, not both');
      }
      const { resetPassword } = await import('./cli/resetPassword.js');
      const done = await resetPassword({
        dataDir,
        username: rest[0],
        clubShort: values.club,
        owner: values.owner,
      });
      (done.ok ? io.out : io.err)(done.message);
      return done.ok ? 0 : 1;
    }
    case 'demo': {
      if (rest.length > 1 || (rest.length === 1 && rest[0] !== 'remove')) {
        return usage(io, 'demo takes no arguments, or "remove"');
      }
      const { addDemo, removeDemo } = await import('./cli/demo.js');
      const done = rest[0] === 'remove' ? await removeDemo(dataDir) : await addDemo(dataDir);
      (done.ok ? io.out : io.err)(done.message);
      return done.ok ? 0 : 1;
    }
    case 'backup': {
      if (rest.length > 0) return usage(io, 'backup takes no arguments (use --out <file>)');
      const { backupNow } = await import('./cli/backup.js');
      const done = backupNow({ env, cwd: io.cwd, out: values.out });
      (done.ok ? io.out : io.err)(done.message);
      return done.ok ? 0 : 1;
    }
    case 'restore': {
      if (rest.length !== 1) return usage(io, 'restore needs one backup file');
      const { restoreFile } = await import('./cli/backup.js');
      const done = await restoreFile({ env, cwd: io.cwd, file: rest[0] });
      (done.ok ? io.out : io.err)(done.message);
      return done.ok ? 0 : 1;
    }
    case 'import-rm': {
      if (rest.length !== 1) return usage(io, 'import-rm needs one backup zip or folder');
      const { importRm } = await import('./cli/importRm.js');
      const done = await importRm({
        env,
        cwd: io.cwd,
        file: rest[0],
        club: values.club,
        dryRun: values['dry-run'],
        conePenalty: values['cone-penalty'],
        out: io.out,
      });
      (done.ok ? io.out : io.err)(done.message);
      return done.ok ? 0 : 1;
    }
    case 'install-service':
    case 'uninstall-service': {
      if (rest.length > 0) return usage(io, `${command} takes no arguments`);
      const service = await import('./cli/service.js');
      const machine = service.probeMachine({ env: io.env, home: os.homedir() });
      const refused = service.refusal(machine);
      if (refused) {
        io.err(refused);
        return 1;
      }
      const program = {
        packaged: BUILD !== null,
        path: process.execPath,
        args: BUILD !== null ? [] : [fileURLToPath(import.meta.url)],
      };
      const steps =
        command === 'install-service'
          ? service.planInstall(machine, program, dataDir)
          : service.planUninstall(machine, program);
      const done = service.runSteps(steps, { out: io.out });
      if ('message' in done) {
        io.err(done.message);
        return 1;
      }
      io.out(
        command === 'install-service'
          ? `AXti.me is installed and running. Data folder: ${dataDir}\nCheck it with: axtime doctor${machine.platform === 'darwin' ? '' : ' --service'}`
          : 'AXti.me no longer starts by itself. Your data folder was left as it was.',
      );
      return 0;
    }
    default:
      return usage(io, `Unknown command "${command}".`);
  }
}

/** @param {CliIo} io @param {string} message */
function usage(io, message) {
  io.err(`${message}\n\n${HELP}`);
  return 2;
}

if (import.meta.main) {
  const code = await runCli(process.argv.slice(2), {
    env: process.env,
    cwd: process.cwd(),
    out: (text) => console.log(text),
    err: (text) => console.error(text),
  });
  if (code !== 0) process.exitCode = code;
}
