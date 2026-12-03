// cmc — a stand-in for "claude attach <id>" in tests: notes that it showed the
// session, then waits until it is killed (a switch) or told to leave (the person
// pressed Ctrl+Z): a file "<dir>/leave-<id>" appears. Author: Peterson Sena (r3v3rs3).
import { appendFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.env.FAKE_ATTACH_DIR ?? '.';
const [command, id] = process.argv.slice(2);
if (command !== 'attach' || id === undefined) process.exit(2);
appendFileSync(join(dir, 'shown.log'), `${id} ${process.pid}\n`);
setInterval(() => {
  if (existsSync(join(dir, `leave-${id}`))) process.exit(0);
}, 50);
