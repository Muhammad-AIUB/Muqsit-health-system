// Runs before the development API (nodemon.json, `start:watch`, `start:debug`)
// and stops it when server/.env, or the shell, names any database but a local
// one. Connects to nothing.
//
// It is NOT in main.ts on purpose: the live API on the VPS very probably also
// reads `localhost:5432`, and nothing in this repository tells the two apart
// for certain. A guard there could stop production; production starts with
// `node dist/main` (`start:prod`), which never comes through here.
const { checkDevStart } = require('./lib/db-target');
const readEnvFile = require('./lib/env-file');

const { ok, message } = checkDevStart(process.env, readEnvFile('.env'));
(ok ? console.log : console.error)(`[dev-guard] ${message}`);
process.exit(ok ? 0 : 1);
