import { avatarOf, chooseAvatar } from '../../avatars.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { ArcadeScene, type Pad, type Seat } from './arcade.js';
import { ROSTER } from './brawl/roster.js';
import { KartAudio } from './kart/audio.js';
import { createDriverBot, driveInput, type DriverBot } from './kart/bot.js';
import { DRIVERS } from './kart/drivers.js';
import { KartHud, formatRaceTime } from './kart/hud.js';
import { createRace, stepRace } from './kart/rules.js';
import {
  addPerson,
  createKartSelect,
  entrantsOf,
  removePerson,
  stepKartSelect,
  type SelectPad,
} from './kart/select.js';
import { TRACKS } from './kart/tracks.js';
import {
  type ItemKey,
  type KartInput,
  type KartSelectState,
  type RaceConfig,
  type RaceEvent,
  type RaceState,
  type TrackKey,
} from './kart/types.js';
import type { RaceView } from './kart/view/index.js';
import { wheelSide, wheelSteer } from './kart/wheel.js';

/**
 * Desk Kart: the brawl's four toys, six karts and a course built on the desk.
 *
 * Put together like the brawl: the rules, the picture, the HUD and the sound
 * live in kart/, and this scene passes buttons in and events out.
 */

const RESULTS_LOCK = 60;
/** Ticks the finish is looked at before the results cover it. */
const FINISH_LOOK = 110;
/** Drives for a phone that dropped out, slowly enough that coming back matters. */
const STANDIN_LEVEL = 0.3;
/** One rival worth chasing, the rest a little behind. */
const CPU_LEVELS = [0.8, 0.66, 0.56, 0.48, 0.4] as const;

const ITEM_NAMES: Readonly<Record<ItemKey, string>> = {
  cola: '콜라',
  eraser: '지우개',
  jelly: '젤리',
  popup: '알림',
  bubble: '방울',
  magnet: '자석',
};

type Screen = 'loading' | 'select' | 'race' | 'results';

/** One each, and a screen divides into four. Whoever joins later watches. */
const WINDOWS = 4;

export class Kart extends ArcadeScene {
  private screen: Screen = 'loading';
  private view: RaceView | null = null;
  private hud: KartHud | null = null;
  private audio: KartAudio | null = null;
  private choice: KartSelectState | null = null;
  private race: RaceState | null = null;
  private seats: Seat[] = [];
  /** The karts with a window on the screen, in seat order. */
  private people: number[] = [];
  private bots = new Map<number, DriverBot>();
  /** Which short edge of each phone is on top, for the ones held as a wheel. */
  private sides = new Map<number, 1 | -1>();
  private sinceOver = 0;
  private lastLapMusic = false;

  constructor() {
    super('kart');
  }

  private get rulesMode(): RaceConfig['mode'] {
    return this.mode === 'versus' || this.mode === 'solo' ? this.mode : 'practice';
  }

  protected override async boot(layer: HTMLElement): Promise<void> {
    this.screen = 'loading';
    this.choice = null;
    this.race = null;
    this.seats = [];
    this.people = [];
    this.bots = new Map();
    this.sides = new Map();

    const stage = document.createElement('div');
    const board = document.createElement('div');
    stage.className = board.className = 'arcade-pane';
    layer.append(stage, board);
    const hud = new KartHud(board, { drivers: DRIVERS, tracks: TRACKS });
    this.hud = hud;
    this.audio = new KartAudio();
    hud.showLoading(0);

    const { RaceView: View } = await import('./kart/view/index.js');
    if (this.hud !== hud) return;
    const view = new View(stage);
    this.view = view;
    await view.load((done) => hud.showLoading(done));
    if (this.view === view) this.toSelect();
  }

  // ---- select -------------------------------------------------------------

  private toSelect(): void {
    this.screen = 'select';
    this.race = null;
    this.people = [];
    this.choice = createKartSelect(this.rulesMode, session.presentPlayers.slice(0, WINDOWS).map((player) => player.id), avatarOf);
    this.view?.setRace(null, [], []);
    this.audio?.startMusic('select');
    this.hud?.setHint(null);
    this.refreshSeats();
  }

  private refreshSeats(): void {
    this.seats = this.seatsOf(this.race?.karts ?? this.choice?.slots ?? []);
  }

  protected override onRoster(): void {
    const { choice } = this;
    if (this.screen === 'select' && choice) {
      const here = new Set(session.presentPlayers.map((player) => player.id));
      for (const slot of [...choice.slots]) if (!here.has(slot.id)) removePerson(choice, slot.id);
      for (const id of here) {
        if (choice.slots.length < WINDOWS && !choice.slots.some((slot) => slot.id === id)) addPerson(choice, id, avatarOf(id));
      }
    }
    for (const player of session.players) if (!player.present) this.letGo(player.id);
    this.refreshSeats();
  }

  // ---- ticks --------------------------------------------------------------

  protected tick(): void {
    if (this.screen === 'select') this.tickSelect();
    else if (this.screen === 'race') this.tickRace();
    else if (this.screen === 'results') this.tickResults();
  }

  /** The stick, or the whole phone turned like a wheel. */
  private steerOf(id: number, pad: Pad): number {
    if (!pad.wand) return pad.x;
    if (!pad.up) return 0;
    const side = wheelSide(pad.up, this.sides.get(id) ?? 1);
    this.sides.set(id, side);
    return wheelSteer(pad.up, side);
  }

  private inputOf(id: number): KartInput {
    const pad = this.pad(id);
    return {
      steer: this.steerOf(id, pad),
      brake: pad.held.has('MINUS'),
      drift: pad.held.has('TRIGGER') || pad.pressed.has('TRIGGER'),
      boost: pad.pressed.has('B'),
      item: pad.pressed.has('A'),
    };
  }

  private tickSelect(): void {
    const { choice, audio } = this;
    if (!choice) return;
    if (choice.slots.length === 0) {
      this.hud?.setHint('휴대폰을 연결하면 시작한다');
      this.returnToLobbyAfter(60);
      return;
    }
    const short = choice.mode === 'versus' && choice.slots.length < 2;
    this.hud?.setHint(short ? '레이스는 두 명부터. 휴대폰을 한 대 더 연결하자' : null);

    const inputs = new Map<number, SelectPad>(
      choice.slots.map(({ id }) => {
        const pad = this.pad(id);
        const confirm = pad.pressed.has('A') || pad.pressed.has('TRIGGER');
        // On your own in a race for several you can look, but not set off.
        const waits = short && choice.step === 'track';
        return [id, { x: this.steerOf(id, pad), y: pad.wand ? 0 : pad.y, confirm: confirm && !waits, cancel: pad.pressed.has('B') }] as const;
      }),
    );
    for (const event of stepKartSelect(choice, inputs)) {
      if (event.kind === 'move' || event.kind === 'track') audio?.selectMove();
      if (event.kind === 'ready') {
        audio?.selectReady();
        this.buzz(event.id, [30]);
        const slot = choice.slots.find((other) => other.id === event.id);
        if (slot) chooseAvatar(slot.id, slot.cursor);
      }
      if (event.kind === 'start') {
        this.startRace(choice);
        return;
      }
    }
    this.view?.show(choice.track);
  }

  private startRace(choice: KartSelectState): void {
    const seed = Math.floor(Math.random() * 0x7fffffff);
    const entrants = entrantsOf(choice);
    const race = createRace({ mode: this.rulesMode, track: choice.track, seed, entrants });
    this.screen = 'race';
    this.race = race;
    this.choice = null;
    this.lastLapMusic = false;
    this.sinceOver = 0;
    this.people = race.karts.filter((kart) => !kart.cpu).map((kart) => kart.id);
    let rival = 0;
    this.bots = new Map(
      entrants.map(({ id, cpu }) => {
        const level = cpu ? (CPU_LEVELS[rival++ % CPU_LEVELS.length] ?? 0.5) : STANDIN_LEVEL;
        return [id, createDriverBot(id, seed ^ (id * 7919), level)];
      }),
    );
    this.refreshSeats();
    this.hud?.setTrack(race.track.points);
    this.view?.setRace(race, this.seats, this.people);
    this.audio?.stopMusic();
    this.showPracticeHint(race);
  }

  private showPracticeHint(race: RaceState): void {
    if (this.rulesMode !== 'practice') return;
    const best = readBest(race.config.track);
    this.hud?.setHint(
      `${best === null ? '' : `최고 랩 ${formatRaceTime(best)} · `}코너에서 드리프트를 꾹, 게이지가 차면 부스터`,
    );
  }

  private tickRace(): void {
    const { race, view } = this;
    if (!race || !view) return;

    const people = this.seats.filter((seat) => !seat.cpu);
    if (people.every((seat) => !seat.present)) {
      this.hud?.setHint('연결을 기다리는 중');
      this.returnToLobbyAfter(30);
      return;
    }
    if (this.rulesMode !== 'practice') this.hud?.setHint(null);

    const inputs = new Map<number, KartInput>();
    for (const seat of this.seats) {
      const bot = this.bots.get(seat.id);
      if (this.drives(seat)) inputs.set(seat.id, this.inputOf(seat.id));
      else if (bot) inputs.set(seat.id, driveInput(bot, race));
    }

    const events = stepRace(race, inputs);
    view.tick(race, events);
    for (const event of events) this.react(event, race);
    this.hud?.showRace(race, this.people, this.seats, view.portraits);
    this.hud?.onEvents(events, race);

    if (race.phase !== 'over') return;
    this.sinceOver += 1;
    if (this.sinceOver < FINISH_LOOK) return;
    this.screen = 'results';
    this.sinceOver = 0;
    this.audio?.startMusic('results');
  }

  private react(event: RaceEvent, race: RaceState): void {
    const { audio } = this;
    audio?.play(event, race);
    switch (event.kind) {
      case 'go':
        audio?.startMusic(race.config.track);
        for (const id of this.people) this.buzz(id, [90]);
        break;
      case 'count':
        for (const id of this.people) this.buzz(id, [24]);
        break;
      case 'driftLevel':
        this.buzz(event.id, [10 + event.level * 10]);
        break;
      case 'boost':
      case 'rocketStart':
        this.buzz(event.id, [50, 30, 50]);
        break;
      case 'gaugeFull':
        this.buzz(event.id, [18, 40, 18]);
        break;
      case 'itemReady':
        this.buzz(event.id, [26]);
        break;
      case 'wall':
        if (event.speed > 4) this.buzz(event.id, [Math.min(90, 20 + event.speed * 4)]);
        break;
      case 'bump':
        if (event.speed > 3) for (const id of [event.a, event.b]) this.buzz(id, [Math.min(80, 20 + event.speed * 5)]);
        break;
      case 'land':
        this.buzz(event.id, [30]);
        break;
      case 'hit':
        this.buzz(event.id, [220, 60, 120]);
        this.buzz(event.by, [30, 40, 30]);
        break;
      case 'warned':
        this.buzz(event.id, [25, 35, 25, 35, 25]);
        break;
      case 'fall':
        this.buzz(event.id, [160]);
        break;
      case 'lap':
        if (this.people.includes(event.id)) {
          this.buzz(event.id, [30, 40, 60]);
          this.keepBest(event.id, event.ticks, race);
          if (event.final && !this.lastLapMusic) {
            this.lastLapMusic = true;
            audio?.startMusic('final');
          }
        }
        break;
      case 'finish':
        this.buzz(event.id, event.place === 1 ? [80, 50, 80, 50, 200] : [120]);
        break;
      default:
        break;
    }
  }

  /** The fastest lap on each course is remembered, whoever drove it. */
  private keepBest(id: number, ticks: number, race: RaceState): void {
    // A CPU minding a dropped phone's kart sets no records.
    if (!this.seats.some((seat) => seat.id === id && this.drives(seat))) return;
    const { track } = race.config;
    const best = readBest(track);
    if (best !== null && best <= ticks) return;
    writeBest(track, ticks);
    this.showPracticeHint(race);
  }

  private tickResults(): void {
    const { race } = this;
    if (!race) return;
    this.sinceOver += 1;
    this.hud?.showResults(race, this.seats, this.view?.portraits ?? {});
    this.returnToLobbyAfter(40);
    if (this.sinceOver < RESULTS_LOCK) return;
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
    if (this.race && this.screen === 'race') {
      // With every phone gone the race stands still, and so do the engines.
      const waiting = this.seats.every((seat) => seat.cpu || !seat.present);
      this.audio?.update(this.race, waiting ? [] : this.people, dt);
    }
    this.view?.render(this.race, alpha, dt);
  }

  protected phoneView(player: SessionPlayer): ControllerView {
    const base = { pad: 'action', hold: 'wheel', accent: player.color } as const;
    if (this.screen === 'select' && this.choice) {
      const { choice } = this;
      const slot = choice.slots.find((other) => other.id === player.id);
      const labels = { A: '결정', B: '취소', TRIGGER: '결정', MINUS: ' ' };
      if (choice.step === 'track') {
        return {
          ...base,
          labels,
          headline: TRACKS[choice.track].name,
          detail: slot === choice.slots[0] ? '코스를 고르고 결정' : '코스 고르는 중',
        };
      }
      return {
        ...base,
        labels,
        headline: slot ? ROSTER[slot.cursor].name : '데스크 카트',
        detail: slot?.ready ? '준비 완료!' : '좌우로 고르기',
      };
    }
    if (this.screen === 'race') {
      const kart = this.race?.karts.find((other) => other.id === player.id);
      const labels = {
        A: kart?.item ? ITEM_NAMES[kart.item] : '아이템',
        B: kart && kart.boosters > 0 ? `부스터 ${kart.boosters}` : '부스터',
        TRIGGER: '드리프트',
        MINUS: '브레이크',
      };
      if (!kart || !this.race) return { ...base, labels, headline: '구경 중', detail: '다음 판부터 참가' };
      const laps = this.race.track.laps;
      const practice = this.rulesMode === 'practice';
      // Behind the line at the start it is already the first lap.
      const lap = Math.min(practice ? Infinity : laps, Math.max(1, kart.lap + 1));
      return {
        ...base,
        labels,
        headline: practice ? '연습 주행' : `${kart.place}등`,
        detail: kart.finishedAt !== null ? '도착!' : practice ? `${lap}바퀴째` : `${lap}/${laps} 바퀴`,
      };
    }
    if (this.screen === 'results') {
      const kart = this.race?.karts.find((other) => other.id === player.id);
      return {
        ...base,
        labels: { A: '다시', B: ' ', TRIGGER: '다시', MINUS: ' ' },
        headline: kart ? `${kart.place}등${kart.place === 1 ? '!' : ''}` : '끝',
        detail: 'HOME은 로비',
      };
    }
    return { ...base, headline: '데스크 카트', detail: '불러오는 중' };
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
    this.race = null;
    this.choice = null;
  }

  override debugState(): unknown {
    return {
      scene: 'kart',
      mode: this.mode,
      screen: this.screen,
      phase: this.race?.phase ?? null,
      tick: this.race?.raceTick ?? 0,
      step: this.choice?.step ?? null,
      driving: this.seats.filter((seat) => this.drives(seat)).map((seat) => seat.id),
      slots: this.choice?.slots.map((slot) => ({ ...slot })) ?? [],
      karts:
        this.race?.karts.map(({ id, key, x, z, speed, steer, lap, at, place, drift, driftLevel, boosters, item, finishedAt }) => ({
          id, key, x, z, speed, steer, lap, at, place, drift, driftLevel, boosters, item, finishedAt,
        })) ?? [],
      view: this.view?.stats() ?? null,
    };
  }
}

const bestKey = (track: TrackKey): string => `phonemote.kartBest.${track}`;

function readBest(track: TrackKey): number | null {
  try {
    const ticks = Number(localStorage.getItem(bestKey(track)));
    return Number.isInteger(ticks) && ticks > 0 ? ticks : null;
  } catch {
    return null;
  }
}

function writeBest(track: TrackKey, ticks: number): void {
  try {
    localStorage.setItem(bestKey(track), String(ticks));
  } catch {
    // Not remembered past this visit.
  }
}
