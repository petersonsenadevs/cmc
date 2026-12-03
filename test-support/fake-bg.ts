// cmc — a stand-in for "claude --bg [--name n] [--resume id]" in tests: prints
// what Claude Code 2.1.335 prints, and the folder and arguments it was given to
// FAKE_BG_LOG. FAKE_BG=untrusted answers as for a folder not trusted yet.
// Author: Peterson Sena (r3v3rs3).
import { appendFileSync } from 'node:fs';

const args = process.argv.slice(2);
if (process.env.FAKE_BG_LOG) appendFileSync(process.env.FAKE_BG_LOG, `${JSON.stringify({ cwd: process.cwd(), args, claudecode: process.env.CLAUDECODE ?? null, config: process.env.CLAUDE_CONFIG_DIR ?? null })}\n`);
if (process.env.FAKE_BG === 'untrusted') {
  process.stdout.write(`Workspace not trusted. Run \`claude\` in ${process.cwd()} once and accept the trust prompt, then retry.\n`);
  process.exit(1);
}
const name = args[args.indexOf('--name') + 1] ?? 'session';
process.stdout.write(`Starting background service…\nbackgrounded · 9c8b7a6d · ${name} (idle — send a prompt to start)\n  claude agents             list sessions\n`);
