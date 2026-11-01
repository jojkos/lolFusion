// Checks today's League of Legends Mythic Shop and alerts when a watched skin is in it.
// Data from itemshop.gg (https://itemshop.gg/league-of-legends), free API, no key needed.
//
// Env:
//   WATCH_SKINS        comma-separated skin names (defaults below)
//   NTFY_TOPIC         optional, push notification via https://ntfy.sh/<topic>
//   GITHUB_TOKEN       optional, with GITHUB_REPOSITORY opens one issue per skin and rotation
//   DRY_RUN=1          only print what would be sent

const DEFAULT_SKINS = [
  'Prestige Magma Chamber Veigar',
  'Prestige Winterblessed Mel',
];

const SHOP_URL = 'https://itemshop.gg/api/v1/shop/league-of-legends';
const ISSUE_LABEL = 'mythic-shop';

const watched = (process.env.WATCH_SKINS || DEFAULT_SKINS.join(','))
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const dryRun = process.env.DRY_RUN === '1';

const normalize = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
const day = (iso) => (iso ? iso.slice(0, 10) : '?');

async function getShop() {
  const res = await fetch(SHOP_URL, { headers: { 'User-Agent': 'loldl-mythic-shop-watch' } });
  if (!res.ok) throw new Error(`Shop API returned ${res.status}`);
  const { data } = await res.json();
  return data;
}

function findMatches(shop) {
  const targets = new Set(watched.map(normalize));
  const matches = [];
  for (const section of shop.sections) {
    if (!/mythic/i.test(section.title)) continue;
    for (const item of section.items) {
      if (!targets.has(normalize(item.name))) continue;
      // A skin can sit in two sections at once (featured and biweekly), report it once.
      if (matches.some((m) => m.name === item.name && m.upcoming === section.upcoming)) continue;
      matches.push({
        name: item.name,
        section: section.title,
        upcoming: section.upcoming,
        price: item.price?.amount != null ? `${item.price.amount} ${item.price.currency}` : item.price?.label,
        from: item.availability?.from,
        until: item.availability?.until,
        image: item.images?.card,
      });
    }
  }
  return matches;
}

function describe(m) {
  const when = m.upcoming ? `coming soon (from ${day(m.from)})` : `available until ${day(m.until)}`;
  return `${m.name} is in the ${m.section}, ${when}, for ${m.price ?? '?'}.`;
}

async function sendNtfy(m) {
  const topic = process.env.NTFY_TOPIC;
  if (!topic) return;
  const res = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
    method: 'POST',
    body: describe(m),
    headers: {
      Title: m.upcoming ? `Coming to Mythic Shop: ${m.name}` : `In Mythic Shop: ${m.name}`,
      Tags: 'sparkles',
      Click: 'https://itemshop.gg/league-of-legends',
      ...(m.image ? { Attach: m.image } : {}),
    },
  });
  if (!res.ok) throw new Error(`ntfy returned ${res.status}`);
}

async function github(path, options = {}) {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
    },
  });
  if (!res.ok) throw new Error(`GitHub ${options.method || 'GET'} ${path} returned ${res.status}: ${await res.text()}`);
  return res.json();
}

// Returns false when this skin and rotation were already reported, so each rotation alerts once.
async function openIssue(m) {
  const title = m.upcoming
    ? `Mythic Shop: ${m.name} (coming ${day(m.from)})`
    : `Mythic Shop: ${m.name} (until ${day(m.until)})`;
  const existing = await github(`/issues?labels=${ISSUE_LABEL}&state=all&per_page=100`);
  if (existing.some((issue) => issue.title === title)) return false;

  const owner = process.env.GITHUB_REPOSITORY_OWNER;
  const body = [
    describe(m),
    '',
    m.image ? `![${m.name}](${m.image})\n` : '',
    'Buy it in the client under Loot > Mythic Shop.',
    '',
    owner ? `@${owner}` : '',
    '',
    '_Data from [itemshop.gg](https://itemshop.gg/league-of-legends)._',
  ].join('\n');
  await github('/issues', { method: 'POST', body: JSON.stringify({ title, body, labels: [ISSUE_LABEL] }) });
  return true;
}

async function main() {
  const shop = await getShop();
  console.log(`Shop date ${shop.shopDate}, updated ${shop.updatedAt}${shop.stale ? ' (stale)' : ''}`);
  console.log(`Watching: ${watched.join(', ')}`);

  const matches = findMatches(shop);
  if (matches.length === 0) {
    console.log('None of the watched skins are in the Mythic Shop.');
    return;
  }

  for (const m of matches) {
    console.log(`MATCH: ${describe(m)}`);
    if (dryRun) continue;
    // Without GitHub there is nothing to dedupe against, so ntfy fires on every run.
    const isNew = process.env.GITHUB_TOKEN ? await openIssue(m) : true;
    if (!isNew) {
      console.log('  already reported for this rotation');
      continue;
    }
    await sendNtfy(m);
    console.log('  alert sent');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
