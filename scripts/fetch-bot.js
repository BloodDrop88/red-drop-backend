import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Downloads the bot from its own repo into .bot/ and installs it, so the bot can run on the same
// Render instance as the backend (scripts/start-all.js starts it). Part of `npm run build`.
// The bot repo is public; for a private one, set BOT_REPO_URL to a URL that includes an access token.

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, '.bot');
const repo = process.env.BOT_REPO_URL ?? 'https://github.com/BloodDrop88/red-drop-bot.git';
const branch = process.env.BOT_REPO_BRANCH ?? 'main';

function run(command, args) {
    execFileSync(command, args, { cwd: root, stdio: 'inherit' });
}

rmSync(target, { recursive: true, force: true });
console.log(`Downloading the bot (${branch}) into .bot/`);
run('git', ['clone', '--depth', '1', '--branch', branch, repo, target]);
run('npm', ['install', '--prefix', target, '--omit=dev', '--no-audit', '--no-fund']);
