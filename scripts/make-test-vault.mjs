// Builds a throwaway Obsidian vault in ./test-vault with this plugin installed and switched on.
import { join } from 'node:path';
import { mkdirSync, copyFileSync, writeFileSync, existsSync } from 'node:fs';
const plug = 'test-vault/.obsidian/plugins/in-note-gantt';
mkdirSync(plug, { recursive: true });
for (const f of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(f, `${plug}/${f}`);
writeFileSync('test-vault/.obsidian/community-plugins.json', '["in-note-gantt"]');
if (!existsSync('test-vault/Sample chart.md')) writeFileSync('test-vault/Sample chart.md', `# Sample chart

Some text above the chart.

\`\`\`gantt
range: 2026-11-30 to 2026-12-13
section: Phase 1
row: Design | #d64651
- Sketch | 2026-12-01 to 2026-12-02 am
- Review | 2026-12-04
row: Build
- Frame | 2026-12-02 pm to 2026-12-08
\`\`\`

Some text below the chart.

\`\`\`gantt
\`\`\`
`);
if (!existsSync('test-vault/Second chart.md')) writeFileSync('test-vault/Second chart.md', `# Second chart

\`\`\`gantt
range: 2026-11-30 to 2026-12-13
section: Site
row: Survey | #00a596
- Walk | 2026-12-03
row: Permits
- Apply | 2026-12-04 to 2026-12-07
\`\`\`
`);
console.log('Test vault ready: ' + join(process.cwd(), 'test-vault'));
