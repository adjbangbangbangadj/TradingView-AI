import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepareStandaloneBundle } from './lib/standaloneLayout.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const verifyOnly = process.argv.includes('--verify-only');

try {
  const report = prepareStandaloneBundle({ projectRoot, verifyOnly });
  console.log(
    `[STANDALONE] ${verifyOnly ? 'Verified' : 'Prepared'} bundle cleanly:`,
    JSON.stringify(
      {
        serverJs: path.relative(projectRoot, report.serverJs),
        tauriStageDir: report.tauriStageDir
          ? path.relative(projectRoot, report.tauriStageDir)
          : null,
        staticDir: path.relative(projectRoot, report.staticDir),
        undici: report.undiciPaths.map((p) => path.relative(projectRoot, p)),
        hasPublic: report.hasPublic,
        hasDesktopEntry: report.hasDesktopEntry,
      },
      null,
      2,
    ),
  );
} catch (err) {
  console.error('[STANDALONE] Error:', err instanceof Error ? err.message : String(err));
  process.exit(1);
}
