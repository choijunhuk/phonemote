import { avatarOf, nextAvatar } from '../../avatars.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { ArcadeScene, type Seat } from './arcade.js';
import type { Portraits } from './brawl/hud.js';
import { ROSTER } from './brawl/roster.js';
import { FIGHTER_KEYS, type FighterKey } from './brawl/types.js';
import { createPartyBot, thinkParty, type PartyBot } from './party/bot.js';
import { GAMES_INFO, PartyHud, type Line } from './party/hud.js';
import { createParty, leave, skipIntro, stepParty } from './party/rules.js';
import {
  GAME_KEYS,
  SEATS,
  TICK_HZ,
  type PartyConfig,
  type PartyEvent,
  type PartyInput,
  type PartyMode,
  type PartyState,
  type Runner,
} from './party/types.js';
import type { PartyView, Player } from './party/view/index.js';
import { TableAudio, type Sound } from './table/audio.js';
import { TableHud, type CardInfo } from './table/hud.js';

/**
 * Desk Party: up to ten toys on a biscuit tin, a handful of short games and a
 * podium. The rules live in party/; this scene seats people, hands the rules
 * their buttons and turns what comes back into picture, sound and phones.
 */

/** The CPUs are spread between these, so some are easy to beat and some not. */
const CPU_LEVELS = [0.35, 0.85] as const;
/** The bot that minds the seat of a phone that dropped out. */
const STANDIN_LEVEL = 0.2;
/** Ticks from everybody ready to the first game, and between CPUs dropping in. */
const COUNTDOWN = 3 * TICK_HZ;
const DROP_EVERY = 12;
/** Ticks a held stick waits before it moves again. */
const REPEAT = 16;
/** Results ignore buttons at first: people are still hammering jump. */
const RESULTS_LOCK = 1.5 * TICK_HZ;
/** Seconds the winner is seen cheering before the table covers it. */
const TABLE_AFTER = 0.8;

type Screen = 'loading' | 'select' | 'play' | 'results';

export class Party extends ArcadeScene {
  private screen: Screen = 'loading';
  private view: PartyView | null = null;
  private hud: TableHud | null = null;
  private board: PartyHud | null = null;
  private audio: TableAudio | null = null;
  private state: PartyState | null = null;
  private seats = new Map<number, Seat>();
  private bots = new Map<number, PartyBot>();
  private readonly gone = new Set<number>();
  private readonly ready = new Set<number>();
  private readonly stuck = new Map<number, { x: number; y: number; wait: number }>();
  private readonly heard = new Map<Sound, number>();
  private countdown = 0;
  private cpus = 0;
  private practice = 0;
  private ticks = 0;
  private since = 0;

  constructor() {
    super('party');
  }

  private get rulesMode(): PartyMode {
    return this.mode === 'versus' || this.mode === 'solo' ? this.mode : 'practice';
  }

  /** The people at the toys on the select screen, lowest slot first. */
  private people(): number[] {
    const ids = session.presentPlayers.map((player) => player.id);
    return ids.slice(0, this.rulesMode === 'solo' ? 1 : SEATS);
  }

  protected override async boot(layer: HTMLElement): Promise<void> {
    this.screen = 'loading';
    this.state = null;
    this.seats = new Map();
    this.bots = new Map();
    this.gone.clear();
    this.ready.clear();
    this.stuck.clear();
    this.heard.clear();
    this.countdown = 0;
    this.cpus = 0;
    this.practice = 0;
    this.ticks = 0;
    this.since = 0;

    const stage = document.createElement('div');
    const top = document.createElement('div');
    stage.className = top.className = 'arcade-pane';
    layer.append(stage, top);
    const hud = new TableHud(top, '책상 파티');
    this.hud = hud;
    this.board = new PartyHud(hud.box);
    this.audio = new TableAudio();
    hud.progress(0);

    const { PartyView: View } = await import('./party/view/index.js');
    if (this.hud !== hud) return;
    const view = new View(stage);
    this.view = view;
    await view.load((done) => hud.progress(done));
    if (this.view !== view) return;
    hud.progress(null);
    this.toSelect();
  }

  // ---- select -------------------------------------------------------------

  private toSelect(): void {
    this.screen = 'select';
    this.state = null;
    this.ready.clear();
    this.stuck.clear();
    this.countdown = 0;
    this.cpus = 0;
    this.since = 0;
    this.audio?.music('lobby');
    this.hud?.banner(null);
    this.hud?.showCards([], {});
    this.board?.clear();
  }

  protected override onRoster(): void {
    for (const player of session.players) if (!player.present) this.letGo(player.id);
    if (this.screen === 'select') return;
    // Remembered here and at once: the next phone may take the seat on any screen.
    const known = new Set(session.players.map((player) => player.id));
    for (const { id, cpu } of this.state?.runners ?? []) if (!cpu && !known.has(id)) this.gone.add(id);
    this.seats = this.seatMap(this.state?.runners ?? []);
  }

  private seatMap(slots: ReadonlyArray<{ readonly id: number; readonly cpu: boolean }>): Map<number, Seat> {
    return new Map(this.seatsOf(slots).map((seat) => [seat.id, seat]));
  }

  /** Who the CPUs are: the toys nobody picked, then round again. */
  private cpuSlots(people: readonly number[], count: number): Array<{ id: number; key: FighterKey; cpu: true }> {
    const taken = new Set(people.map(avatarOf));
    const free = FIGHTER_KEYS.filter((key) => !taken.has(key));
    const keys = [...free, ...FIGHTER_KEYS];
    return Array.from({ length: count }, (_, i) => ({ id: 101 + i, key: keys[i]!, cpu: true as const }));
  }

  private tickSelect(): void {
    const people = this.people();
    for (const id of this.ready) if (!people.includes(id)) this.ready.delete(id);
    if (people.length === 0) {
      this.countdown = this.cpus = 0;
      this.hud?.hint('휴대폰을 연결하면 시작한다');
      this.returnToLobbyAfter(60);
      return;
    }
    const practice = this.rulesMode === 'practice';
    for (const id of people) {
      const pad = this.pad(id);
      const last = this.stuck.get(id) ?? { x: 0, y: 0, wait: 0 };
      // Up is positive on the pad, as in the brawl.
      const x = Math.abs(pad.x) > 0.55 ? Math.sign(pad.x) : 0;
      const y = Math.abs(pad.y) > 0.55 ? Math.sign(pad.y) : 0;
      last.wait -= 1;
      if (x !== 0 && !this.ready.has(id) && (x !== last.x || last.wait <= 0)) {
        nextAvatar(id, x as 1 | -1, session.players.map((player) => player.id));
        last.wait = REPEAT;
        this.audio?.play('move');
      }
      if (practice && y !== 0 && x === 0 && y !== last.y) {
        this.practice = (this.practice - y + GAME_KEYS.length) % GAME_KEYS.length;
        this.audio?.play('move');
      }
      last.x = x;
      last.y = y;
      this.stuck.set(id, last);
      if ((pad.pressed.has('A') || pad.pressed.has('TRIGGER')) && !this.ready.has(id)) {
        this.ready.add(id);
        this.audio?.play('pick');
        this.buzz(id, [30]);
      } else if (pad.pressed.has('B') && this.ready.delete(id)) {
        this.audio?.play('move');
      }
    }

    const alone = this.rulesMode === 'versus' && people.length < 2;
    const go = !alone && people.every((id) => this.ready.has(id));
    this.hud?.hint(
      alone
        ? '다 같이는 두 명부터. 휴대폰을 한 대 더 연결하자'
        : `스틱 좌우로 장난감 고르기 · A 준비 · B 취소${practice ? ' · 위아래로 게임 고르기' : ''}`,
    );
    if (!go) {
      this.countdown = this.cpus = 0;
      return;
    }
    const seconds = Math.ceil((COUNTDOWN - this.countdown) / TICK_HZ);
    if (this.countdown % TICK_HZ === 0 && seconds > 0) {
      this.hud?.call(String(seconds), 'sun');
      this.audio?.play('tick');
    }
    this.countdown += 1;
    const empty = SEATS - people.length;
    if (this.countdown % DROP_EVERY === 0 && this.cpus < empty) {
      this.cpus += 1;
      this.audio?.play('pop');
    }
    if (this.countdown >= COUNTDOWN) this.start(people);
  }

  private start(people: readonly number[]): void {
    const seed = Math.floor(Math.random() * 0x7fffffff);
    const entrants = [
      ...people.map((id) => ({ id, key: avatarOf(id), cpu: false })),
      ...this.cpuSlots(people, SEATS - people.length),
    ];
    const config: PartyConfig = {
      mode: this.rulesMode,
      seed,
      entrants,
      ...(this.rulesMode === 'practice' ? { only: GAME_KEYS[this.practice]! } : {}),
    };
    this.state = createParty(config);
    this.screen = 'play';
    this.since = 0;
    this.gone.clear();
    const cpus = entrants.filter((entrant) => entrant.cpu);
    this.bots = new Map(
      entrants.map(({ id, cpu }) => {
        const at = cpu ? cpus.findIndex((other) => other.id === id) / Math.max(1, cpus.length - 1) : 0;
        const level = cpu ? CPU_LEVELS[0] + (CPU_LEVELS[1] - CPU_LEVELS[0]) * at : STANDIN_LEVEL;
        return [id, createPartyBot(id, seed ^ id, level)];
      }),
    );
    this.seats = this.seatMap(this.state.runners);
    this.view?.setPlayers(this.playersOf(this.state.runners));
    this.hud?.hint(null);
    this.audio?.music('party');
  }

  private playersOf(slots: ReadonlyArray<{ readonly id: number; readonly key: FighterKey; readonly cpu: boolean }>): Player[] {
    return slots.map(({ id, key, cpu }) => ({
      id, key, cpu,
      color: this.seats.get(id)?.color ?? '#c8d3e6',
      label: cpu ? 'CPU' : `P${id}`,
    }));
  }

  // ---- play ---------------------------------------------------------------

  protected tick(): void {
    this.ticks += 1;
    if (this.screen === 'select') this.tickSelect();
    else if (this.screen === 'play') this.tickPlay();
    else if (this.screen === 'results') this.tickResults();
  }

  private inputOf(id: number): PartyInput {
    const pad = this.pad(id);
    return {
      x: pad.x,
      // Stick up is away from the camera.
      z: -pad.y,
      jump: pad.pressed.has('A'),
      push: pad.pressed.has('B') || pad.pressed.has('TRIGGER') || pad.swing !== null,
    };
  }

  private tickPlay(): void {
    const { state, view } = this;
    if (!state || !view) return;
    for (const id of this.gone) leave(state, id);
    const people = state.runners.filter((runner) => !runner.cpu);
    if (people.length === 0 && session.presentPlayers.length > 0) {
      // Everybody who was playing left, and whoever is here now is waiting for a match.
      this.toSelect();
      return;
    }
    if (people.every((runner) => !this.seats.get(runner.id)?.present)) {
      this.hud?.hint('연결을 기다리는 중');
      this.returnToLobbyAfter(30);
      return;
    }
    this.hud?.hint(null);

    if (state.phase === 'intro' && people.some((runner) => this.pad(runner.id).pressed.has('A'))) skipIntro(state);

    const inputs = new Map<number, PartyInput>();
    for (const runner of state.runners) {
      const seat = this.seats.get(runner.id);
      if (!runner.cpu && seat && this.drives(seat)) {
        inputs.set(runner.id, this.inputOf(runner.id));
        continue;
      }
      let bot = this.bots.get(runner.id);
      if (!bot) {
        bot = createPartyBot(runner.id, state.seed ^ runner.id, STANDIN_LEVEL);
        this.bots.set(runner.id, bot);
      }
      inputs.set(runner.id, thinkParty(bot, state));
    }
    const before = state.phase;
    const events = stepParty(state, inputs);
    view.tick(state, events, (id) => this.seats.get(id)?.color ?? '#c8d3e6');
    for (const event of events) this.react(event, state);
    this.ticking(state);
    if (state.phase !== before) {
      this.since = 0;
      if (state.phase === 'over') this.finish(state);
    }
  }

  /** A sound at most every few ticks: ten toys make a lot of the same one. */
  private note(name: Sound, strength = 0.5, gap = 5): void {
    if (this.ticks - (this.heard.get(name) ?? -gap) < gap) return;
    this.heard.set(name, this.ticks);
    this.audio?.play(name, strength);
  }

  private react(event: PartyEvent, state: PartyState): void {
    // By the runner: the seat of one that left may be somebody else's by now.
    const person = (id: number): boolean => state.runners.some((runner) => runner.id === id && !runner.cpu);
    const buzz = (id: number, pattern: number[]): void => {
      if (person(id)) this.buzz(id, pattern);
    };
    switch (event.kind) {
      case 'round':
        this.note('whistle', 0.5, 30);
        this.audio?.music(event.last && state.mode !== 'practice' ? 'partyLast' : 'party');
        break;
      case 'count':
        this.hud?.call(String(event.n), 'sun');
        this.note('tick', 0.5, 1);
        break;
      case 'go':
        this.hud?.call('시작!', 'good');
        this.note('go', 0.5, 1);
        break;
      case 'jump':
        if (person(event.id)) this.note('jump', 0.4, 4);
        break;
      case 'land':
        this.note('land', Math.min(1, event.speed / 12), 6);
        break;
      case 'lunge':
        this.note('whoosh', 0.4, 6);
        break;
      case 'bump':
        this.note('hit', Math.min(1, event.force / 12), 4);
        buzz(event.id, [40 + Math.min(1, event.force / 12) * 90]);
        buzz(event.by, [20]);
        break;
      case 'out':
        this.note('aww', 0.5, 20);
        this.note('bad', 0.5, 10);
        buzz(event.id, [240, 70, 180]);
        break;
      case 'crack':
        this.note('knock', 0.3, 7);
        break;
      case 'drop':
        this.note('whoosh', 0.15, 9);
        break;
      case 'pass':
        this.note('pop', 1, 2);
        buzz(event.to, [80, 40, 80]);
        buzz(event.from, [30]);
        break;
      case 'boom':
        this.note('boom', 1, 2);
        this.audio?.duck(0.8);
        break;
      case 'shrink':
        this.note('knock', 1, 40);
        break;
      case 'coin':
        this.note(event.worth > 1 ? 'great' : 'coin', 0.5, 3);
        buzz(event.id, event.worth > 1 ? [30, 30, 60] : [12]);
        break;
      case 'spill':
        this.note('splash', 0.3, 12);
        break;
      case 'whack':
        this.note('knock', 1, 3);
        this.note('hit', 1, 3);
        buzz(event.id, [150]);
        break;
      case 'paint':
        this.note('squish', 0.3, 5);
        break;
      case 'hurry':
        this.note('buzzer', 0.5, 30);
        this.hud?.call('10초!', 'bad');
        this.audio?.music('partyLast');
        break;
      case 'scored':
        this.note('great', 1, 5);
        this.note('cheer', 0.6, 30);
        for (const runner of state.runners) if (runner.place === 1) buzz(runner.id, [40, 60, 40, 60, 120]);
        break;
      case 'over':
        this.note('cheer', 1, 5);
        break;
    }
  }

  /** The bomb beats in the holder's hand, faster as it runs out. */
  private ticking(state: PartyState): void {
    if (state.game.key !== 'bomb' || state.phase !== 'play') return;
    for (const bomb of state.game.bombs) {
      const every = Math.max(10, Math.min(60, Math.round(bomb.left / 6)));
      if (bomb.left % every !== 0) continue;
      if (state.runners.some((runner) => runner.id === bomb.holder && !runner.cpu)) this.buzz(bomb.holder, [35]);
      this.note('move', 0.5, 6);
    }
  }

  // ---- results ------------------------------------------------------------

  private finish(state: PartyState): void {
    this.screen = 'results';
    this.since = 0;
    this.hud?.banner(null);
    this.hud?.hint(null);
    this.hud?.showCards([], {});
    this.audio?.music('results');
    const order = this.order(state);
    this.view?.showPodium(order.map((runner) => runner.id), order.map((runner) => runner.place));
  }

  /** The rules settle ties when they hand out the final places. */
  private order(state: PartyState): Runner[] {
    return [...state.runners].sort((a, b) => a.place - b.place || a.id - b.id);
  }

  private tickResults(): void {
    this.since += 1;
    this.returnToLobbyAfter(40);
    if (this.since < RESULTS_LOCK) return;
    const again = session.presentPlayers.some((player) => {
      const { pressed } = this.pad(player.id);
      return pressed.has('A') || pressed.has('TRIGGER');
    });
    if (again) this.toSelect();
  }

  // ---- drawing and phones -------------------------------------------------

  private nameOf(runner: { readonly id: number; readonly key: FighterKey; readonly cpu: boolean }): string {
    return runner.cpu ? ROSTER[runner.key].name : `P${runner.id} ${this.seats.get(runner.id)?.name ?? ''}`.trim();
  }

  private lines(state: PartyState): Line[] {
    return state.runners.map((runner) => ({
      id: runner.id,
      key: runner.key,
      name: this.nameOf(runner),
      color: this.seats.get(runner.id)?.color ?? '#c8d3e6',
      before: runner.total - runner.won,
      total: runner.total,
      gain: runner.won,
    }));
  }

  private cards(state: PartyState): CardInfo[] {
    const game = state.game;
    return state.runners.map((runner) => {
      const holding = game.key === 'bomb' && game.bombs.some((bomb) => bomb.holder === runner.id);
      const lives = game.key === 'rope' ? (game.spare?.includes(runner.id) ? '목숨 2' : '목숨 1') : null;
      const count = lives ?? (game.key === 'coins' ? `동전 ${runner.count}` : game.key === 'paint' ? `${runner.count}칸` : null);
      const doing = runner.out ? '아웃' : holding ? '폭탄!' : (count ?? '생존');
      return {
        id: runner.id,
        key: runner.key,
        name: runner.cpu ? 'CPU' : `P${runner.id}`,
        color: this.seats.get(runner.id)?.color ?? '#c8d3e6',
        // Nothing is scored in practice, so how it is going takes the big line.
        main: state.mode === 'practice' ? doing : `${runner.total}점`,
        sub: state.mode === 'practice' ? ROSTER[runner.key].name : doing,
        active: holding || (!runner.cpu && !runner.out),
        out: runner.out,
      };
    });
  }

  private drawPlay(state: PartyState, portraits: Portraits): void {
    const { hud, board } = this;
    if (!hud || !board) return;
    const key = state.game.key;
    const rounds = state.order.length;
    const practice = state.mode === 'practice';
    const last = !practice && state.round === rounds - 1;
    const round = practice ? '연습 (HOME으로 끝)' : `${state.round + 1}/${rounds} 라운드`;
    const counted = state.phase === 'play' ? ` · 남은 ${Math.ceil(state.left / TICK_HZ)}초` : '';
    if (state.phase === 'intro') {
      hud.banner(null);
      hud.showCards([], portraits);
      board.intro(key, last ? `마지막 라운드! 점수 두 배` : round);
      return;
    }
    hud.banner(GAMES_INFO[key].name, `${round}${last ? ' · 점수 두 배' : ''}${counted}`);
    if (state.phase === 'scored' && !practice) {
      const seconds = state.tick / TICK_HZ - TABLE_AFTER;
      const winners = state.runners.filter((runner) => runner.place === 1);
      const title = winners.length === 1 ? `${this.nameOf(winners[0]!)} 1등!` : `공동 1등 ${winners.length}명!`;
      if (seconds < 0) {
        board.clear();
        hud.showCards(this.cards(state), portraits);
        return;
      }
      hud.showCards([], portraits);
      board.scores(title, this.lines(state), portraits, seconds);
      return;
    }
    board.clear();
    hud.showCards(this.cards(state), portraits);
  }

  protected draw(alpha: number, dt: number): void {
    const { view, hud, board, state } = this;
    if (!view || !hud || !board || !view.ready) return;
    const portraits = view.portraits;
    if (this.screen === 'select') {
      const people = this.people();
      const cpus = this.cpuSlots(people, this.cpus);
      this.seats = this.seatMap([...people.map((id) => ({ id, cpu: false })), ...cpus]);
      const entries = [...people.map((id) => ({ id, key: avatarOf(id), cpu: false })), ...cpus];
      view.select(this.playersOf(entries).map((player) => ({ ...player, ready: this.ready.has(player.id) })));
      board.select(
        this.playersOf(entries.filter((entry) => !entry.cpu)).map((player) => ({ ...player, ready: this.ready.has(player.id) })),
        portraits,
        this.rulesMode === 'practice' ? GAME_KEYS[this.practice]! : null,
      );
      hud.banner('책상 파티', this.cpus > 0 ? '빈자리는 CPU가 채운다' : '장난감을 고르자');
    } else if (state && this.screen === 'play') {
      this.drawPlay(state, portraits);
    } else if (state) {
      const order = this.order(state);
      const top = order.filter((runner) => runner.place === 1);
      const winner = top.length === 1 ? `${this.nameOf(top[0]!)} 우승!` : `공동 우승 ${top.length}명!`;
      const lines = new Map(this.lines(state).map((line) => [line.id, line]));
      board.final(winner, order.map((runner) => lines.get(runner.id)!), portraits, this.since < RESULTS_LOCK);
    }
    view.render(this.screen === 'play' ? state : null, alpha, dt);
  }

  protected phoneView(player: SessionPlayer): ControllerView {
    const base = { pad: 'action', accent: player.color } as const;
    const buttons = { A: '점프', B: '밀치기', TRIGGER: '밀치기', MINUS: ' ' };
    const { state } = this;
    if (this.screen === 'select') {
      const playing = this.people().includes(player.id);
      const ready = this.ready.has(player.id);
      return {
        ...base,
        labels: { A: '준비', B: '취소', TRIGGER: '준비', MINUS: ' ' },
        headline: playing ? ROSTER[avatarOf(player.id)].name : '구경 중',
        detail: !playing ? '혼자 하기는 한 명만' : ready ? '준비 완료!' : '스틱 좌우로 고르기',
      };
    }
    if (this.screen === 'loading' || !state) {
      return { ...base, labels: buttons, headline: '책상 파티', detail: '불러오는 중' };
    }
    // The seat of somebody who left goes to the next phone; their score does not.
    const me = this.gone.has(player.id) ? undefined : state.runners.find((runner) => runner.id === player.id);
    if (this.screen === 'results') {
      const place = me?.place ?? 0;
      return {
        ...base,
        labels: { A: '다시', B: ' ', TRIGGER: '다시', MINUS: ' ' },
        headline: me ? `${place}등${place === 1 ? '! 우승' : ''} · ${me.total}점` : '끝',
        detail: 'HOME은 로비',
      };
    }
    if (!me) return { ...base, labels: buttons, headline: '구경 중', detail: '다음 판부터 참가' };
    const game = state.game.key;
    const labels = { ...buttons, A: game === 'paint' ? ' ' : '점프' };
    const place = 1 + state.runners.filter((runner) => runner.total > me.total).length;
    const standing = state.mode === 'practice' ? '연습' : `${place}등 · ${me.total}점`;
    const prompt = this.pad(player.id).wand ? { prompt: '끌기 이동 · 톡 점프 · 휘두르기 밀치기' } : {};
    if (state.phase === 'intro') {
      return { ...base, labels: { ...labels, A: '건너뛰기' }, headline: GAMES_INFO[game].name, detail: GAMES_INFO[game].keys, ...prompt };
    }
    if (state.phase === 'scored') {
      return {
        ...base,
        labels,
        headline: me.place === 1 ? '이번 판 1등!' : `이번 판 ${me.place}등`,
        detail: state.mode === 'practice' ? '한 번 더 간다' : `+${me.won}점 · ${standing}`,
      };
    }
    if (me.out) return { ...base, labels, headline: '아웃! 구경 중', detail: `다음 라운드에 다시 · ${standing}` };
    const bomb = state.game.key === 'bomb' && state.game.bombs.some((other) => other.holder === me.id);
    const lives = state.game.key === 'rope' ? (state.game.spare?.includes(me.id) ? '목숨 2' : '목숨 1') : null;
    const count = game === 'coins' ? `동전 ${me.count}` : game === 'paint' ? `${me.count}칸` : (lives ?? GAMES_INFO[game].name);
    return { ...base, labels, headline: bomb ? '폭탄! 떠넘겨!' : count, detail: standing, ...prompt };
  }

  protected applyMute(muted: boolean): void {
    this.audio?.setMuted(muted);
  }

  protected dispose(): void {
    this.audio?.dispose();
    this.hud?.dispose();
    this.view?.dispose();
    this.audio = null;
    this.hud = null;
    this.board = null;
    this.view = null;
    this.state = null;
  }

  override debugState(): unknown {
    const { state } = this;
    return {
      scene: 'party',
      mode: this.mode,
      screen: this.screen,
      phase: state?.phase ?? null,
      game: state?.game.key ?? null,
      round: state?.round ?? 0,
      tick: state?.tick ?? 0,
      runners: state?.runners.map(({ id, out, total }) => ({ id, out, total })) ?? [],
      view: this.view?.stats() ?? null,
    };
  }
}
