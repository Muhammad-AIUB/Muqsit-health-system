// ⚠️ THE ONE DOOR from this PC to the LIVE database (through the SSH tunnel).
//
//   npm run production -- sql prisma/manual-<name>.sql
//   npm run production -- script scripts/rebuild-rx-habits.js --dry-run
//
// It shows the target and what will run, then waits for "<database>:<file>" to
// be typed. Without a keyboard, the same words go in --confirm=<database>:<file>.
// The live address is only in .env.production-tunnel.local (gitignored).
//
// Apply a manual-*.sql to the LOCAL database first (`npx prisma db execute …`),
// then here, BEFORE the release that reads it (docs/rules/db-and-prisma.md).
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { PRODUCTION_ENV_FILE, planProduction } = require('./lib/db-target');
const readEnvFile = require('./lib/env-file');

const serverDir = path.join(__dirname, '..');

async function main() {
  const plan = planProduction(process.argv.slice(2), readEnvFile(PRODUCTION_ENV_FILE));
  const file = path.join(serverDir, plan.file);
  if (!fs.existsSync(file)) throw new Error(`No such file: ${plan.file}`);

  if (plan.kind === 'sql') console.log(`${fs.readFileSync(file, 'utf8').trimEnd()}\n`);
  console.log('*** LIVE DATABASE — real patients ***');
  console.log(`  database : ${plan.target}`);
  console.log(`  ${plan.kind === 'sql' ? 'SQL file' : 'script  '} : ${plan.file} ${plan.args.join(' ')}\n`);

  let answer = plan.confirm;
  if (answer === undefined && process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    answer = await new Promise((done) => {
      rl.on('close', () => done(undefined));
      rl.question(`Type  ${plan.phrase}  to go on: `, done);
    });
    rl.close();
  }
  if ((answer ?? '').trim() !== plan.phrase) {
    throw new Error(`Not confirmed: nothing was run. The words are  ${plan.phrase}`);
  }

  const command =
    plan.kind === 'sql'
      ? [path.join(serverDir, 'node_modules', 'prisma', 'build', 'index.js'), 'db', 'execute', '--file', plan.file, '--schema', 'prisma/schema.prisma']
      : [plan.file, ...plan.args];
  // In the environment, not the command line, where other programs can read it.
  const { status } = spawnSync(process.execPath, command, {
    cwd: serverDir,
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: plan.urls[0], DIRECT_URL: plan.urls[1] },
  });
  process.exitCode = status ?? 1;
  console.log(status === 0 ? `\nDone on ${plan.target}` : `\nFAILED on ${plan.target}: read the error above`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
