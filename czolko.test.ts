import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync('index.html', 'utf8');
const scriptMatch = html.match(/<script>([\s\S]*)<\/script>\s*<\/body>/);
assert.ok(scriptMatch, 'Expected inline script block in index.html');
const inlineScript = scriptMatch[1];

test('index.html inline script parses with zero syntax errors', () => {
  assert.doesNotThrow(() => new vm.Script(inlineScript, { filename: 'index.html' }));
});

test('sync constants, CSS GPU offload, and clock-skew removal are present', () => {
  assert.match(inlineScript, /HOST_ACCEPT_TIMEOUT_MS\s*=\s*20000/);
  assert.match(inlineScript, /HOST_TAKEOVER_BASE_MS\s*=\s*25000/);
  assert.match(inlineScript, /GIF_MAX_BYTES\s*=\s*1\.5\s*\*\s*1024\s*\*\s*1024/);
  assert.doesNotMatch(inlineScript, /Date\.now\(\)\s*-\s*\(st\.ts\s*\|\|\s*0\)\s*<\s*28000/);
  assert.match(inlineScript, /waitPeek\(3500\)/);
  assert.match(inlineScript, /probeHostAlive\(cur,\s*2500\)/);
  assert.doesNotMatch(html, /\.orb\s*\{[^}]*filter:\s*blur\(70px\)/);
  assert.match(html, /@media\s*\(max-width:\s*760px\)\s*\{[\s\S]*?backdrop-filter:\s*none/);
  // loopTick must not call renderHeader()
  const loopMatch = inlineScript.match(/function loopTick\(\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(loopMatch, 'loopTick should exist');
  assert.doesNotMatch(loopMatch[1], /renderHeader\(\)/);
});

test('a 1.5 MiB GIF crosses the avatar topic in bounded packets and assembles out of order', () => {
  const limits = inlineScript.match(/const GIF_MAX_BYTES = [\s\S]*?(?=const CODE_MIN)/);
  const transport = inlineScript.match(/function isAvatarDataUrl\(img\) \{[\s\S]*?(?=\/\* ---------- ODBIÓR)/);
  assert.ok(limits && transport);
  const gif = 'data:image/gif;base64,' + 'A'.repeat(2 * 1024 * 1024);
  const profile = { img: gif };
  const messages: { topic: string; payload: string; retain: boolean }[] = [];
  const net = { avatars: { sender: '' }, avatarParts: new Map() };
  let renders = 0;
  const ctx = vm.createContext({
    pid: 'sender',
    profile,
    net,
    rid: () => 'avrevision',
    pub: (topic: string, packet: unknown, retain: boolean) => messages.push({ topic, payload: JSON.stringify(packet), retain }),
    scheduleRender: () => { renders++; }
  });
  const { publishAvatar, receiveAvatar } = vm.runInContext(
    `${limits[0]}\n${transport[0]}\n({ publishAvatar, receiveAvatar });`,
    ctx
  );
  publishAvatar();
  assert.equal(messages.length, 4);
  assert.ok(messages.every(m => m.retain && Buffer.byteLength(m.payload) < 1024 * 1024));

  ctx.pid = 'receiver';
  for (const [i, message] of messages.slice().reverse().entries()) {
    receiveAvatar(message.topic.slice(3), message.payload);
    if (i < messages.length - 1) assert.equal(renders, 0);
  }
  assert.equal(net.avatars.sender, gif);
  assert.equal(renders, 1);
  assert.equal(net.avatarParts.size, 0);
  for (const message of messages) receiveAvatar(message.topic.slice(3), message.payload);
  assert.equal(renders, 1);

  profile.img = 'data:image/gif;base64,AAAA';
  messages.length = 0;
  ctx.pid = 'sender';
  publishAvatar();
  assert.deepEqual(messages, [{ topic: 'av/sender', payload: JSON.stringify({ img: profile.img }), retain: true }]);
  ctx.pid = 'receiver';
  receiveAvatar('sender', messages[0].payload);
  receiveAvatar('sender', '');
  assert.equal(net.avatars.sender, undefined);
  assert.equal(renders, 3);
});

test('QRGen produces ISO/IEC 18004 compliant format bits, matrices, and SVG', () => {
  const qrBlockMatch = inlineScript.match(/const QRGen = \(\(\) => \{[\s\S]*?\n\}\)\(\);/);
  assert.ok(qrBlockMatch, 'QRGen IIFE should exist');
  const ctx = vm.createContext({ Uint8Array, TextEncoder, Array, Math, Infinity, encodeURIComponent, unescape });
  const QRGen = vm.runInContext(`${qrBlockMatch[0]}; QRGen;`, ctx);

  // ISO/IEC 18004 Annex C exact format strings for ECC Level L
  assert.equal(QRGen.formatBits(0), 0x77c4);
  assert.equal(QRGen.formatBits(1), 0x72f3);
  assert.equal(QRGen.formatBits(2), 0x7daa);

  // Short code -> Version 1 (21x21)
  const m1 = QRGen.encodeMatrix('EKIPA');
  assert.equal(m1.length, 21);
  // Top-left finder outer border and center 3x3
  assert.equal(m1[0][0], 1);
  assert.equal(m1[3][3], 1);
  assert.equal(m1[1][1], 0);
  // Dark module at (4*1 + 9, 8) = (13, 8)
  assert.equal(m1[13][8], 1);

  // Typical room URL (~88 bytes) -> Version 5 (37x37)
  const url = 'https://ais-dev-tipck5272s5ocxg2xg6wxh-752473421301.europe-west1.run.app/?room=EKIPA';
  const m5 = QRGen.encodeMatrix(url);
  assert.equal(m5.length, 37);
  assert.equal(m5[4 * 5 + 9][8], 1);

  // Version 6 (2-block Reed-Solomon interleaving, ~120 bytes) -> 41x41
  const longUrl = 'https://example.com/' + 'a'.repeat(95) + '/?room=EKIPA';
  const m6 = QRGen.encodeMatrix(longUrl);
  assert.equal(m6.length, 41);
  assert.equal(m6[4 * 6 + 9][8], 1);

  const svg = QRGen.toSvg(url);
  assert.ok(svg.startsWith('<svg ') && svg.endsWith('</svg>'));
  assert.ok(svg.includes('<path d="M'));
});

test('filterWordsList respects filters and anti-spoiler search privacy', () => {
  const normMatch = inlineScript.match(/const norm = [^;]+;/);
  const filterMatch = inlineScript.match(/function filterWordsList\([\s\S]*?\n\}/);
  assert.ok(normMatch && filterMatch);
  const ctx = vm.createContext({});
  const filterWordsList = vm.runInContext(`${normMatch[0]}\n${filterMatch[0]}\nfilterWordsList;`, ctx);

  const words = [
    { id: 'w1', t: 'Tajny Smok', c: '🎬 Film / Gra', by: 'other', byN: 'Kuba' },
    { id: 'w2', t: 'Robert Makłowicz', c: '😎 Osoba / Ekipa', by: 'me', byN: 'Ja' },
    { id: 'w3', t: 'Shrek', c: '🎬 Film / Gra', by: 'me', byN: 'Ja' }
  ];
  const used = new Set(['w3']);

  assert.equal(filterWordsList(words, used, 'all', '', 'me', false).length, 3);
  assert.equal(filterWordsList(words, used, 'mine', '', 'me', false).length, 2);
  assert.equal(filterWordsList(words, used, 'free', '', 'me', false).length, 2);

  // Anti-spoiler: searching hidden word text must NOT reveal it when spoiler is off
  assert.equal(filterWordsList(words, used, 'all', 'Smok', 'me', false).length, 0);
  // Searching author or category still works
  assert.equal(filterWordsList(words, used, 'all', 'Kuba', 'me', false).length, 1);
  // Searching own word works with diacritics normalized
  assert.equal(filterWordsList(words, used, 'all', 'maklowicz', 'me', false).length, 1);
  // With spoiler ON, hidden word text becomes searchable
  assert.equal(filterWordsList(words, used, 'all', 'Smok', 'me', true).length, 1);
});

test('hostPublishNow drops older state if async CryptoGuard.sign resolves out of order', async () => {
  const pubFnMatch = inlineScript.match(/async function hostPublishNow\(force = false\) \{[\s\S]*?\n\}/);
  assert.ok(pubFnMatch);
  const published: Array<{ v: number }> = [];
  let resolvers: Array<(sig: string) => void> = [];
  const ctx = vm.createContext({
    clearTimeout,
    S: { gen: 'g1', v: 0, ts: 0 },
    net: { pubTimer: null, amHost: true, leaving: false, pubSeq: 0, lastPub: 0 },
    CryptoGuard: {
      pubJwk: { x: 'a', y: 'b' },
      sign: () => new Promise<string>(r => resolvers.push(r))
    },
    pub: (_sub: string, env: { d: string }) => { published.push(JSON.parse(env.d)); },
    scheduleRender: () => {}
  });
  const hostPublishNow = vm.runInContext(`${pubFnMatch[0]}; hostPublishNow;`, ctx);

  const p1 = hostPublishNow(false); // v = 1, seq = 1
  const p2 = hostPublishNow(false); // v = 2, seq = 2
  // Resolve v=2 FIRST, then v=1 SECOND (out of order!)
  resolvers[1]('sig2');
  await p2;
  resolvers[0]('sig1');
  await p1;

  assert.equal(published.length, 1);
  assert.equal(published[0].v, 2);
});

test('room codes support 3–6 alphanumeric characters (A-Z, 0-9)', () => {
  const consts = inlineScript.match(/const CODE_MIN = [\s\S]*?const CODE_REGEX = [^;]+;/);
  const fns = inlineScript.match(/function randCode\(\) \{[\s\S]*?function validateRoomCode\(raw\) \{[\s\S]*?\n\}/);
  assert.ok(consts && fns, 'Expected room code constants and helpers');
  const ctx = vm.createContext({
    rand: (n: number) => Math.floor(Math.random() * n),
    Math
  });
  const api = vm.runInContext(`${consts[0]}\n${fns[0]}\n({ randCode, sanitizeCodeInput, validateRoomCode, CODE_MIN, CODE_MAX, CODE_GEN_LEN });`, ctx);

  assert.equal(api.CODE_MIN, 3);
  assert.equal(api.CODE_MAX, 6);
  assert.equal(api.CODE_GEN_LEN, 5);

  for (let i = 0; i < 40; i++) {
    const c = api.randCode();
    assert.match(c, /^[A-Z0-9]{5}$/, `Generated code ${c} must be 5 alphanumeric chars`);
  }

  assert.equal(api.sanitizeCodeInput('ek-ip a123'), 'EKIPA1');
  assert.equal(api.sanitizeCodeInput('00912'), '00912');

  assert.equal(api.validateRoomCode('48291').ok, true);
  assert.equal(api.validateRoomCode('ekipa').code, 'EKIPA');
  assert.equal(api.validateRoomCode('AB1').ok, true);
  assert.equal(api.validateRoomCode('AB1234').ok, true);
  assert.equal(api.validateRoomCode('12').ok, false);
  assert.equal(api.validateRoomCode('1234567').ok, false);
  assert.equal(api.validateRoomCode('AB!12').ok, false);
  assert.equal(api.validateRoomCode('').ok, false);
});

test('computeScoreFx tracks session deltas and triggers rank-bump-up / rank-bump-down', () => {
  const fnMatch = inlineScript.match(/function computeScoreFx\(\) \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'computeScoreFx should exist');
  const haptics: unknown[] = [];
  const sounds: string[] = [];
  const ctx = vm.createContext({
    Date,
    pid: 'p1',
    S: { players: { p1: { id: 'p1', score: 2 }, p2: { id: 'p2', score: 0 } } },
    net: { sessionBaseScores: {}, prevScores: {}, scoreFx: {}, rankAnim: {} },
    haptic: (pat: unknown) => haptics.push(pat),
    sfx: (name: string) => sounds.push(name)
  });
  const computeScoreFx = vm.runInContext(`${fnMatch[0]}; computeScoreFx;`, ctx);

  // Initial pass records baseline scores without firing animation
  computeScoreFx();
  assert.equal(ctx.net.sessionBaseScores.p1, 2);
  assert.equal(ctx.net.rankAnim.p1, undefined);

  // p1 gains +1 point -> triggers up animation & haptic
  ctx.S.players.p1.score = 3;
  computeScoreFx();
  assert.equal(ctx.net.rankAnim.p1.dir, 'up');
  assert.equal(ctx.net.rankAnim.p1.d, 1);
  assert.equal(ctx.S.players.p1.score - ctx.net.sessionBaseScores.p1, 1);
  assert.equal(haptics.length, 1);

  // p2 gains +2 -> plays point sound for remote gain
  ctx.S.players.p2.score = 2;
  computeScoreFx();
  assert.equal(ctx.net.rankAnim.p2.dir, 'up');
  assert.deepEqual(sounds, ['point']);
});

test('Phone/Computer switcher, ranking visual highlights, and party extras are wired', () => {
  assert.match(html, /data-act="appView"\s+data-v="phone"/);
  assert.match(html, /data-act="appView"\s+data-v="pc"/);
  assert.match(html, /id="mobile-dock"/);
  assert.match(html, /body\.app-phone/);
  assert.match(html, /\.lbrow\.session-up/);
  assert.match(html, /\.lbrow\.rank-bump-up/);
  assert.match(html, /data-act="react"\s+data-e="🔥"/);
  assert.match(html, /data-act="ideaWord"/);
  assert.match(html, /data-act="help"/);
  assert.match(inlineScript, /function applyAppView\(/);
  assert.match(inlineScript, /function spawnReaction\(/);
});

test('computeDiscordGridLayout centers 5 players as 3 top + 2 bottom and scales cleanly', () => {
  const fnMatch = inlineScript.match(/function computeDiscordGridLayout\(count\) \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'computeDiscordGridLayout should exist');
  const ctx = vm.createContext({ Math, Number });
  const computeDiscordGridLayout = vm.runInContext(`${fnMatch[0]}; computeDiscordGridLayout;`, ctx);

  const res = (n: number) => ({ ...computeDiscordGridLayout(n) });
  assert.deepEqual(res(1), { cols: 1, rows: 1 });
  assert.deepEqual(res(2), { cols: 2, rows: 1 });
  assert.deepEqual(res(3), { cols: 3, rows: 1 });
  assert.deepEqual(res(4), { cols: 2, rows: 2 });
  assert.deepEqual(res(5), { cols: 3, rows: 2 });
  assert.deepEqual(res(6), { cols: 3, rows: 2 });
  assert.deepEqual(res(7), { cols: 4, rows: 2 });
  assert.deepEqual(res(9), { cols: 4, rows: 3 });
});

test('shouldBePolitePeer breaks WebRTC offer glare deterministically', () => {
  const politeMatch = inlineScript.match(/function shouldBePolitePeer\([\s\S]*?\n\}/);
  assert.ok(politeMatch);
  const shouldBePolitePeer = vm.runInNewContext(politeMatch[0] + '\nshouldBePolitePeer;');
  assert.equal(shouldBePolitePeer('p_alpha', 'p_beta'), false);
  assert.equal(shouldBePolitePeer('p_beta', 'p_alpha'), true);
});

test('Tryb Discord keeps camera controls and muted video, without microphone UI or capture', () => {
  assert.match(html, /class="mode discord"/);
  assert.match(html, /id="scr-discord"/);
  assert.match(html, /aspect-ratio:\s*16\s*\/\s*9/);
  assert.match(html, /data-act="dcToggleCam"/);
  assert.match(html, /data-act="dcPickCam"/);
  assert.doesNotMatch(html, /dcToggleMic|dc-btn-mic|dc-mic-ic|dcVadLoop|dcStopMic/);
  assert.match(inlineScript, /<video class="dc-video" autoplay playsinline muted>/);
  assert.match(inlineScript, /\$\{net\.base\}\/rtc/);
  assert.match(inlineScript, /stun:stun\.l\.google\.com:19302/);
  assert.match(inlineScript, /t:\s*'cam_off'/);
  assert.match(inlineScript, /function dcStopAllMedia\(/);
  assert.match(inlineScript, /t\.stop\(\)/);
  // Self mirror only on .is-me .dc-video
  assert.match(html, /\.dc-tile\.is-me\s+\.dc-video\s*\{\s*transform:\s*scaleX\(-1\)/);
});

const discordCore = inlineScript.match(/const DC_RTC_CONFIG =[\s\S]*?(?=function renderDiscord\()/);
assert.ok(discordCore);

test('VS keeps the avatar until playback and releases previews without stopping the camera', () => {
  const { dc, dcCastVideo, dcClearCastVideos } = vm.runInNewContext(
    discordCore[0] + '\n({ dc, dcCastVideo, dcClearCastVideos });'
  );
  const classes = new Set<string>();
  const track = { readyState: 'live', muted: false, enabled: true };
  const stream = { getVideoTracks: () => [track] };
  const video = {
    parentElement: { classList: { add: (s: string) => classes.add(s), remove: (s: string) => classes.delete(s) } },
    play: async () => {}, srcObject: null, muted: false, videoWidth: 640, onplaying: () => {}
  };
  dc.castVideos.set('player', video);
  dcCastVideo(video, stream);
  assert.equal(classes.has('on-air'), false);
  assert.equal(video.muted, true);
  const firstFrame = video.onplaying;
  firstFrame();
  assert.ok(classes.has('on-air'));
  track.muted = true;
  dcCastVideo(video, stream);
  assert.equal(video.srcObject, null);
  assert.equal(classes.has('on-air'), false);
  track.muted = false;
  dcCastVideo(video, stream);
  video.onplaying();
  dcClearCastVideos();
  firstFrame();
  assert.equal(classes.has('on-air'), false);
  assert.equal(video.srcObject, null);
  assert.equal(dc.castVideos.size, 0);
  assert.equal(track.readyState, 'live');
});

test('Discord has one action bar and keeps F2F visible in a one-player room', () => {
  const screen = html.match(/<section id="scr-discord"[\s\S]*?<\/section>/)?.[0];
  assert.ok(screen);
  assert.equal((screen.match(/data-act="guessStart"/g) || []).length, 1);
  assert.equal((screen.match(/data-act="nextTurn"/g) || []).length, 1);
  assert.match(screen, /dc-room-tools[\s\S]*?\+ Dodaj hasło[\s\S]*?Przetasuj hasła[\s\S]*?Przetasuj kolejkę/);
  assert.match(screen, /id="dc-shuffle-order"[^>]*hidden/);
  assert.match(screen, /title="Potrzeba min\. 2 graczy"\s*>\s*<button id="dc-f2f"[^>]*disabled>F2F \(VS\)/);
  assert.match(screen, /Zgadł! \(\+1\)/);
  assert.doesNotMatch(screen, /PASS|skipTurn|Losuj gracza|Widok siatki/);
});

type DiscordDraw = { id: string; ids: string[]; winnerId: string; startedAt: number; hostEpoch: number };
type DiscordVs = { active: boolean; p1: string; p2: string };
type DiscordSuccess = { id: string; pid: string; wid: string; word: string; startedAt: number; hostEpoch: number };

test('Discord hides the current viewer’s word and tooltip in every tile layout', () => {
  const word = { t: 'Tajne hasło', c: 'Kategoria' };
  const lookups: string[] = [];
  const dcTileWord = vm.runInNewContext(discordCore[0] + '\ndcTileWord;', {
    wordById: (wid: string) => {
      lookups.push(wid);
      return wid === 'secret' ? word : null;
    }
  });
  const tile = { id: 'guesser', wid: 'secret' };
  assert.deepEqual(structuredClone(dcTileWord(tile, 'guesser')), {
    word: null, text: '??? / Twoje hasło', title: '', waiting: false
  });
  assert.deepEqual(lookups, []);
  assert.deepEqual(structuredClone(dcTileWord(tile, 'other')), {
    word, text: 'Tajne hasło', title: 'Tajne hasło (Kategoria)', waiting: false
  });
  assert.equal(dcTileWord({ ...tile, wid: null }, 'other').waiting, true);
});

test('Discord animates existing tiles between Grid, Spotlight and VS', t => {
  const RM = { matches: false };
  const dcApplyLayout = vm.runInNewContext(discordCore[0] + '\ndcApplyLayout;', { RM });
  const classes = () => {
    const values = new Set<string>();
    return {
      contains: (name: string) => values.has(name),
      toggle: (name: string, on: boolean) => on ? values.add(name) : values.delete(name)
    };
  };
  const grid = { dataset: { spotlight: '' }, classList: classes(), style: { setProperty() {} }, animate() {} };
  const tiles = ['a', 'b', 'c'].map((pid, index) => {
    const classList = classes();
    const cancel = t.mock.fn();
    return {
      dataset: { pid }, classList, cancel, animate: t.mock.fn((_frames: Keyframe[]) => ({ cancel })),
      getBoundingClientRect: () => {
        const spotlight = grid.classList.contains('is-spotlight');
        const selected = classList.contains('is-spotlight-player');
        const vs = grid.classList.contains('is-vs');
        const paired = classList.contains('is-vs-left') || classList.contains('is-vs-right');
        const width = vs ? (paired ? 500 : 0) : (spotlight ? (selected ? 580 : 210) : 330);
        return { width, height: width * 9 / 16, left: spotlight && selected ? 0 : index * 330, top: 0 };
      }
    };
  });
  const dcGrid = { ...grid, children: tiles.slice() };

  dcApplyLayout(dcGrid, 'b', true);
  assert.equal(dcGrid.dataset.spotlight, 'b');
  assert.deepEqual(dcGrid.children, tiles);
  assert.deepEqual(tiles.map(tile => tile.classList.contains('is-spotlight-player')), [false, true, false]);
  assert.equal(tiles[1].animate.mock.callCount(), 1);
  dcApplyLayout(dcGrid, 'b', true);
  assert.equal(tiles[1].animate.mock.callCount(), 1);

  dcApplyLayout(dcGrid, null, true);
  assert.equal(tiles[1].cancel.mock.callCount(), 1);
  assert.equal(tiles[1].animate.mock.callCount(), 2);
  assert.equal(dcGrid.classList.contains('is-spotlight'), false);

  RM.matches = true;
  dcApplyLayout(dcGrid, 'b', true);
  assert.equal(tiles[1].animate.mock.callCount(), 2);
  assert.equal(tiles[1].classList.contains('is-spotlight-player'), true);

  RM.matches = false;
  const vs = { active: true, p1: 'c', p2: 'a' };
  dcApplyLayout(dcGrid, 'b', true, vs);
  assert.equal(dcGrid.classList.contains('is-vs'), true);
  assert.equal(dcGrid.classList.contains('is-spotlight'), false);
  assert.equal(tiles[2].classList.contains('is-vs-left'), true);
  assert.equal(tiles[0].classList.contains('is-vs-right'), true);
  dcApplyLayout(dcGrid, 'b', true);
  assert.deepEqual(dcGrid.children, tiles);
  assert.equal(dcGrid.classList.contains('is-vs'), false);
  assert.equal(tiles[1].classList.contains('is-spotlight-player'), true);
  assert.deepEqual(structuredClone(tiles[1].animate.mock.calls.at(-1)?.arguments[0]), [{ opacity: 0 }, {}]);
});

test('Discord roulette slows down, follows host timestamps and skips a finished draw', () => {
  const S = { ts: 10_045 };
  let monotonic = 100;
  const { dc, dcSyncDraw, discordDrawFrame } = vm.runInNewContext(
    discordCore[0] + '\n({ dc, dcSyncDraw, discordDrawFrame });',
    { S, net: { amHost: false }, performance: { now: () => monotonic } }
  );
  const draw: DiscordDraw = { id: 'draw', ids: ['a', 'b', 'c'], winnerId: 'b', startedAt: 10_000, hostEpoch: 1 };
  assert.equal(dcSyncDraw(draw, 1_000_000), true); // Guest clock is ahead of the Host's clock.
  assert.equal(dc.draw.start, 55);
  monotonic = 200;
  assert.equal(dcSyncDraw(draw, 1_000_100), true);
  assert.equal(dc.draw.start, 55); // An unchanged state cannot restart the effect.
  S.ts = 12_000;
  assert.equal(dcSyncDraw(draw, 1_000_110), false);
  assert.equal(dcSyncDraw({ ...draw, id: 'unseen' }, 1_000_110), false);

  const visited = new Set<string>();
  let previous = 0;
  let duration = 0;
  for (let frame = discordDrawFrame(draw, previous); frame; frame = discordDrawFrame(draw, previous)) {
    visited.add(frame.id);
    assert.ok(frame.nextAt - previous > duration);
    if (frame.nextAt === 2000) assert.notEqual(frame.id, draw.winnerId);
    duration = frame.nextAt - previous;
    previous = frame.nextAt;
  }
  assert.deepEqual(visited, new Set(draw.ids));
  assert.equal(previous, 2000);
  assert.equal(discordDrawFrame({ ...draw, ids: ['b'] }, 0), null);
});

test('Discord camera requests video only, including the fallback for an unavailable device', async () => {
  const requests: Record<string, unknown>[] = [];
  const stream = { getVideoTracks: () => [] };
  const dcToggleCam = vm.runInNewContext(discordCore[0] + '\ndc.active = true; dcToggleCam;', {
    S: null,
    RTCPeerConnection: class {},
    navigator: { mediaDevices: {
      getUserMedia: async (constraints: Record<string, unknown>) => {
        requests.push(structuredClone(constraints));
        if (requests.length === 1) throw { name: 'OverconstrainedError' };
        return stream;
      }
    } },
    document: { querySelector: () => null },
    CSS: { escape: (id: string) => id },
    $: () => null,
    pid: 'me',
    net: { joined: false },
    haptic: () => {},
    toast: () => {}
  });
  await dcToggleCam('missing-camera');
  const caps = {
    width: { ideal: 640, max: 640 },
    height: { ideal: 360, max: 360 },
    frameRate: { ideal: 20, max: 20 }
  };
  assert.deepEqual(requests, [
    { video: { ...caps, deviceId: { exact: 'missing-camera' } }, audio: false },
    { video: caps, audio: false }
  ]);
});

test('Discord restarts ICE after 2 seconds and keeps the existing peer and video stream', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const audioTrack = { kind: 'audio' };
  const videoTrack = { kind: 'video', readyState: 'live' };
  const audio = { receiver: { track: audioTrack }, direction: 'recvonly' };
  const video = { receiver: { track: videoTrack }, direction: 'recvonly' };
  const videoEl = { srcObject: null, play: t.mock.fn(async () => {}) };
  const messages: { t: string }[] = [];
  class Peer {
    iceConnectionState = 'new';
    signalingState = 'stable';
    remoteDescription: { type: RTCSdpType } | null = null;
    localDescription: { type: RTCSdpType } | null = null;
    restarts = 0;
    restartIce() { this.restarts++; }
    close() { this.iceConnectionState = 'closed'; }
    getTransceivers() { return [audio, video]; }
    async setRemoteDescription(desc: RTCSessionDescription) {
      this.remoteDescription = desc;
      this.signalingState = 'have-remote-offer';
    }
    async setLocalDescription() {
      this.localDescription = { type: this.signalingState === 'have-remote-offer' ? 'answer' : 'offer' };
      this.signalingState = this.localDescription.type === 'answer' ? 'stable' : 'have-local-offer';
    }
  }
  const net = { joined: true, connected: true };
  const { dc, dcEnsurePc, dcClosePeer, dcHandleRtc, dcScheduleIceRestart } = vm.runInNewContext(
    discordCore[0] + '\n({ dc, dcEnsurePc, dcClosePeer, dcHandleRtc, dcScheduleIceRestart });',
    {
      RTCPeerConnection: Peer,
      RTCSessionDescription: class { constructor(desc: object) { Object.assign(this, desc); } },
      MediaStream: class {
        tracks: object[];
        constructor(tracks: object[]) { this.tracks = tracks; }
        getVideoTracks() { return this.tracks; }
      },
      setTimeout, clearTimeout, net, S: { gen: 'room' }, pid: 'me',
      document: { querySelector: () => ({
        querySelector: (selector: string) => selector === 'video.dc-video' ? videoEl : null,
        classList: { toggle: () => {} }
      }) },
      CSS: { escape: (id: string) => id },
      pub: (_topic: string, message: { t: string }) => messages.push(message)
    }
  );
  dc.active = true;
  const entry = dcEnsurePc('peer');
  const { pc } = entry;
  const setIceState = (state: string) => {
    pc.iceConnectionState = state;
    pc.oniceconnectionstatechange();
  };
  await dcHandleRtc({ t: 'offer', from: 'peer', to: 'me', sdp: { type: 'offer' } });
  assert.equal(audio.direction, 'inactive');
  assert.equal(video.direction, 'recvonly');
  assert.equal(messages.at(-1)?.t, 'answer');

  pc.ontrack({ track: audioTrack });
  assert.equal(dc.remoteStreams.peer, undefined);
  pc.ontrack({ track: videoTrack, streams: [{ tracks: [videoTrack, audioTrack] }] });
  const stream = dc.remoteStreams.peer;
  assert.deepEqual(Array.from(stream.tracks), [videoTrack]);
  assert.equal(videoEl.srcObject, stream);

  setIceState('disconnected');
  t.mock.timers.tick(1000);
  setIceState('failed');
  t.mock.timers.tick(999);
  assert.equal(pc.restarts, 0);
  t.mock.timers.tick(1);
  assert.equal(pc.restarts, 1);
  await pc.onnegotiationneeded();
  assert.equal(messages.at(-1)?.t, 'offer');
  dc.camOn = true;
  dc.localCamStream = stream;
  await dcHandleRtc({ t: 'hello', from: 'peer', cam: true });
  assert.equal(dcEnsurePc('peer'), entry);
  assert.equal(dc.remoteStreams.peer, stream);
  assert.equal(videoEl.srcObject, stream);
  assert.equal(videoEl.play.mock.callCount(), 1);
  const track = stream.getVideoTracks()[0];
  track.muted = true;
  track.onmute();
  assert.equal(videoEl.srcObject, null);
  track.muted = false;
  track.onunmute();
  assert.equal(videoEl.srcObject, stream);
  dcScheduleIceRestart('peer', entry);
  t.mock.timers.tick(2000);
  assert.equal(pc.restarts, 1);

  setIceState('connected');
  setIceState('disconnected');
  t.mock.timers.tick(1000);
  setIceState('completed');
  t.mock.timers.tick(2000);
  assert.equal(pc.restarts, 1);

  setIceState('failed');
  net.connected = false;
  t.mock.timers.tick(2000);
  assert.equal(pc.restarts, 1);
  net.connected = true;
  dcScheduleIceRestart('peer', entry);
  t.mock.timers.tick(2000);
  assert.equal(pc.restarts, 2);

  setIceState('connected');
  setIceState('disconnected');
  dcClosePeer('peer');
  t.mock.timers.tick(2000);
  assert.equal(pc.restarts, 2);
  assert.equal(pc.iceConnectionState, 'closed');
  assert.equal(dc.pcs.peer, undefined);
});

test('two-step start screen validation and Online/Local Lobby panel logic work cleanly', () => {
  const nickMatch = inlineScript.match(/function validateNickInput\(raw\) \{[\s\S]*?\n\}/);
  const lobbyMatch = inlineScript.match(/function computeLobbyModePanelState\(lobbyCat, liveState\) \{[\s\S]*?\n\}/);
  assert.ok(nickMatch && lobbyMatch, 'Expected validateNickInput and computeLobbyModePanelState');
  const ctx = vm.createContext({ String, Boolean });
  const api = vm.runInContext(`${nickMatch[0]}\n${lobbyMatch[0]}\n({ validateNickInput, computeLobbyModePanelState });`, ctx);

  // Nick validation (min 2 chars, whitespace normalized, max 14 chars)
  assert.equal(api.validateNickInput('').ok, false);
  assert.equal(api.validateNickInput(' A ').ok, false);
  assert.equal(api.validateNickInput('  Kuba  ').ok, true);
  assert.equal(api.validateNickInput('  Kuba  ').nick, 'Kuba');
  assert.equal(api.validateNickInput('BardzoDlugiNickGracza').nick.length, 14);

  // Online vs Local Lobby panels + cross-tab active banner action
  const onIdle = { ...api.computeLobbyModePanelState('online', { on: false }) };
  assert.deepEqual(onIdle, {
    cat: 'online',
    showOnlinePanel: true,
    showLocalPanel: false,
    onlineHasLive: false,
    localHasLive: false,
    bannerAction: 'joinLive'
  });

  // Viewing Local tab while Discord (Online) game is active -> banner still joins Discord
  const localWithDiscord = { ...api.computeLobbyModePanelState('local', { on: true, variant: 'discord' }) };
  assert.equal(localWithDiscord.showLocalPanel, true);
  assert.equal(localWithDiscord.showOnlinePanel, false);
  assert.equal(localWithDiscord.onlineHasLive, true);
  assert.equal(localWithDiscord.localHasLive, false);
  assert.equal(localWithDiscord.bannerAction, 'joinDiscord');

  // Viewing Online tab while Ekipa Live (Local) game is active -> banner joins Live
  const onlineWithLive = { ...api.computeLobbyModePanelState('online', { on: true, variant: 'live' }) };
  assert.equal(onlineWithLive.showOnlinePanel, true);
  assert.equal(onlineWithLive.localHasLive, true);
  assert.equal(onlineWithLive.bannerAction, 'joinLive');

  // HTML wiring check for two-step start & Online/Local Lobby tabs
  assert.match(html, /id="start-step-1"/);
  assert.match(html, /id="start-step-2"/);
  assert.match(html, /id="invite-room-chip"/);
  assert.match(html, /data-act="startNext"/);
  assert.match(html, /data-act="startBack"/);
  assert.match(html, /id="lcat-online"/);
  assert.match(html, /id="lcat-local"/);
  assert.match(html, /id="lpanel-online"/);
  assert.match(html, /id="lpanel-local"/);
});

test('room invites accept mixed-case parameters and generate a clean absolute URL', () => {
  const constants = inlineScript.match(/const CODE_MIN = [\s\S]*?const CODE_REGEX = [^;]+;/);
  const helpers = inlineScript.match(/function validateRoomCode\(raw\) \{[\s\S]*?(?=function validateNickInput)/);
  assert.ok(constants && helpers);
  const { buildInviteLink, readInviteRoom } = vm.runInNewContext(
    `${constants[0]}\n${helpers[0]}\n({ buildInviteLink, readInviteRoom });`,
    { URL }
  );
  assert.equal(readInviteRoom(new URLSearchParams('ROOM=ek1pa')).code, 'EK1PA');
  assert.equal(readInviteRoom(new URLSearchParams('Room=KOD01')).ok, true);
  assert.equal(readInviteRoom(new URLSearchParams('room=XX')).ok, false);
  assert.equal(readInviteRoom(new URLSearchParams('room=')).ok, false);
  assert.equal(readInviteRoom(new URLSearchParams('other=EKIPA')), null);

  const link = buildInviteLink('https://example.com/Czolko/?Room=OLD&debug=1#lobby', 'EK1PA');
  assert.equal(link, 'https://example.com/Czolko/?room=EK1PA');
  assert.equal(readInviteRoom(new URL(link).searchParams).code, 'EK1PA');
  assert.equal(buildInviteLink('file:///index.html', 'EK1PA'), '');
});

test('submitting the profile joins the invite room directly or goes to step two', () => {
  const submit = inlineScript.match(/function submitStartProfile\(\) \{[\s\S]*?\n\}/);
  assert.ok(submit);
  const ui = { inviteCode: 'EK1PA' };
  const net = { busy: false };
  const events: unknown[][] = [];
  let validNick = false;
  const submitStartProfile = vm.runInNewContext(`${submit[0]}\nsubmitStartProfile;`, {
    ui,
    net,
    $: (selector: string) => selector,
    readNick: () => validNick,
    flashBtn: (selector: string, accepted: boolean) => events.push(['flash', selector, accepted]),
    enterRoom: (mode: string, code: string) => events.push([mode, code]),
    setStartStep: (step: number) => events.push(['step', step])
  });
  submitStartProfile();
  assert.deepEqual(events.splice(0), [['flash', '#btn-step-next', false]]);
  validNick = true;
  submitStartProfile();
  assert.deepEqual(events.splice(0), [['join', 'EK1PA']]);
  net.busy = true;
  submitStartProfile();
  assert.deepEqual(events, []);
  net.busy = false;
  ui.inviteCode = '';
  submitStartProfile();
  assert.deepEqual(events, [['step', 2]]);
});

test('new rooms enable turn order and the Live grid follows the next available turns', () => {
  const state = inlineScript.match(/function newState\(code\) \{[\s\S]*?\n\}/);
  const upcoming = inlineScript.match(/function orderUpcomingLivePlayers\([\s\S]*?\n\}/);
  assert.ok(state && upcoming);
  const { newState, orderUpcomingLivePlayers } = vm.runInNewContext(
    `${state[0]}\n${upcoming[0]}\n({ newState, orderUpcomingLivePlayers });`,
    {
      APP_ID: 'czolko_1_0_2',
      pid: 'me',
      rid: () => 'game',
      CryptoGuard: {},
      emptyLiveState: () => ({})
    }
  );
  assert.equal(newState('EKIPA').rules.liveRandomOrder, true);

  const players = [
    { id: 'later', on: true }, { id: 'offline', on: false },
    { id: 'next', on: true }, { id: 'outside', on: true }
  ];
  const queue = ['offline', 'next', 'later', 'me'];
  const sorted = orderUpcomingLivePlayers(players, queue, 3);
  assert.deepEqual(Array.from(sorted, (p: { id: string }) => p.id), ['next', 'later', 'offline', 'outside']);
  assert.deepEqual(players.map(p => p.id), ['later', 'offline', 'next', 'outside']);
  assert.deepEqual(queue, ['offline', 'next', 'later', 'me']);
});

test('Ekipa Live keeps the current speaker first and the other cards in upcoming turn order', () => {
  const fn = inlineScript.match(/function orderUpcomingLivePlayers\([\s\S]*?\n\}/);
  assert.ok(fn);
  const orderPlayers = vm.runInNewContext(fn[0] + '\norderUpcomingLivePlayers;');
  const players = ['c', 'a', 'd', 'b'].map(id => ({ id, on: id !== 'd' }));
  const queue = ['a', 'b', 'c', 'd'];
  const sorted = (turn: number) => Array.from(orderPlayers(players, queue, turn), (p: { id: string }) => p.id);
  assert.deepEqual(sorted(1), ['b', 'c', 'a', 'd']);
  assert.deepEqual(sorted(2), ['c', 'a', 'b', 'd']);
  assert.deepEqual(players.map(p => p.id), ['c', 'a', 'd', 'b']);
});

test('action confirmation arms once, expires after three seconds and switches to the clicked action', () => {
  const duration = inlineScript.match(/const ACTION_CONFIRM_MS = \d+;/);
  const fn = inlineScript.match(/function stepActionConfirmation\([\s\S]*?\n\}/);
  assert.ok(duration && fn);
  const step = vm.runInNewContext(duration[0] + '\n' + fn[0] + '\nstepActionConfirmation;');
  const state = { key: null as string | null, exp: 0 };
  assert.equal(step(state, 'pass', 1000), false);
  assert.deepEqual(state, { key: 'pass', exp: 4000 });
  assert.equal(step(state, 'pass', 3999), true);
  assert.deepEqual(state, { key: null, exp: 0 });

  assert.equal(step(state, 'pass', 5000), false);
  assert.equal(step(state, 'pass', 8001), false);
  assert.deepEqual(state, { key: 'pass', exp: 11001 });
  assert.equal(step(state, 'ok', 8100), false);
  assert.deepEqual(state, { key: 'ok', exp: 11100 });
  assert.equal(step(state, null, 8200), false);
  assert.deepEqual(state, { key: null, exp: 0 });
});

function liveGuessFixture(variant = 'live', now = Date.now) {
  const player = (id: string, on = true, mode = 'live', wid: string | null = null) =>
    ({ id, on, mode, wid, nick: id, av: '😎', score: 0, ok: 0, pass: 0 });
  const guesser = player('guesser', true, 'live', 'secret');
  const players = {
    guesser, host: player('host', true, 'lobby'), first: player('first'), second: player('second'),
    offline: player('offline', false)
  };
  const S = {
    gen: 'room', hostId: 'host', hostEpoch: 1, ts: now(), players,
    rules: { noOwn: true, passMinus: true, liveRandomOrder: false },
    dcVs: null as DiscordVs | null,
    discordRound: undefined as number | undefined,
    words: [{ id: 'secret', t: 'Tajne', by: 'host' }, { id: 'new', t: 'Nowe', by: 'host' }],
    hist: [] as { r: string; pid: string; w: string }[], used: ['secret'],
    live: {
      on: true, variant, started: 1000, base: {}, order: ['guesser', 'offline', 'first', 'second'], turnIdx: 0,
      settings: { randomOrder: true },
      discordDraw: undefined as DiscordDraw | undefined,
      discordSuccess: undefined as DiscordSuccess | null | undefined,
      guessing: null as null | { pid: string; wid: string; startedAt: number; votes: Record<string, string> },
      lastGuessMiss: undefined as undefined | { nick: string; startedAt: number }
    }
  };
  const functions = ['hostApply', 'reconcileLiveGuess', 'countLiveGuessVotes', 'record', 'drawFor',
    'advanceTurnToOnline', 'advanceDiscordTurn', 'removeFromTurnOrder', 'ensureTurnOrderIntegrity', 'checkLiveEmpty', 'emptyLiveState',
    'hostEndLive', 'hostStartLive', 'discordGuesserId', 'discordDrawInProgress', 'discordRoomToolsLocked',
    'discordVsPair', 'discordVsStarter', 'discordActiveGuesser', 'startLiveGuess', 'hostAcceptDiscordGuess',
    'hostResumeDiscordSuccess', 'shuffleArray'];
  const body = functions.map(name => {
    const match = inlineScript.match(new RegExp(`^function ${name}\\([\\s\\S]*?^\\}`, 'm'));
    assert.ok(match, name);
    return match[0];
  }).join('\n');
  const timers: { run: () => void; delay: number }[] = [];
  const { hostApply, hostEndLive, hostStartLive, discordGuesserId, hostResumeDiscordSuccess } = vm.runInNewContext(discordCore[0] + '\n' + body +
    '\n({ hostApply, hostEndLive, hostStartLive, discordGuesserId, hostResumeDiscordSuccess });', {
    S, pid: 'host', Date: { now }, net: { amHost: true, playerTokens: {}, lastSeen: {}, lastGuessStart: 0 }, ui: {},
    setTimeout: (run: () => void, delay: number) => timers.push({ run, delay }),
    checkRateLimit: () => true, hostOnly: () => true, markDirty: () => {}, hostPublish: () => {},
    rand: () => 0, rid: () => 'draw-' + now(), fillMissing: () => {}, toast: () => {}, showRoundIntro: () => {},
    wordById: (wid: string) => S.words.find(w => w.id === wid),
    freeWord: (p: typeof guesser) => { S.used = S.used.filter(id => id !== p.wid); p.wid = null; }
  });
  const send = (t: string, from: string, fields = {}) => hostApply({ t, from, gen: S.gen, ...fields });
  const start = () => {
    send('guessStart', 'guesser', { wid: 'secret' });
    assert.ok(S.live.guessing);
    return S.live.guessing.startedAt;
  };
  const vote = (from: string, value: string, startedAt: number) => send('guessVote', from, { vote: value, startedAt });
  return { S, guesser, players, send, start, vote, hostEndLive, hostStartLive, discordGuesserId, timers, hostResumeDiscordSuccess };
}

test('Live advances once when player and host finish the same turn', () => {
  const { S, send } = liveGuessFixture();
  const action = { round: S.live.started, target: 'guesser' };
  send('nextTurn', 'guesser', action);
  const current = () => S.live.order[S.live.turnIdx];
  assert.equal(current(), 'first');
  send('nextTurn', 'host', action);
  send('nextTurn', 'host', { round: action.round - 1, target: 'first' });
  assert.equal(current(), 'first');
});

test('Ekipa Live rejects PASS and SIADŁO for another player even from the Host', () => {
  for (const result of ['pass', 'ok']) {
    const { S, guesser, players, send } = liveGuessFixture();
    Object.assign(S.rules, { peerJudge: true });
    players.host.mode = 'live';
    const action = { target: guesser.id, wid: 'secret', r: result };
    send('res', 'first', action);
    send('res', 'host', action);
    assert.equal(guesser.score, 0);
    assert.equal(guesser.wid, 'secret');
    assert.equal(S.hist.length, 0);

    send('res', guesser.id, action);
    assert.equal(guesser.score, result === 'ok' ? 1 : -1);
    assert.equal(guesser.wid, 'new');
    assert.equal(S.hist[0].r, result);
  }
});

test('Discord shuffles once at startup, skips offline players and cycles without another draw', () => {
  let now = 10_000;
  const { S, hostStartLive, send } = liveGuessFixture('discord', () => now);
  hostStartLive('discord');
  const order = Array.from(S.live.order);
  const draw = S.live.discordDraw;
  assert.equal(S.live.settings.randomOrder, true);
  assert.deepEqual(order, ['host', 'first', 'second', 'guesser']);
  assert.deepEqual(Array.from(draw!.ids), order);
  assert.equal(draw!.winnerId, 'host');
  send('nextTurn', 'host', { round: S.live.started, target: 'host' });
  assert.equal(S.live.order[S.live.turnIdx], 'host');

  now += 2000;
  send('nextTurn', 'first', { round: S.live.started, target: 'host' });
  assert.equal(S.live.order[S.live.turnIdx], 'host');
  for (const [current, next] of [['host', 'first'], ['first', 'second'], ['second', 'guesser'], ['guesser', 'host']]) {
    const action = { round: S.live.started, target: current };
    send('nextTurn', current, action);
    send('nextTurn', 'host', action);
    assert.equal(S.live.order[S.live.turnIdx], next);
  }
  assert.equal(S.live.discordDraw, draw);
  assert.deepEqual(Array.from(S.live.order).filter(id => id !== 'offline'), order);
});

test('Discord Host confirms once, reveals the old word for 2.5 seconds and then deals a new word and advances the queue', () => {
  let now = 10_000;
  const { S, guesser, send, timers } = liveGuessFixture('discord', () => now);
  const correct = { target: 'guesser', round: S.live.started, wid: 'secret' };
  send('dcCorrect', 'host', { ...correct, round: 1 });
  send('dcCorrect', 'host', { ...correct, wid: 'stale' });
  send('dcCorrect', 'guesser', correct);
  send('res', 'guesser', { ...correct, r: 'ok' });
  assert.equal(guesser.score, 0);

  send('dcVsStart', 'guesser', { round: correct.round, p1: 'guesser', p2: 'first' });
  send('dcCorrect', 'host', correct);
  send('dcCorrect', 'host', correct);
  send('nextTurn', 'host', { round: S.live.started, target: 'guesser' });
  assert.equal(guesser.score, 1);
  assert.equal(guesser.wid, 'secret');
  assert.equal(S.dcVs, null);
  assert.equal(S.hist.length, 1);
  assert.equal(S.live.discordSuccess?.word, 'Tajne');
  assert.equal(S.live.discordDraw, undefined);
  assert.deepEqual(timers.map(timer => timer.delay), [2500]);

  now += 2500;
  timers[0].run();
  timers[0].run();
  assert.equal(S.live.discordSuccess, null);
  assert.equal(guesser.wid, 'new');
  assert.equal(guesser.score, 1);
  assert.equal(S.live.order[S.live.turnIdx], 'first');
  assert.equal(S.live.discordDraw, undefined);
});

test('Discord keeps the next player in place if the previous guesser leaves during intermission', () => {
  let now = 10_000;
  const { S, send, timers } = liveGuessFixture('discord', () => now);
  send('dcCorrect', 'host', { target: 'guesser', round: S.live.started, wid: 'secret' });
  send('exit', 'guesser');
  assert.equal(S.live.order[S.live.turnIdx], 'first');
  now += 2500;
  timers[0].run();
  assert.equal(S.live.order[S.live.turnIdx], 'first');
});

test('Discord peer votes require a majority and a resumed Host completes the same result once', () => {
  let now = 10_000;
  const { S, guesser, players, send, vote, timers, hostResumeDiscordSuccess } = liveGuessFixture('discord', () => now);
  players.host.mode = 'live';
  send('dcCorrect', 'first', { target: 'guesser', round: S.live.started, wid: 'secret' });
  send('dcCorrect', 'first', { target: 'guesser', round: S.live.started, wid: 'secret' });
  assert.equal(guesser.score, 0);
  assert.ok(S.live.guessing);
  const at = S.live.guessing.startedAt;
  vote('offline', 'ok', at);
  assert.equal(guesser.score, 0);
  vote('second', 'ok', at);
  assert.equal(guesser.score, 1);
  assert.equal(S.live.guessing, null);

  S.hostEpoch++;
  S.ts = now + 800;
  now = 2000;
  hostResumeDiscordSuccess();
  assert.deepEqual(timers.map(timer => timer.delay), [2500, 1700]);
  timers[0].run();
  assert.ok(S.live.discordSuccess);
  now += 1700;
  timers[1].run();
  assert.equal(S.live.discordSuccess, null);
  assert.equal(guesser.score, 1);
  assert.equal(guesser.wid, 'new');
});

test('only the Host can reshuffle the Discord queue and the current player keeps their turn', () => {
  const { S, players, send } = liveGuessFixture('discord');
  const before = Array.from(S.live.order);
  send('dcReshuffleOrder', 'first');
  assert.deepEqual(Array.from(S.live.order), before);

  const newcomer = { ...players.first, id: 'newcomer', mode: 'lobby' };
  Object.assign(S.players, { newcomer });
  send('enter', newcomer.id, { mode: 'live' });
  assert.equal(S.live.order.at(-1), newcomer.id);
  const afterJoin = Array.from(S.live.order);
  send('dcReshuffleOrder', 'host');
  assert.notDeepEqual(Array.from(S.live.order), afterJoin);
  assert.deepEqual(new Set(S.live.order), new Set(afterJoin));
  assert.equal(S.live.order[S.live.turnIdx], 'guesser');
  assert.equal(S.live.discordDraw, undefined);

  const local = liveGuessFixture();
  const localOrder = local.S.live.order;
  local.send('dcReshuffleOrder', 'host');
  assert.equal(local.S.live.order, localOrder);
});

test('reshuffling Discord words deals a fresh set without changing the queue or scores', () => {
  const { S, players, send } = liveGuessFixture('discord');
  S.words.push({ id: 'extra', t: 'Zapas', by: 'host' }, { id: 'offline-word', t: 'Offline', by: 'host' });
  players.offline.wid = 'offline-word';
  Object.assign(players.guesser, { last: players.guesser.wid });
  const order = S.live.order;
  send('dcShuffleWords', 'offline');
  assert.equal(players.guesser.wid, 'secret');
  send('dcShuffleWords', 'first');
  assert.equal(players.guesser.wid, 'new');
  assert.equal(players.offline.wid, 'offline-word');
  const dealt = [players.guesser.wid, players.first.wid, players.second.wid];
  assert.ok(dealt.every(Boolean));
  assert.equal(new Set(dealt).size, 3);
  assert.equal(S.live.order, order);
  assert.equal(S.hist.length, 0);
});

test('Discord helper draw excludes the guesser, offline players and lobby', () => {
  const { S, send } = liveGuessFixture('discord');
  send('dcVsStart', 'host', { p1: 'guesser', random: true, round: S.live.started });
  const { vsIntro } = S.live as typeof S.live & { vsIntro: DiscordDraw };
  assert.deepEqual(Array.from(vsIntro.ids), ['first', 'second']);
  assert.equal(vsIntro.winnerId, S.dcVs?.p2);
  assert.equal(vsIntro.hostEpoch, S.hostEpoch);
  assert.equal(S.live.turnIdx, 0);
});

test('Discord F2F is available to online players and the next turn closes it', () => {
  const { S, send } = liveGuessFixture('discord');
  const pair = { p1: 'guesser', p2: 'first', round: S.live.started };
  send('dcVsStart', 'offline', pair);
  send('dcVsStart', 'guesser', { ...pair, p2: 'offline' });
  send('dcVsStart', 'guesser', { ...pair, p2: 'guesser' });
  send('dcVsStart', 'host', { ...pair, p1: 'host' });
  send('dcVsStart', 'host', { ...pair, round: 1 });
  assert.equal(S.dcVs, null);

  send('dcVsStart', 'second', pair);
  assert.deepEqual(structuredClone(S.dcVs), { active: true, p1: 'guesser', p2: 'first' });
  send('dcVsStart', 'host', { ...pair, p2: 'second' });
  send('dcVsEnd', 'second', pair);
  send('dcVsEnd', 'host', { ...pair, p2: 'second' });
  assert.deepEqual(structuredClone(S.dcVs), { active: true, p1: 'guesser', p2: 'first' });
  assert.equal(S.live.order[S.live.turnIdx], 'guesser');
  send('dcVsEnd', 'first', pair);
  assert.equal(S.dcVs, null);
  send('dcVsStart', 'guesser', pair);
  send('nextTurn', 'guesser', { round: pair.round, target: pair.p1 });
  assert.equal(S.dcVs, null);
  assert.equal(S.live.order[S.live.turnIdx], 'first');
});

test('Discord VS clears when someone leaves or the round ends', () => {
  const { S, send, hostEndLive } = liveGuessFixture('discord');
  const pair = { p1: 'guesser', p2: 'first', round: S.live.started };
  send('dcVsStart', 'host', pair);
  assert.ok(S.dcVs);
  send('exit', 'first');
  assert.equal(S.dcVs, null);
  send('dcVsStart', 'host', { ...pair, p2: 'second' });
  assert.ok(S.dcVs);
  hostEndLive();
  assert.equal(S.dcVs, null);

  const local = liveGuessFixture();
  local.send('dcVsStart', 'host', { ...pair, round: local.S.live.started });
  assert.equal(local.S.dcVs, null);

  const idle = liveGuessFixture('discord');
  idle.players.host.mode = 'live';
  idle.S.live.settings.randomOrder = false;
  idle.send('dcVsStart', 'host', { p1: 'host', p2: 'first', round: idle.S.live.started });
  assert.deepEqual(structuredClone(idle.S.dcVs), { active: true, p1: 'host', p2: 'first' });
});

test('Discord round numbers count sessions started in the same room', () => {
  const { S, hostStartLive, hostEndLive } = liveGuessFixture();
  hostStartLive('discord');
  assert.equal(S.discordRound, 1);
  hostEndLive();
  hostStartLive('live');
  assert.equal(S.discordRound, 1);
  hostEndLive();
  hostStartLive('discord');
  assert.equal(S.discordRound, 2);

  const legacy = liveGuessFixture('discord');
  legacy.hostEndLive();
  legacy.hostStartLive('discord');
  assert.equal(legacy.S.discordRound, 2);
});

test('guessStart accepts a Live player with a word and protects an active guess', () => {
  const { S, send, start } = liveGuessFixture();
  send('guessStart', 'host');
  send('guessStart', 'first');
  send('guessStart', 'guesser', { wid: 'stale' });
  assert.equal(S.live.guessing, null);
  const startedAt = start();
  send('guessStart', 'guesser');
  send('res', 'guesser', { target: 'guesser', wid: 'secret', r: 'ok' });
  assert.equal(S.live.guessing?.startedAt, startedAt);
  assert.equal(S.live.guessing?.wid, 'secret');
  assert.equal(S.hist.length, 0);
});

test('guessVote requires a majority of online Live peers and awards a correct guess once', () => {
  const { S, guesser, start, vote } = liveGuessFixture();
  const at = start();
  vote('guesser', 'ok', at);
  vote('host', 'ok', at);
  vote('offline', 'ok', at);
  vote('first', 'ok', at - 1);
  assert.deepEqual(Object.keys(S.live.guessing!.votes), []);
  vote('first', 'ok', at);
  vote('first', 'ok', at);
  vote('second', 'no', at);
  assert.ok(S.live.guessing);
  assert.equal(guesser.score, 0);
  vote('second', 'ok', at);
  vote('first', 'ok', at);
  assert.equal(S.live.guessing, null);
  assert.equal(guesser.score, 1);
  assert.equal(guesser.wid, 'new');
  assert.equal(S.hist.length, 1);
  assert.equal(S.hist[0].r, 'ok');
  assert.equal(S.hist[0].w, 'Tajne');
  assert.equal(S.live.order[S.live.turnIdx], 'first');
});

test('a majority rejection keeps the word and score and advances the turn', () => {
  const { S, guesser, start, vote } = liveGuessFixture();
  const at = start();
  vote('first', 'no', at);
  assert.ok(S.live.guessing);
  vote('second', 'no', at);
  assert.equal(S.live.guessing, null);
  assert.equal(guesser.wid, 'secret');
  assert.equal(guesser.score, 0);
  assert.equal(guesser.pass, 0);
  assert.equal(S.hist.length, 0);
  assert.equal(S.live.lastGuessMiss?.startedAt, at);
  assert.equal(S.live.order[S.live.turnIdx], 'first');
});

test('guessCancel works for the guesser and host and stale actions cannot cancel a later guess', () => {
  const { S, send, start, hostEndLive } = liveGuessFixture();
  const at = start();
  send('guessCancel', 'first', { startedAt: at });
  assert.ok(S.live.guessing);
  send('guessCancel', 'guesser', { startedAt: at });
  assert.equal(S.live.guessing, null);
  const next = start();
  send('guessCancel', 'host', { startedAt: at });
  assert.ok(S.live.guessing);
  send('guessCancel', 'host', { startedAt: next });
  assert.equal(S.live.guessing, null);
  start();
  hostEndLive();
  assert.equal(S.live.guessing, null);
});

test('an active guess clears when the player leaves or loses their word', () => {
  const left = liveGuessFixture();
  left.start();
  left.send('exit', 'guesser');
  assert.equal(left.S.live.guessing, null);
  const lost = liveGuessFixture();
  lost.start();
  lost.guesser.wid = null;
  lost.send('guessVote', 'first', { vote: 'ok', startedAt: lost.S.live.guessing!.startedAt });
  assert.equal(lost.S.live.guessing, null);
  assert.equal(lost.S.hist.length, 0);
});

test('copy invite link writes only the URL, including in the clipboard fallback', async () => {
  const helpers = inlineScript.match(/function buildInviteLink\(href, code\) \{[\s\S]*?\n\}/);
  const invite = inlineScript.match(/^  invite\(\) \{[\s\S]*?^  \},/m);
  assert.ok(helpers && invite);
  const linkButton = { onclick: async () => {} };
  const writes: string[] = [];
  const fallbackWrites: string[] = [];
  const navigator = { clipboard: { writeText: async (value: string) => { writes.push(value); } } };
  const action = vm.runInNewContext(`${helpers[0]}\n({ ${invite[0]} }).invite;`, {
    URL,
    net: { code: 'EK1PA' },
    location: { href: 'https://example.com/game/?old=value#fragment' },
    navigator,
    APP_NAME: 'Czółko',
    QRGen: { toSvg: () => '' },
    validateRoomCode: (code: string) => ({ ok: true, code }),
    modal: () => {},
    esc: (value: string) => value,
    $: (selector: string) => selector === '#inv-copy-link' ? linkButton : selector === '#inv-share' ? null : {},
    copyTextFallback: (value: string) => { fallbackWrites.push(value); return true; },
    flashBtn: () => {},
    toast: () => {}
  });
  action();
  await linkButton.onclick();
  assert.deepEqual(writes, ['https://example.com/game/?room=EK1PA']);
  assert.deepEqual(fallbackWrites, []);

  navigator.clipboard.writeText = async () => { throw new Error('Clipboard unavailable'); };
  await linkButton.onclick();
  assert.deepEqual(fallbackWrites, ['https://example.com/game/?room=EK1PA']);
});


test('Discord drops late camera permission after leaving a round', async () => {
  let stopped = 0;
  const stream = { getTracks: () => [{ stop: () => stopped++ }] };
  const api = vm.runInNewContext(discordCore[0] + '\ndc.active = true; ({dc, dcToggleCam, dcStopCam});', {
    RTCPeerConnection: class {},
    navigator: { mediaDevices: { getUserMedia: async () => stream } },
    document: { querySelector: () => null }, CSS: { escape: String }, $: () => null, pid: 'me'
  });
  const result = api.dcToggleCam();
  api.dcStopCam(false);
  api.dc.active = false;
  await result;
  assert.equal(stopped, 1);
  assert.equal(api.dc.camOn, false);
  assert.equal(api.dc.localCamStream, null);
});

test('Discord invitations omit local addresses and strip unrelated URL parameters', () => {
  const limits = inlineScript.match(/const CODE_MIN = [\s\S]*?const CODE_REGEX = [^;]+;/)![0];
  const functions = inlineScript.match(/function validateRoomCode\(raw\)[\s\S]*?(?=function validateNickInput)/)![0];
  const invite = vm.runInNewContext(limits + '\n' + functions + '\ndiscordInviteText;', { URL });
  const msg = invite('https://game.example/play/?foo=bar#hash', 'abc', 'mqtt');
  assert.equal(msg.split('\n').at(-1), 'https://game.example/play/?room=ABC');
  assert.equal(invite('https://game.example/', 'abc', 'local'), '');
  assert.equal(invite('https://game.example/', '!', 'mqtt'), '');
  for (const url of ['http://localhost:3000/', 'http://127.0.0.1/', 'file:///index.html']) {
    assert.doesNotMatch(invite(url, 'abc', 'mqtt'), /:\/\//);
    assert.match(invite(url, 'abc', 'mqtt'), /ABC/);
  }
});

test('Szkolny vibe contains 15 unique words, and custom entries use the same normalization', () => {
  const defs = inlineScript.match(/const CATS = [\s\S]*?const norm = .*?;\n/)![0];
  const split = inlineScript.match(/function splitPool\(raw\) \{[\s\S]*?\n\}/)![0];
  const { PACK, norm, splitPool } = vm.runInNewContext(defs + split + '\n({ PACK, norm, splitPool });');
  assert.equal(PACK.length, 15);
  assert.equal(new Set(PACK.map((w: {t:string}) => norm(w.t))).size, 15);
  assert.deepEqual(Array.from(splitPool('Kawa, Kot;  mój  pies\n, x')), ['Kawa','Kot','mój pies']);
});

test('Czółko waits three seconds, checks the current word and counts each answer once', () => {
  let time = 3900;
  const { send, S, guesser } = liveGuessFixture('fh', () => time);
  Object.assign(guesser, { fhShow: 3000, fhTurn: 1, last: 'secret' });
  const result = { round: 1000, wid: 'secret', turn: 1, r: 'ok' };
  send('fh', 'guesser', result);
  assert.equal(S.hist.length, 0);
  time = 4000;
  send('fh', 'guesser', { ...result, round: 999 });
  send('fh', 'guesser', { ...result, wid: 'new' });
  send('res', 'guesser', { ...result, target: 'guesser' });
  assert.equal(S.hist.length, 0);
  send('fh', 'guesser', result);
  assert.equal(guesser.score, 1);
  assert.equal(guesser.wid, 'new');
  assert.equal(Reflect.get(guesser, 'fhShow'), 6000);
  time = 6999;
  const next = { ...result, wid: 'new', turn: 2, r: 'pass' };
  send('fh', 'guesser', next);
  assert.equal(S.hist.length, 1);
  time++;
  send('fh', 'guesser', next);
  send('fh', 'guesser', next);
  assert.equal(S.hist.length, 2);
  assert.equal(guesser.score, 0);
  assert.equal(guesser.pass, 1);
  send('fh', 'guesser', result);
  assert.equal(S.hist.length, 2);
});

test('Czółko answers cannot modify a Live or Discord room', () => {
  for (const variant of ['live','discord']) {
    const { send, S } = liveGuessFixture(variant);
    send('fh','guesser',{round:1000, wid:'secret', r:'ok'});
    assert.equal(S.hist.length, 0);
  }
});

test('Small custom pools deal distinct allowed cards to everyone', () => {
  const code = inlineScript.match(/function drawFor\([\s\S]*?(?=function record\()/)![0];
  const S = {
    rules: { noOwn: true }, used: [], live: { variant: 'live' },
    words: [{id:'only',by:'b'}, {id:'other',by:'a'}, {id:'last',by:'a'}],
    players: ['c','b','a'].map(id=>({id,mode:'live',wid:null as string|null}))
  };
  vm.runInNewContext(code + '\nfillMissing();', { S, rand:()=>0 });
  assert.equal(new Set(S.players.map(p=>p.wid)).size, 3);
  assert.equal(S.players[2].wid, 'only');
  for (const p of S.players) assert.ok(p.wid && S.words.find(w=>w.id===p.wid)?.by!==p.id);
});

test('The round clock uses measured delay and skips slow or out-of-order replies', () => {
  const code = inlineScript.match(/function sampleRoomClock\([\s\S]*?\n\}/)![0];
  const sample = vm.runInNewContext(code + '\nsampleRoomClock;');
  const best = sample(null, 5000, 100, 140);
  assert.equal(best.hostTime, 5020);
  assert.equal(sample(best, 10000, 200, 400), best);
  assert.equal(sample(best, 20000, 500, 300), best);
  assert.equal(sample(best, 20000, 500, 5000), best);
  assert.equal(sample(best, 50000, 30000, 30100).hostTime, 50050);
});
