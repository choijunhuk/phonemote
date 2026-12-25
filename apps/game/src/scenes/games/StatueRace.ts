import { avatarOf } from '../../avatars.js';
import type { GameAction } from '../../input/types.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { FIGHTER_KEYS } from './brawl/types.js';
import { ToyScene } from './layer.js';
import { places } from './seats.js';
import type { StatueHud } from './statue/hud.js';
import type { StatueView } from './statue/view.js';
import {
  bestStops,
  createStatue,
  findRacer,
  readStillness,
  setGhost,
  standings,
  statueConfigFor,
  stepStatue,
  syncRacers,
  type StatueEvent,
  type StatueLight,
  type StatuePhase,
  type StatueState,
} from './statueState.js';
import type { TableAudio } from './table/audio.js';
import type { CardInfo, ResultRow, TableHud } from './table/hud.js';
import type { ToyWorld } from './table/world.js';

/**
 * Statue Race: shake to run, and be completely still when the light turns red.
 *
 * Every decision is statueState.ts's. This scene feeds it stillness readings,
 * draws what came back and turns its events into sound and vibration
 * (ARCHITECTURE.md 8). It never sees a sensor frame (P4).
 */

/** Where a solo record is kept, so the ghost survives the trip via the lobby. */
const GHOST_KEY = 'statueRaceBestSeconds';

/**
 * The board solo always races on.
 *
 * Any fixed number would do; what matters is that it does not change, because
 * a ghost is only a fair opponent on the pattern its time was set against.
 */
const SOLO_SEED = 20260901;

/**
 * The go pulse, ms.
 *
 * Below 25 ms an Android motor never finishes spinning up and the player feels
 * nothing at all, which is indistinguishable from a phone that has stopped
 * talking to the game.
 */
const GO_PULSE_MS = 45;

/**
 * Why nothing buzzes under a red light.
 *
 * The motor is bolted to the same body the gyroscope sits in, so every pulse is
 * rotation the phone then reports. Under red that reading is the thing being
 * judged, and the 15 deg/s line is far below what a vibrating phone measures:
 * the game would be convicting players of its own buzzing, and in practice it
 * would draw its own buzz into the curve the player is trying to read. Pulses
 * therefore only go out under green, or to a racer who is already frozen and
 * cannot be judged again for 1.2 s.
 */
const CAUGHT_PULSE = [200];
const FINISH_PULSE = [40, 60, 40];

const LIGHT_ACCENT: Readonly<Record<StatueLight, string>> = {
  green: '#2ed573',
  amber: '#ffa502',
  red: '#ff4757',
};

export class StatueRace extends ToyScene {
  private state: StatueState = createStatue();
  /** Player ids this phone has ever sent a reading for. */
  private readonly heard = new Set<number>();
  private world: ToyWorld | null = null;
  private view: StatueView | null = null;
  private hud: TableHud | null = null;
  private extra: StatueHud | null = null;
  private audio: TableAudio | null = null;
  private countedDown = 0;
  private sayOver = false;

  constructor() {
    super('statue-race');
  }

  protected override async boot(layer: HTMLElement): Promise<void> {
    // Phaser restarts a scene by calling create() on the same instance, so a
    // second race would otherwise start on the first one's pattern, with its
    // finished racers and its winner already on screen.
    this.state = createStatue(statueConfigFor(this.mode), this.seedFor());
    this.heard.clear();
    this.countedDown = 0;
    this.sayOver = false;

    const [{ ToyWorld }, { StatueView }, { TableHud }, { StatueHud }, { TableAudio }] = await Promise.all([
      import('./table/world.js'),
      import('./statue/view.js'),
      import('./table/hud.js'),
      import('./statue/hud.js'),
      import('./table/audio.js'),
    ]);
    if (!layer.isConnected) return;
    const world = new ToyWorld(layer);
    const hud = new TableHud(layer, '무궁화 꽃');
    this.world = world;
    this.hud = hud;
    this.audio = new TableAudio();
    hud.progress(0);
    await world.load(FIGHTER_KEYS, (done) => hud.progress(done));
    if (this.world !== world) return;
    this.extra = new StatueHud(hud);
    this.view = new StatueView(world);
    hud.progress(null);
  }

  protected override onLoaded(): void {
    this.onRoster();
  }

  protected override onRoster(): void {
    // Progress, attempts and ranks belong to the state, which keeps everyone it
    // already knows: one phone reconnecting must not restart the room's race.
    syncRacers(
      this.state,
      session.players.map((player) => ({ id: player.id, present: player.present })),
    );
    this.loadGhost();
    this.view?.cast(
      session.players.map((player) => ({ id: player.id, key: avatarOf(player.id), color: player.color })),
      this.state,
    );
  }

  protected override onGameAction(action: GameAction): void {
    if (action.kind === 'stillness') {
      this.heard.add(action.playerId);
      // Straight through. Which readings count, and what they mean, is the
      // rules module's business — re-deciding any of it here is how the screen
      // and the score start disagreeing.
      readStillness(this.state, action.playerId, action.rate, action.stalled);
      return;
    }
    if (action.kind === 'button_down' && action.button === 'A' && this.state.phase === 'finish') {
      // restart() re-runs init(), which reads the mode out of the data it is
      // handed. Without passing it, a party rematch would silently become the
      // practice drill.
      this.scene.restart({ mode: this.mode });
    }
  }

  protected override play(dt: number): void {
    const waiting = this.waitingMessage();
    this.showWaiting(waiting);
    // Held rather than run on: the pattern is the same for everyone in the
    // room, so a light that changed while a phone was away is a red the player
    // never saw. Progress, attempts and records are all still in the state
    // when they come back (ARCHITECTURE.md D48).
    if (waiting === null) {
      this.countDown();
      this.onEvents(stepStatue(this.state, dt));
    }
    if (this.state.phase === 'finish') this.returnToLobbyAfter(10);
    this.report();
  }

  private countDown(): void {
    const { phase, timer } = this.state;
    if (phase !== 'countdown') return;
    const left = Math.max(1, Math.ceil(timer));
    if (left === this.countedDown) return;
    this.countedDown = left;
    this.audio?.music(null);
    this.audio?.play('tick');
    this.hud?.call(String(left), 'sun');
  }

  /**
   * Solo alone gets a fixed board.
   *
   * The ghost is only an opponent on the pattern it was recorded against. Party
   * and practice get a new one every time: a room that has heard the same
   * pattern twice starts slowing down before the light, and in practice that
   * anticipation is exactly what the stop time is meant to measure.
   */
  private seedFor(): number {
    return this.mode === 'solo' ? SOLO_SEED : Date.now() % 1_000_000;
  }

  /** Sound and vibration, which are the only things the rules cannot do. */
  private onEvents(events: readonly StatueEvent[]): void {
    for (const event of events) {
      switch (event.kind) {
        case 'light':
          this.onLight(event.light);
          break;
        case 'caught':
          this.audio?.play('boom');
          this.audio?.play('bad');
          this.view?.zap(event.playerId);
          session.vibrate(event.playerId, CAUGHT_PULSE);
          session.log(`잡힘 P${event.playerId} → ${Math.round(event.progress)}`);
          break;
        case 'freed':
          this.audio?.play('pop');
          break;
        case 'stopped':
          // Only a personal best is worth a sound: a full room stopping at
          // every red would otherwise be ten blips a light, and the number the
          // practice screen draws is already the answer.
          if (event.best) this.audio?.play('coin');
          // The log holds six lines. A race stops several times a red, which
          // would push everything else in the room off it.
          if (!this.state.config.raced || event.best) {
            session.log(
              `정지 P${event.playerId} ${event.ms} ms (직전 최고 ${Math.round(event.peakRate)}°/s)`,
            );
          }
          break;
        case 'finish':
          this.audio?.play(event.rank === 1 ? 'cheer' : 'great');
          if (event.rank === 1) this.audio?.play('great');
          this.view?.finish(event.playerId, event.rank);
          session.vibrate(event.playerId, FINISH_PULSE);
          session.log(`완주 P${event.playerId} ${event.rank}위 ${event.seconds.toFixed(1)}초`);
          break;
        case 'record':
          this.storeGhost(event.playerId, event.seconds);
          break;
        default:
          this.onOver();
          break;
      }
    }
  }

  private onOver(): void {
    if (this.sayOver) return;
    this.sayOver = true;
    this.audio?.music('results');
    this.audio?.play('whistle');
    this.world?.confetti(0, 5, this.state.config.raced ? -18 : -2, 90);
  }

  private onLight(light: StatueLight): void {
    if (light === 'green') {
      this.audio?.music('party');
      this.audio?.play('go');
      // The go cue is felt, not read: at the moment green comes up the player
      // is holding the phone, not staring at a lamp across the room.
      for (const racer of this.state.racers) {
        if (racer.present) session.vibrate(racer.id, [GO_PULSE_MS]);
      }
      return;
    }
    // The music stopping is the warning a room hears without looking.
    this.audio?.music(null);
    if (light === 'amber') {
      this.audio?.play('whoosh', 1);
      return;
    }
    this.audio?.play('whistle');
    this.audio?.play('knock', 1);
    this.view?.turned();
  }

  private storeGhost(playerId: number, seconds: number): void {
    this.registry.set(`${GHOST_KEY}:${playerId}`, seconds);
    session.log(`기록 P${playerId} ${seconds.toFixed(1)}초`);
  }

  /**
   * Load the record the ghost runs on, once, before the race starts.
   *
   * Applying one mid-race would move the marker the player is currently
   * chasing, and the finish line would compare the run against a time it was
   * not run against.
   */
  private loadGhost(): void {
    if (!this.state.config.ghost) return;
    if (this.state.ghostSeconds !== null || this.state.phase !== 'countdown') return;
    const first = this.state.racers[0];
    if (!first) return;
    const stored = this.registry.get(`${GHOST_KEY}:${first.id}`) as number | undefined;
    if (stored !== undefined) setGhost(this.state, stored);
  }

  /** Party needs somebody to race; everything else runs with one phone. */
  private requiredPlayers(): number {
    return this.mode === 'party' ? 2 : 1;
  }

  /**
   * What the game cannot proceed without, or null.
   *
   * The second case is this game's version of a grip: a phone that has never
   * sent a reading is one the red light cannot judge, and starting the
   * countdown for it would hand it a caught-or-not verdict from no data at all.
   * It is only checked before the start — a phone going quiet in the middle of
   * a race must not freeze the others.
   */
  private waitingMessage(): string | null {
    if (session.players.length === 0) return '폰을 연결해 줘';

    const present = session.presentPlayers.length;
    const needed = this.requiredPlayers();
    // Before the start only: a race that lost a phone must go on for the
    // players still holding theirs.
    const starting = this.state.phase === 'countdown';
    if (starting && present < needed) {
      return `폰 ${present}/${needed}대, 연결을 기다리는 중`;
    }

    if (starting) {
      const silent = session.presentPlayers.filter((player) => !this.heard.has(player.id));
      if (silent.length > 0) {
        return `${silent.map((player) => player.name).join(', ')} 폰을 들고 한 번 흔들어 줘`;
      }
    }
    return null;
  }

  protected override draw(dt: number): void {
    const { world, hud, view, extra, state } = this;
    if (!world || !hud || !view || !extra) return;
    const order = standings(state);
    view.update(dt, state, (id) => order.findIndex((racer) => racer.id === id) + 1);

    const { phase, config } = state;
    extra.show(phase, this.note());
    const people = session.players.map((player) => ({ id: player.id, key: avatarOf(player.id), name: player.name, color: player.color }));
    extra.practice(config.raced ? null : state, people, world.portraits);
    hud.hint(phase === 'finish' ? null : this.hintText(phase));

    if (phase === 'finish') {
      hud.showResults(this.finishText(), this.results(), world.portraits);
    } else {
      hud.showCards(config.raced ? this.cards() : [], world.portraits);
    }
    world.render(dt);
  }

  private cards(): CardInfo[] {
    return session.players.flatMap((player) => {
      const racer = findRacer(this.state, player.id);
      if (!racer) return [];
      const sub = !racer.present
        ? '연결 끊김'
        : racer.rank !== null
          ? `${racer.rank}등 ${racer.finishedAt?.toFixed(1)}초`
          : racer.frozenFor > 0
            ? `얼음 ${racer.frozenFor.toFixed(1)}초`
            : racer.stalled
              ? '신호 없음'
              : racer.caught > 0
                ? `잡힘 ${racer.caught}번`
                : '';
      return [
        {
          id: player.id,
          key: avatarOf(player.id),
          name: player.name,
          color: player.color,
          main: `${Math.floor(racer.progress)}m`,
          sub,
          out: !racer.present || racer.frozenFor > 0,
        },
      ];
    });
  }

  private results(): ResultRow[] {
    const raced = this.state.config.raced;
    const best = (id: number): number => {
      const racer = findRacer(this.state, id);
      return (racer && bestStops(racer, 1)[0]) ?? Infinity;
    };
    const order = raced ? standings(this.state) : [...this.state.racers].sort((a, b) => best(a.id) - best(b.id));
    // Whoever is home has a place by the rules; the rest go by what the screen says.
    const place = places(order, (a, b) =>
      raced
        ? a.finishedAt === null && b.finishedAt === null && Math.floor(a.progress) === Math.floor(b.progress)
        : best(a.id) === best(b.id),
    );
    return order.map((racer, i) => {
      const player = session.players.find((other) => other.id === racer.id);
      const stop = bestStops(racer, 3);
      return {
        id: racer.id,
        place: place[i]!,
        key: avatarOf(racer.id),
        name: player?.name ?? `P${racer.id}`,
        color: player?.color ?? '#ffc61a',
        main: raced
          ? racer.finishedAt !== null
            ? `${racer.finishedAt.toFixed(1)}초`
            : `${Math.floor(racer.progress)}m`
          : stop.length > 0
            ? `${stop[0]}ms`
            : '—',
        sub: raced ? `잡힘 ${racer.caught}번` : stop.length > 0 ? `최고 ${stop.join(' · ')}` : '한 번도 못 멈춤',
      };
    });
  }

  private finishText(): string {
    const state = this.state;
    if (!state.config.raced) return '연습 끝!';

    const winner = standings(state).find((racer) => racer.rank !== null);
    if (!winner) return '완주한 사람이 없어';
    const seconds = winner.finishedAt ?? state.clock;
    if (this.mode !== 'solo') return `${this.nameOf(winner.id)} 승리!`;
    // ghostSeconds is still the record this run was raced against: the new one
    // is only written to the registry, never applied mid-race.
    return state.ghostSeconds === null || seconds <= state.ghostSeconds
      ? `${seconds.toFixed(1)}초, 최고 기록!`
      : `${seconds.toFixed(1)}초 (최고 ${state.ghostSeconds.toFixed(1)}초)`;
  }

  private note(): string {
    const config = this.state.config;
    if (!config.raced) return `멈추기 연습\n빨간 선 아래까지 몇 ms?`;
    if (this.mode !== 'solo') return '';
    return this.state.ghostSeconds === null
      ? '첫 도전\n이번 기록이 유령이 돼'
      : `유령 기록\n${this.state.ghostSeconds.toFixed(1)}초`;
  }

  /** The one line that always says what to do now. */
  private hintText(phase: StatuePhase): string {
    const config = this.state.config;
    const absent = session.players.filter((player) => !player.present);
    const note =
      absent.length === 0
        ? ''
        : ` · ${absent.map((player) => player.name).join(', ')} 연결 끊김 (기록은 그대로)`;
    switch (phase) {
      case 'countdown':
        return `초록불이 켜지면 폰을 마구 흔들어${note}`;
      case 'green':
        return (config.raced ? '세게 흔들수록 빨리 달려!' : '마음껏 흔들어!') + note;
      case 'amber':
        return `올빼미가 돌아본다, 팔 멈춰!${note}`;
      default:
        return (config.raced ? '빨간불에 움직이면 뒤로 날아가!' : '꼼짝 마! 얼마나 빨리 멈추나') + note;
    }
  }

  protected override phoneView(player: SessionPlayer): ControllerView {
    const racer = findRacer(this.state, player.id);
    const { phase, config } = this.state;
    const base = { pad: 'classic' } as const;
    const progress = racer ? `${Math.floor(racer.progress / 10) * 10}m` : '';
    switch (phase) {
      case 'countdown':
        return { ...base, accent: player.color, headline: '준비', detail: '초록불이 켜지면 흔들기' };
      case 'finish':
        return { ...base, accent: player.color, labels: { A: '다시' }, headline: racer?.rank ? `${racer.rank}등!` : '끝', detail: 'A: 한 번 더' };
      default: {
        const caught = racer && racer.frozenFor > 0;
        const done = racer !== undefined && racer.finishedAt !== null;
        return {
          ...base,
          accent: LIGHT_ACCENT[phase],
          headline: done ? '도착!' : caught ? '얼음!' : phase === 'green' ? '흔들어!' : phase === 'amber' ? '멈춰…' : '꼼짝 마!',
          detail: config.raced ? progress : `${racer?.attempts.length ?? 0}/${config.attempts}번`,
        };
      }
    }
  }

  private nameOf(playerId: number): string {
    return session.players.find((player) => player.id === playerId)?.name ?? `P${playerId}`;
  }

  private report(): void {
    const state = this.state;
    const rates = state.racers
      .map((racer) => `P${racer.id} ${racer.rate.toFixed(0)}°/s ${Math.round(racer.progress)}`)
      .join(' ');
    session.status =
      `statue-race ${state.phase} ${this.mode}  ${state.clock.toFixed(1)}s  ` +
      `구간 ${state.segment}  ${rates}`;
  }

  override debugState(): unknown {
    return {
      scene: this.scene.key,
      mode: this.mode,
      phase: this.state.phase,
      racers: this.state.racers.length,
      stats: this.world?.stats() ?? null,
    };
  }

  protected override applyMute(muted: boolean): void {
    this.audio?.setMuted(muted);
  }

  protected override dispose(): void {
    this.audio?.dispose();
    this.hud?.dispose();
    this.world?.dispose();
    this.audio = this.hud = this.extra = this.world = this.view = null;
  }
}
