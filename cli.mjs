#!/usr/bin/env node
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

const CONCURRENCY = 8;

async function getJsonlFiles(dir) {
  const files = [];
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    const tasks = [];
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) tasks.push(getJsonlFiles(full));
      else if (e.name.endsWith('.jsonl')) files.push(full);
    }
    const sub = await Promise.all(tasks);
    for (const s of sub) files.push(...s);
  } catch {}
  return files;
}

async function analyzeFile(filePath) {
  let text;
  try {
    text = await readFile(filePath, 'utf8');
  } catch {
    return null;
  }
  const lines = text.split('\n');
  const tools = [];
  for (const line of lines) {
    if (!line.includes('"tool_use"')) continue;
    try {
      const obj = JSON.parse(line);
      const msg = obj.message || obj;
      const content = msg.content;
      if (!Array.isArray(content)) continue;
      for (const block of content) {
        if (block.type === 'tool_use' && block.name) {
          tools.push(block.name);
        }
      }
    } catch {}
  }
  if (tools.length === 0) return null;
  return tools.slice(-3); // last 3
}

async function main() {
  const args = process.argv.slice(2);
  const jsonMode = args.includes('--json');

  const projectsDir = join(homedir(), '.claude', 'projects');

  const allFiles = await getJsonlFiles(projectsDir);

  const lastToolCount = {};
  const tripleCount = {};
  let sessions = 0;

  let idx = 0;
  async function worker() {
    while (idx < allFiles.length) {
      const file = allFiles[idx++];
      const tools = await analyzeFile(file);
      if (!tools || tools.length === 0) continue;
      sessions++;
      const last = tools[tools.length - 1];
      lastToolCount[last] = (lastToolCount[last] || 0) + 1;
      if (tools.length >= 3) {
        const triple = tools.join('→');
        tripleCount[triple] = (tripleCount[triple] || 0) + 1;
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const sortedLast = Object.entries(lastToolCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);
  const sortedTriple = Object.entries(tripleCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  if (jsonMode) {
    console.log(JSON.stringify({
      sessions,
      lastTool: Object.fromEntries(sortedLast),
      closingTriple: Object.fromEntries(sortedTriple),
    }, null, 2));
    return;
  }

  const bar = (n, max, w = 20) => {
    const filled = Math.round((n / max) * w);
    return '█'.repeat(filled) + '░'.repeat(w - filled);
  };

  console.log('cc-last — Session Closing Pattern');
  console.log('==================================');
  console.log(`Sessions analyzed: ${sessions.toLocaleString()}`);
  console.log();

  console.log('Last Tool Called');
  console.log('----------------');
  const maxLast = sortedLast[0]?.[1] || 1;
  for (const [name, count] of sortedLast) {
    const pct = ((count / sessions) * 100).toFixed(1);
    const b = bar(count, maxLast);
    console.log(`${name.padEnd(18)} ${b} ${count.toLocaleString().padStart(5)}  ${pct}%`);
  }

  console.log();
  console.log('Top Closing Triples (last 3 tools → final)');
  console.log('-------------------------------------------');
  const maxTriple = sortedTriple[0]?.[1] || 1;
  for (const [triple, count] of sortedTriple) {
    const pct = ((count / sessions) * 100).toFixed(1);
    const b = bar(count, maxTriple, 16);
    console.log(`${triple.padEnd(42)} ${b} ${count.toLocaleString().padStart(5)}  ${pct}%`);
  }

  console.log();
  console.log('Compare with cc-first (opening):');
  console.log('  First tool:  Read 38%, Bash 28%, Glob 17%');
  console.log(`  Last tool:   ${sortedLast.slice(0,3).map(([n,c]) => `${n} ${((c/sessions)*100).toFixed(0)}%`).join(', ')}`);
  console.log();
  console.log('→ npx cc-last --json  for raw data');
}

main().catch(e => { console.error(e.message); process.exit(1); });
