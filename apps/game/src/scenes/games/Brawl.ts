import { avatarOf, chooseAvatar } from '../../avatars.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { ArcadeScene, type Pad, type Seat } from './arcade.js';
import { BrawlAudio } from './brawl/audio.js';
import { botInput, createBot, type Bot } from './brawl/bot.js';
import { BrawlHud } from './brawl/hud.js';
import { DESK, ROSTER } from './brawl/roster.js';
import { createBrawl, stepBrawl } from './brawl/rules.js';
import { addPerson, createSelect, entrantsOf, removePerson, stepSelect } from './brawl/select.js';
import {
  NO_INPUT,
  TICK_HZ,
  type BrawlConfig,
  type BrawlEvent,
  type BrawlState,
  type PadInput,
  type SelectState,
} from './brawl/types.js';
import type { BrawlView } from './brawl/view/index.js';

/**
 * Desk Brawl: four toys on a phone, knocking each other off it.
 *
 * The rules, the picture, the HUD and the sound each live in brawl/ and only
 * read each other's data. This scene hands the rules everybody's buttons and
 * everybody else the events that come back.
 */

const STOCKS = 3;
const TIME_LIMIT = 180 * TICK_HZ;
const SUDDEN_LAST_TICKS = 30 * TICK_HZ;
/** Results ignore buttons at first: people are still hammering attack. */
const RESULTS_LOCK = 50;
/** The CPU that takes over for a phone that dropped out: it only minds the seat. */
const STANDIN_LEVEL = 0.35;
const CPU_LEVEL = 0.62;

const FIGHT_LABELS = { A: '공격', B: '점프', TRIGGER: '스매시', MINUS: '방어' } as const;

type Screen = 'loading' | 'select' | 'fight' | 'results';

export class Brawl extends ArcadeScene {
  private screen: Screen = 'loading';
  private view: BrawlView | null = null;
  private hud: BrawlHud | null = null;
  private audio: BrawlAudio | null = null;
  private choice: SelectState | null = null;
  private fight: BrawlState | null = null;
  private seats: Seat[] = [];
  private bots = new Map<number, Bot>();
  private charging = new Set<number>();
  private sinceResults = 0;
  private lastSwing: number | null = null;
  private lastHit = { damage: 0, launch: 0 };

  constructor() {
    super('brawl');
  }

  private get rulesMode(): BrawlConfig['mode'] {
    return this.mode === 'versus' || this.mode === 'solo' ? this.mode : 'practice';
  }

  protected override async boot(layer: HTMLElement): Promise<void> {
    this.screen = 'loading';
    this.choice = null;
    this.fight = null;
    this.seats = [];
    this.bots = new Map();
    this.charging = new Set();

    const stage = document.createElement('div');
    const board = document.createElement('div');
    stage.className = board.className = 'arcade-pane';
    layer.append(stage, board);
    const hud = new BrawlHud(board);
    this.hud = hud;
    this.audio = new BrawlAudio();
    hud.showLoading(0);

    // Three.js is most of a megabyte and only two games need it.
    const { BrawlView: View } = await import('./brawl/view/index.js');
    if (this.hud !== hud) return;
    const view = new View(stage, DESK);
    this.view = view;
    await view.load((done) => hud.showLoading(done));
    if (this.view === view) this.toSelect();
  }

  // ---- select -------------------------------------------------------------

  private toSelect(): void {
    this.screen = 'select';
    this.fight = null;
    this.choice = createSelect(this.rulesMode, session.presentPlayers.map((player) => player.id), avatarOf);
    this.view?.setFight(null, []);
    this.audio?.startMusic('select');
    this.hud?.setHint(null);
    this.refreshSeats();
  }

  private refreshSeats(): void {
    const slots = this.fight
      ? this.fight.fighters.map((fighter) => ({ id: fighter.id, cpu: fighter.cpu }))
      : (this.choice?.slots ?? []);
    this.seats = this.seatsOf(slots);
  }

  protected override onRoster(): void {
    const { choice } = this;
    if (this.screen === 'select' && choice) {
      const here = new Set(session.presentPlayers.map((player) => player.id));
      for (const slot of [...choice.slots]) if (!slot.cpu && !here.has(slot.id)) removePerson(choice, slot.id);
      for (const id of here) if (!choice.slots.some((slot) => slot.id === id)) addPerson(choice, id, avatarOf(id));
    }
    for (const player of session.players) if (!player.present) this.letGo(player.id);
    this.refreshSeats();
  }

  // ---- ticks --------------------------------------------------------------

  protected tick(): void {
    if (this.screen === 'select') this.tickSelect();
    else if (this.screen === 'fight') this.tickFight();
    else if (this.screen === 'results') this.tickResults();
  }

  private inputOf(pad: Pad): PadInput {
    return {
      x: pad.x,
      y: pad.y,
      attack: pad.pressed.has('A'),
      jump: pad.pressed.has('B'),
      // A tap shorter than a tick still has to charge for one.
      smash: pad.held.has('TRIGGER') || pad.pressed.has('TRIGGER'),
      shield: pad.held.has('MINUS'),
      swing: pad.swing,
    };
  }

  private tickSelect(): void {
    const { choice } = this;
    if (!choice) return;
    const people = choice.slots.filter((slot) => !slot.cpu);
    if (people.length === 0) {
      this.hud?.setHint('휴대폰을 연결하면 시작한다');
      this.returnToLobbyAfter(60);
      return;
    }
    this.hud?.setHint(
      choice.mode === 'versus' && people.length < 2 ? '대전은 두 명부터. 휴대폰을 한 대 더 연결하자' : null,
    );
    const inputs = new Map(
      people.map((slot) => {
        const pad = this.pad(slot.id);
        const input = this.inputOf(pad);
        // One-handed there is no attack button: the trigger takes the pick.
        return [slot.id, pad.pressed.has('TRIGGER') ? { ...input, attack: true } : input] as const;
      }),
    );
    for (const event of stepSelect(choice, inputs)) {
      if (event.kind === 'move') this.audio?.selectMove();
      if (event.kind === 'ready') {
        this.audio?.selectReady();
        this.buzz(event.id, [30]);
        const slot = choice.slots.find((other) => other.id === event.id);
        if (slot && !slot.cpu) chooseAvatar(slot.id, slot.cursor);
      }
      if (event.kind === 'start') {
        this.startFight(entrantsOf(choice));
        return;
      }
    }
    // The CPUs' seats change as people come and go.
    if (choice.slots.length !== this.seats.length) this.refreshSeats();
  }

  private startFight(entrants: BrawlConfig['entrants']): void {
    const seed = Math.floor(Math.random() * 0x7fffffff);
    this.screen = 'fight';
    this.fight = createBrawl({ mode: this.rulesMode, seed, stocks: STOCKS, timeLimit: TIME_LIMIT, entrants });
    this.choice = null;
    this.bots = new Map(
      entrants.map(({ id, cpu }) => [id, createBot(id, seed ^ id, cpu ? CPU_LEVEL : STANDIN_LEVEL)]),
    );
    this.charging.clear();
    this.lastSwing = null;
    this.lastHit = { damage: 0, launch: 0 };
    this.refreshSeats();
    this.view?.setFight(this.fight, this.seats);
    this.audio?.startMusic('battle');
    this.hud?.setHint(
      this.rulesMode === 'practice' ? '스매시를 꾹 눌러 모으고, 놓거나 휘둘러서 날린다. 허수아비를 책상 밖으로!' : null,
    );
  }

  private tickFight(): void {
    const { fight, view } = this;
    if (!fight || !view) return;

    const people = this.seats.filter((seat) => !seat.cpu);
    if (people.every((seat) => !seat.present)) {
      this.hud?.setHint('연결을 기다리는 중');
      this.returnToLobbyAfter(30);
      return;
    }
    if (this.rulesMode !== 'practice') this.hud?.setHint(null);

    const inputs = new Map<number, PadInput>();
    for (const seat of this.seats) {
      const bot = this.bots.get(seat.id);
      if (this.drives(seat)) {
        const input = this.inputOf(this.pad(seat.id));
        if (input.swing !== null) this.lastSwing = input.swing;
        inputs.set(seat.id, input);
      } else if (bot && !(seat.cpu && this.rulesMode === 'practice')) {
        // A phone that dropped out leaves its toy fighting, badly, until it is back.
        inputs.set(seat.id, botInput(bot, fight));
      } else {
        inputs.set(seat.id, NO_INPUT);
      }
    }

    const urgentBefore = fight.timeLeft > SUDDEN_LAST_TICKS;
    const events = stepBrawl(fight, inputs);
    view.tick(fight, events);
    for (const event of events) this.react(event, fight);
    this.trackCharges(fight);
    if (this.rulesMode !== 'practice' && urgentBefore && fight.timeLeft <= SUDDEN_LAST_TICKS) {
      this.audio?.startMusic('rush');
    }
    this.hud?.showFight(fight, this.seats, view.portraits);
    this.hud?.onEvents(events, fight);
    if (this.rulesMode === 'practice') {
      const me = fight.fighters.find((fighter) => !fighter.cpu);
      this.hud?.showPractice({
        lastDamage: this.lastHit.damage,
        lastLaunch: this.lastHit.launch,
        charge: me?.charge ?? 0,
        swing: this.lastSwing,
      });
    }
    if (events.some((event) => event.kind === 'over')) {
      this.screen = 'results';
      this.sinceResults = 0;
      this.audio?.startMusic('results');
    }
  }

  private trackCharges(fight: BrawlState): void {
    for (const fighter of fight.fighters) {
      const now = fighter.action === 'charge';
      if (now && fighter.charge >= 1 && !this.charging.has(-1000 - fighter.id)) {
        // Fully charged is felt in the hand, once.
        this.charging.add(-1000 - fighter.id);
        this.buzz(fighter.id, [18, 40, 18]);
      }
      if (now) this.charging.add(fighter.id);
      else {
        if (this.charging.delete(fighter.id)) this.audio?.stopCharge(fighter.id);
        this.charging.delete(-1000 - fighter.id);
      }
    }
  }

  private react(event: BrawlEvent, fight: BrawlState): void {
    const chargeLevel =
      event.kind === 'chargeStart' ? fight.fighters.find((fighter) => fighter.id === event.id)?.charge : undefined;
    this.audio?.play(event, chargeLevel === undefined ? {} : { chargeLevel });
    switch (event.kind) {
      case 'hit':
        this.lastHit = { damage: event.damage, launch: event.launch };
        this.buzz(event.id, [40 + event.weight * 160]);
        this.buzz(event.by, [14 + event.weight * 40]);
        if (event.lethal && fight.phase === 'fight') {
          this.slowMotion(0.42, 0.22);
          this.audio?.duck(0.5);
        }
        break;
      case 'shieldHit':
        this.buzz(event.id, [22]);
        break;
      case 'shieldBreak':
        this.buzz(event.id, [60, 40, 60, 40, 120]);
        break;
      case 'ko':
        this.buzz(event.id, [260, 70, 160]);
        if (event.by !== null) this.buzz(event.by, [30, 40, 30, 40, 60]);
        break;
      case 'finish':
        this.slowMotion(0.9, 0.2);
        this.audio?.duck(1.2);
        break;
      default:
        break;
    }
  }

  private tickResults(): void {
    const { fight } = this;
    if (!fight) return;
    this.sinceResults += 1;
    this.hud?.showResults(fight, this.seats, this.view?.portraits ?? {});
    this.returnToLobbyAfter(40);
    if (this.sinceResults < RESULTS_LOCK) return;
    const again = session.presentPlayers.some((player) => {
      const { pressed } = this.pad(player.id);
      return pressed.has('A') || pressed.has('TRIGGER');
    });
    if (again) this.toSelect();
  }

  // ---- drawing and phones -------------------------------------------------

  protected draw(alpha: number, dt: number): void {
    if (this.screen === 'select' && this.choice) {
      this.hud?.showSelect(this.choice, this.seats, this.view?.portraits ?? {});
    }
    this.view?.render(this.fight, alpha, dt);
  }

  protected phoneView(player: SessionPlayer): ControllerView {
    const base = { pad: 'action', accent: player.color } as const;
    if (this.screen === 'select') {
      const slot = this.choice?.slots.find((other) => other.id === player.id);
      return {
        ...base,
        labels: { A: '결정', B: '취소', TRIGGER: '결정', MINUS: ' ' },
        headline: slot ? ROSTER[slot.cursor].name : '데스크 브롤',
        detail: slot?.ready ? '준비 완료!' : '스틱으로 고르기',
      };
    }
    if (this.screen === 'fight') {
      const fighter = this.fight?.fighters.find((other) => other.id === player.id);
      if (!fighter) return { ...base, labels: FIGHT_LABELS, headline: '구경 중', detail: '다음 판부터 참가' };
      const lives = this.rulesMode === 'practice' ? '연습' : '●'.repeat(fighter.stocks) || '탈락';
      return {
        ...base,
        labels: FIGHT_LABELS,
        headline: `${ROSTER[fighter.key].name} ${Math.round(fighter.damage)}%`,
        detail: lives,
        ...(this.pad(player.id).wand ? { prompt: '끌기 이동 · 톡 점프 · 휘두르기 공격' } : {}),
      };
    }
    if (this.screen === 'results') {
      const fighter = this.fight?.fighters.find((other) => other.id === player.id);
      return {
        ...base,
        labels: { A: '다시', B: ' ', TRIGGER: '다시', MINUS: ' ' },
        headline: fighter ? `${fighter.place}등${fighter.place === 1 ? '!' : ''}` : '끝',
        detail: 'HOME은 로비',
      };
    }
    return { ...base, headline: '데스크 브롤', detail: '불러오는 중' };
  }

  protected applyMute(muted: boolean): void {
    this.audio?.setMuted(muted);
  }

  protected dispose(): void {
    this.audio?.dispose();
    this.hud?.destroy();
    this.view?.dispose();
    this.audio = null;
    this.hud = null;
    this.view = null;
    this.fight = null;
    this.choice = null;
  }

  override debugState(): unknown {
    return {
      scene: 'brawl',
      mode: this.mode,
      screen: this.screen,
      phase: this.fight?.phase ?? null,
      tick: this.fight?.tick ?? 0,
      slots: this.choice?.slots.map((slot) => ({ ...slot })) ?? [],
      fighters:
        this.fight?.fighters.map(({ id, key, x, y, damage, stocks, action, kos, place }) => ({
          id, key, x, y, damage, stocks, action, kos, place,
        })) ?? [],
      view: this.view?.stats() ?? null,
    };
  }
}
