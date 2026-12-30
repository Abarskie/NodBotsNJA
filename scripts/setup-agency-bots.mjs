import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const skillsRoot = path.join(repoRoot, 'src', 'runtime', 'skills');
const dataRoot = path.resolve(repoRoot, process.env.NOD_DATA_ROOT || '.local');
const port = Number(process.env.PORT || 4310);
const baseUrl = `http://localhost:${port}`;
const accessKeyPath = path.join(dataRoot, 'access-key');

if (!fs.existsSync(accessKeyPath)) {
  console.error(`Access key not found at ${accessKeyPath}. Start Nod first with pnpm start.`);
  process.exit(1);
}

const accessKey = fs.readFileSync(accessKeyPath, 'utf8').trim();
const headers = {
  'Content-Type': 'application/json',
  Cookie: `nod-access-${port}=${accessKey}`,
};

const teams = [
  {
    key: 'marketing',
    botName: 'Maya - Marketing',
    label: 'Marketing',
    roleSubtitle: 'Marketing Director — Social media, TikTok, SEO, content & brand growth',
    avatar: 'clay:fox:tangerine',
  },
  {
    key: 'paid-media',
    botName: 'Chloe - Paid Media',
    label: 'Paid Media',
    roleSubtitle: 'Paid Media Lead — Meta/Google ads, PPC, ad creative & ROAS audits',
    avatar: 'clay:crystal:butter',
  },
  {
    key: 'sales',
    botName: 'Marco - Sales',
    label: 'Sales',
    roleSubtitle: 'Sales Director — Outreach, deals, presales, real estate & pipeline',
    avatar: 'clay:dog:mint',
  },
  {
    key: 'design',
    botName: 'Luna - Design',
    label: 'Design',
    roleSubtitle: 'Creative Director — UI/UX, branding, visual storytelling & prompts',
    avatar: 'clay:flower:pink',
  },
  {
    key: 'engineering',
    botName: 'Devon - Engineering',
    label: 'Engineering',
    roleSubtitle: 'Lead Engineer — Full-stack, APIs, DevOps, AI, MCP & architecture',
    avatar: 'clay:owl:sky',
  },
  {
    key: 'product',
    botName: 'Nora - Product',
    label: 'Product',
    roleSubtitle: 'Product Manager — Roadmaps, sprints, user feedback & trend research',
    avatar: 'clay:planet:iris',
  },
  {
    key: 'project-management',
    botName: 'Owen - Project Mgmt',
    label: 'Project Management',
    roleSubtitle: 'Project Manager — Timelines, Jira, meeting notes & studio delivery',
    avatar: 'clay:penguin:sky',
  },
  {
    key: 'strategy-ops',
    botName: 'Arthur - Strategy & Ops',
    label: 'Strategy & Operations',
    roleSubtitle: 'Chief of Staff — Business strategy, ops, workflows, M&A & grants',
    avatar: 'clay:duck:tangerine',
  },
  {
    key: 'finance',
    botName: 'Victor - Finance',
    label: 'Finance',
    roleSubtitle: 'CFO & Finance Lead — Bookkeeping, FP&A, AP, pricing, loans & tax',
    avatar: 'clay:crystal:leaf',
  },
  {
    key: 'legal',
    botName: 'Claire - Legal',
    label: 'Legal & Governance',
    roleSubtitle: 'Legal Counsel — Contract review, legal intake, billing & governance',
    avatar: 'clay:pencil:iris',
  },
  {
    key: 'hr-people',
    botName: 'Sofia - HR & People',
    label: 'HR & People',
    roleSubtitle: 'People & Talent Lead — Recruiting, onboarding, resumes & training',
    avatar: 'clay:heart:pink',
  },
  {
    key: 'support',
    botName: 'Hannah - Support',
    label: 'Customer Success & Support',
    roleSubtitle: 'Customer Success — Support replies, returns, hospitality & reports',
    avatar: 'clay:heart:leaf',
  },
  {
    key: 'testing',
    botName: 'Tess - QA & Testing',
    label: 'QA & Testing',
    roleSubtitle: 'QA Lead — Test automation, API testing, performance & model QA',
    avatar: 'clay:frog:butter',
  },
  {
    key: 'security',
    botName: 'Knox - Security',
    label: 'Security & Privacy',
    roleSubtitle: 'Security Lead — AppSec, cloud security, privacy & FedRAMP audits',
    avatar: 'clay:ghost:ink',
  },
  {
    key: 'research',
    botName: 'Iris - Research',
    label: 'Research & Academic',
    roleSubtitle: 'Research Lead — Synthesis, academic fields, stats & translation',
    avatar: 'clay:owl:iris',
  },
  {
    key: 'game-development',
    botName: 'Kai - Game Dev',
    label: 'Game Development',
    roleSubtitle: 'Game Director — Unity, Unreal, Godot, Blender & game design',
    avatar: 'clay:cat:pink',
  },
  {
    key: 'gis',
    botName: 'Atlas - Maps & GIS',
    label: 'GIS & Mapping',
    roleSubtitle: 'GIS & Mapping Lead — Cartography, drone mapping, BIM & GeoAI',
    avatar: 'clay:planet:mint',
  },
  {
    key: 'healthcare',
    botName: 'Clara - Healthcare',
    label: 'Healthcare',
    roleSubtitle: 'Healthcare Lead — Clinical evidence, medical billing & elder care',
    avatar: 'clay:drop:mint',
  },
  {
    key: 'spatial-computing',
    botName: 'Nova - XR & Spatial',
    label: 'XR & Spatial Computing',
    roleSubtitle: 'Spatial Lead — visionOS, Metal, XR interfaces & immersive apps',
    avatar: 'clay:ball:sky',
  },
];

function readSpecialists(skillName) {
  const skillMdPath = path.join(skillsRoot, skillName, 'SKILL.md');
  const content = fs.readFileSync(skillMdPath, 'utf8');
  const matches = [...content.matchAll(/^- \[([^\]]+)\]\(references\/([^)]+)\):/gm)];
  return matches.map(([, name, refFile]) => ({ name, refFile }));
}

async function api(method, endpoint, body) {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  return { status: res.status, ok: res.ok, data };
}

const createdOrFound = [];
for (const team of teams) {
  const skillName = `agency-${team.key}`;
  const specialists = readSpecialists(skillName);
  const job = team.roleSubtitle.slice(0, 80);
  const header = [
    `You are ${team.botName} — ${team.roleSubtitle}.`,
    `You lead the ${team.label} team (${specialists.length} domain specialists) inside Nod.`,
    `Before answering or executing ${team.label.toLowerCase()} work:`,
    `1. Call skills with { action: "read", name: "${skillName}" } to view your full team roster.`,
    `2. Pick the matching specialist(s) for the request and load their guide with skills { action: "read", name: "${skillName}", file: "references/<file>.md" }.`,
    `3. Follow their specialist workflow, deliverable structure and quality checks.`,
    '',
    'Specialists on your team:',
  ].join('\n');

  const rosterItems = specialists.map((s) => `${s.name} (${s.refFile})`);
  let rosterText = rosterItems.join(', ');
  const maxRosterLen = 1950 - header.length;
  if (rosterText.length > maxRosterLen) {
    rosterText =
      rosterText.slice(0, maxRosterLen - 45).replace(/,\s*[^,]*$/, '') +
      `, ... (read ${skillName} for all ${specialists.length})`;
  }
  const instructions = `${header}\n${rosterText}`.slice(0, 2000);

  const createRes = await api('POST', '/api/bots', {
    name: team.botName,
    avatar: team.avatar,
  });
  if (createRes.status === 409) {
    console.log(`Already exists: ${team.botName}`);
    continue;
  }
  if (!createRes.ok) {
    throw new Error(
      `Failed creating ${team.botName} (${createRes.status}): ${JSON.stringify(createRes.data)}`,
    );
  }
  const botId = createRes.data.id;
  const patchRes = await api('PATCH', `/api/bots/${botId}`, {
    name: team.botName,
    job,
    instructions,
    avatar: team.avatar,
  });
  if (!patchRes.ok) {
    throw new Error(
      `Failed updating ${team.botName} (${patchRes.status}): ${JSON.stringify(patchRes.data)}`,
    );
  }
  const topExamples = specialists
    .slice(0, 5)
    .map((s) => s.name)
    .join(', ');
  createdOrFound.push({
    id: botId,
    botName: team.botName,
    roleSubtitle: team.roleSubtitle,
    count: specialists.length,
    topExamples,
  });
  console.log(`Created ${team.botName} (${specialists.length} specialists) -> ${skillName}`);
}

if (createdOrFound.length > 0 && !process.env.NOD_COMPANY_ID) {
  try {
    const total = createdOrFound.length;
    const sql = ['BEGIN;'];
    for (let i = 0; i < total; i++) {
      const item = createdOrFound[i];
      const offsetSeconds = total - i;
      const greeting = `${item.roleSubtitle} (${item.count} specialists: ${item.topExamples}).`;
      const escapedGreeting = greeting.replace(/'/g, "''");
      sql.push(
        `UPDATE messages SET text = '${escapedGreeting}', created_at = now() - interval '100 seconds' + interval '${offsetSeconds} seconds' WHERE id = (SELECT id FROM messages WHERE bot_id = '${item.id}' AND role = 'assistant' ORDER BY created_at ASC LIMIT 1);`,
      );
      sql.push(
        `UPDATE bots SET created_at = now() - interval '100 seconds' + interval '${offsetSeconds} seconds' WHERE id = '${item.id}';`,
      );
    }
    sql.push('COMMIT;');
    execFileSync(
      'docker',
      ['compose', 'exec', '-T', 'postgres', 'psql', '-U', 'nod', '-d', 'nod'],
      { cwd: repoRoot, input: sql.join('\n'), encoding: 'utf8' },
    );
    await api('PATCH', `/api/bots/${createdOrFound[0].id}`, {
      job: createdOrFound[0].roleSubtitle.slice(0, 80),
    });
  } catch (error) {
    console.warn('Bots created, skipped greeting subtitle update:', error.message);
  }
}

console.log(`Setup complete (${createdOrFound.length} bots created).`);
