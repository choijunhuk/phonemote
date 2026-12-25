import { avatarOf } from '../../avatars.js';
import type { CanonicalVector, GameAction } from '../../input/types.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { FIGHTER_KEYS } from './brawl/types.js';
import { ToyScene } from './layer.js';
import type { FreezeHud, Gauge } from './freeze/hud.js';
import type { FreezeView } from './freeze/view.js';
import {
  alivePlayers,
  calibrate,
  createFreeze,
  everyoneReady,
  findPlayer,
  leader,
  readPose,
  startRound,
  stepFreeze,
  syncPlayers,
  type FreezeEvent,
  type FreezePlayer,
  type FreezeState,
} from './freezeState.js';
import { places } from './seats.js';
import type { TableAudio } from './table/audio.js';
import type { CardInfo, ResultRow, TableHud } from './table/hud.js';
import type { ToyWorld } from './table/world.js';

/**
 * Freeze Frame: the screen calls a pose, everyone has to hold it.
 *
 * Chosen as the second game because it is immune to every weakness this
 * platform actually has. It never asks when a swing happened, so detection
 * latency and recall do not matter. It never integrates anything, so drift does
 * not exist. It never needs to know which way the player is facing, which is
 * the one thing Chrome cannot tell us. All it reads is which way gravity
 * points, which is the most trustworthy number in the whole system.
 *
 * It is also the first thing here that a whole room plays at once.
 *
 * The rules live in freezeState.ts; this draws them (ARCHITECTURE.md 8).
 */

/** Where a grip is kept between scenes, so it is set once per session. */
const GRIP_KEY = 'freezeFrameGrip';

/** Practice stays wide: it is for learning the pose, not for being caught out. */
const TOLERANCE_PRACTICE = 40;

/** Above this the lives are not a count any more, they are "no limit". */
const MAX_HEART_GLYPHS = 6;

export class FreezeFrame extends ToyScene {
  private state: FreezeState = createFreeze();
  private world: ToyWorld | null = null;
  private view: FreezeView | null = null;
  private hud: TableHud | null = null;
  private extra: FreezeHud | null = null;
  private audio: TableAudio | null = null;
  private ticked = 0;

  constructor() {
    super('freeze-frame');
  }

  protected override async boot(layer: HTMLElement): Promise<void> {
    // A restarted scene is the same object with the same fields. Without a
    // fresh state the second game began at the last one's round number and
    // tolerance, with its calibration prompt already timed out — which looks
    // exactly like a game that starts already over.
    //
    // Practice never ends and never punishes: unlimited lives, no tightening,
    // and the angle on screen the whole time. It is where a player learns what
    // "화면을 바닥으로" actually means for the way they hold their phone.
    this.state =
      this.mode === 'practice'
        ? createFreeze({ hearts: 999, toleranceFloor: TOLERANCE_PRACTICE, freezeMsEnd: 600 })
        : createFreeze();
    this.ticked = 0;
    this.sync();

    const [{ ToyWorld }, { FreezeView }, { TableHud }, { FreezeHud }, { TableAudio }] = await Promise.all([
      import('./table/world.js'),
      import('./freeze/view.js'),
      import('./table/hud.js'),
      import('./freeze/hud.js'),
      import('./table/audio.js'),
    ]);
    if (!layer.isConnected) return;
    const world = new ToyWorld(layer);
    const hud = new TableHud(layer, '찰칵!');
    this.world = world;
    this.hud = hud;
    this.audio = new TableAudio();
    hud.progress(0);
    await world.load(FIGHTER_KEYS, (done) => hud.progress(done));
    if (this.world !== world) return;
    this.extra = new FreezeHud(hud);
    this.view = new FreezeView(world);
    hud.progress(null);
  }

  protected override onLoaded(): void {
    this.onRoster();
    this.audio?.music('focus');
  }

  /**
   * Scores, grips and lives live in the state, which keeps every player it
   * already knows: somebody joining must not cost the rest of the room its game.
   */
  private sync(): void {
    syncPlayers(
      this.state,
      session.players.map((player) => ({ id: player.id, present: player.present })),
    );
  }

  protected override onRoster(): void {
    this.sync();
    this.view?.cast(session.players.map((player) => ({ id: player.id, key: avatarOf(player.id), color: player.color })));
  }

  protected override onGameAction(action: GameAction): void {
    // Gravity rather than angles: the poses this game asks for include flat
    // and straight up, exactly where pitch and roll stop meaning anything
    // (ARCHITECTURE.md 5.8).
    if (action.kind === 'pose') {
      readPose(this.state, action.playerId, action.up, this.time.now);
      return;
    }
    if (action.kind !== 'button_down') return;
    if (action.button === 'A') this.pressA(action.playerId);
  }

  protected override play(dt: number): void {
    this.onEvents(stepFreeze(this.state, dt, this.time.now));
    this.syncGrips();
    this.countDown();
    if (this.state.phase === 'over') this.returnToLobbyAfter(10);
    this.report();
  }

  private countDown(): void {
    const { phase, timer } = this.state;
    const left = phase === 'holding' ? Math.ceil(timer) : 0;
    if (left === this.ticked) return;
    this.ticked = left;
    if (left === 1) this.audio?.play('tick');
  }

  /**
   * Grips outlive the scene.
   *
   * Being asked to calibrate again on every visit — after a lobby, after a
   * restart, after somebody else's phone reconnected — is a setup screen
   * standing between the player and the game they already set up once.
   */
  private syncGrips(): void {
    for (const player of this.state.players) {
      const key = `${GRIP_KEY}:${player.id}`;
      if (player.reference) {
        this.registry.set(key, player.reference);
        continue;
      }
      const stored = this.registry.get(key) as CanonicalVector | undefined;
      if (stored) {
        player.reference = stored;
        session.log(`기준 자세 P${player.id} (이전 설정 사용)`);
      }
    }
  }

  /** Sound and vibration, which are the only things the rules cannot do. */
  private onEvents(events: readonly FreezeEvent[]): void {
    for (const event of events) {
      switch (event.kind) {
        case 'lock':
          session.vibrate(event.playerId, [40]);
          this.audio?.play('coin');
          this.view?.locked(event.playerId, event.points);
          session.log(`고정 P${event.playerId} +${event.points}`);
          break;
        case 'miss':
          // Two short pulses for a miss, one long one for being knocked out:
          // the phone is where the player is looking, not the screen.
          session.vibrate(event.playerId, event.out ? [200] : [25, 60, 25]);
          this.view?.missed(event.playerId, event.out);
          break;
        case 'reveal':
          this.audio?.play('shutter');
          this.audio?.play(event.locked > 0 ? 'great' : 'aww');
          this.extra?.snap();
          this.hud?.call('찰칵!', event.locked > 0 ? 'sun' : 'bad', `${event.locked}명 성공`);
          break;
        case 'round':
          this.audio?.play('pick');
          session.log(
            `${event.round}라운드 ${this.state.pose.key} ` +
              `허용 ${this.state.tolerance.toFixed(0)}°`,
          );
          break;
        default:
          this.audio?.music('results');
          this.audio?.play('cheer');
          this.view?.celebrate();
          break;
      }
    }
  }

  /** A does double duty: set your grip before the game, restart it after. */
  private pressA(playerId: number): void {
    if (this.state.phase === 'over') {
      // The mode has to be handed back, or a rematch turns into the practice drill.
      this.scene.restart({ mode: this.mode });
      return;
    }
    if (!calibrate(this.state, playerId, true)) {
      if (this.state.flatWarning === playerId) {
        session.vibrate(playerId, [25, 60, 25]);
        this.audio?.play('bad');
      }
      return;
    }
    session.vibrate(playerId, [30]);
    this.audio?.play('good');
    session.log(`기준 자세 P${playerId}`);
    if (this.state.phase === 'ready' && everyoneReady(this.state)) {
      this.onEvents(startRound(this.state));
    }
  }

  protected override draw(dt: number): void {
    const { world, hud, view, extra, state } = this;
    if (!world || !hud || !view || !extra) return;
    view.update(dt, state);

    const { phase } = state;
    const waiting = session.players.length === 0;
    this.showWaiting(waiting ? '폰을 연결해 줘' : null);
    if (phase === 'over') {
      hud.showResults(this.winnerLine(), this.results(), world.portraits);
    } else {
      hud.banner(
        phase === 'ready' ? '기준 자세 잡기' : state.pose.label,
        phase === 'ready'
          ? '편하게 든 그 자세가 기준!'
          : `${state.round}라운드 · ${(state.freezeMs / 1000).toFixed(1)}초 버티기 · 오차 ${state.tolerance.toFixed(0)}°`,
      );
      hud.showCards(this.cards(), world.portraits);
    }
    hud.hint(phase === 'over' ? null : this.hintText());
    extra.timer(phase === 'holding' ? Math.max(0, state.timer / state.config.roundSeconds) : null);
    // Once the picture is taken, the word for it stands where the label was.
    extra.target(phase === 'over' || phase === 'reveal' ? null : world.onScreen(view.targetAnchor()));
    extra.show(phase === 'over' ? [] : this.gauges(world, view));
    world.render(dt);
  }

  private gauges(world: ToyWorld, view: FreezeView): Gauge[] {
    const { state } = this;
    return session.players.flatMap((player) => {
      const at = view.anchor(player.id);
      const mine = findPlayer(state, player.id);
      if (!at || !mine) return [];
      const holding = mine.held && !mine.locked;
      return [
        {
          id: player.id,
          color: player.color,
          text: this.gaugeText(mine),
          fill: mine.locked ? 1 : holding ? Math.min(1, (mine.dwell * 1000) / state.freezeMs) : mine.closeness,
          good: mine.locked || holding || (state.phase === 'ready' && mine.reference !== null),
          ...world.onScreen(at),
        },
      ];
    });
  }

  private gaugeText(player: FreezePlayer): string {
    if (!player.present) return '연결 끊김';
    if (player.out) return '탈락';
    if (!player.reference) return this.state.flatWarning === player.id ? '세워 줘!' : 'A 누르기';
    if (this.state.phase === 'ready') return '준비 완료';
    if (player.locked) return `성공 +${player.lockPoints}`;
    if (this.state.phase === 'reveal') return '놓쳤다';
    const off = `${player.offBy.toFixed(0)}°`;
    return player.held ? `버텨! ${off}` : off;
  }

  private cards(): CardInfo[] {
    const practice = this.mode === 'practice';
    return session.players.flatMap((player) => {
      const mine = findPlayer(this.state, player.id);
      if (!mine) return [];
      return [
        {
          id: player.id,
          key: avatarOf(player.id),
          name: player.name,
          color: player.color,
          main: `${mine.score}점`,
          sub: mine.out
            ? '탈락'
            : practice || mine.hearts > MAX_HEART_GLYPHS
              ? '연습'
              : '♥'.repeat(Math.max(0, mine.hearts)),
          out: mine.out || !mine.present,
        },
      ];
    });
  }

  private results(): ResultRow[] {
    const ranked = [...this.state.players].sort((a, b) => b.score - a.score);
    const place = places(ranked, (a, b) => a.score === b.score);
    return ranked.map((mine, i) => {
      const player = session.players.find((other) => other.id === mine.id);
      return {
        id: mine.id,
        place: place[i]!,
        key: avatarOf(mine.id),
        name: player?.name ?? `P${mine.id}`,
        color: player?.color ?? '#ffc61a',
        main: `${mine.score}점`,
        sub: mine.out ? '탈락' : `남은 ♥ ${mine.hearts}`,
      };
    });
  }

  private hintText(): string {
    const { state } = this;
    if (state.players.length === 0) return '폰을 연결해 줘 (?fake=1 로 키보드 사용)';
    const waiting = state.players.filter((player) => player.present && !player.reference).length;
    switch (state.phase) {
      case 'ready': {
        const flat = state.flatWarning;
        if (flat !== null) return `P${flat}: 폰을 세워서 들고 다시 A (눕히면 기울이기 자세가 안 나와)`;
        const auto = Math.max(0, Math.ceil(state.config.autoCalibrateSeconds - state.readyFor));
        return `폰을 편하게 들고 A · ${waiting}명 남음 · ${auto}초 뒤 자동`;
      }
      case 'holding': {
        const locked = state.players.filter((player) => player.locked).length;
        return `폰을 흰 틀에 맞추고 그대로! · ${locked}/${alivePlayers(state).length}명 성공`;
      }
      default:
        return `${state.round}라운드 결과`;
    }
  }

  private winnerLine(): string {
    const best = leader(this.state);
    if (!best) return '끝!';
    if (this.state.players.length === 1) return `${this.state.round - 1}라운드 버팀! ${best.score}점`;
    if (this.state.players.some((other) => other !== best && other.score === best.score)) return '동점!';
    const name = session.players.find((player) => player.id === best.id)?.name ?? `P${best.id}`;
    return `${name} 승리!`;
  }

  protected override phoneView(player: SessionPlayer): ControllerView {
    const mine = findPlayer(this.state, player.id);
    const base = { pad: 'classic', accent: player.color } as const;
    switch (this.state.phase) {
      case 'ready':
        return {
          ...base,
          labels: { A: '기준 잡기' },
          headline: mine?.reference ? '준비 완료' : this.state.flatWarning === player.id ? '폰을 세워 줘' : '편하게 들고 A',
          detail: '그 자세가 기준',
        };
      case 'over':
        return { ...base, labels: { A: '다시' }, headline: `${mine?.score ?? 0}점`, detail: 'A: 한 번 더' };
      default: {
        if (!mine || mine.out) return { ...base, headline: '탈락', detail: '구경하기' };
        const reveal = this.state.phase === 'reveal';
        return {
          ...base,
          accent: mine.locked || (mine.held && !reveal) ? '#2ed573' : player.color,
          headline: this.state.pose.label,
          detail: mine.locked ? `성공 +${mine.lockPoints}` : reveal ? '놓쳤다' : mine.held ? '그대로 버텨!' : '맞춰 봐',
        };
      }
    }
  }

  private report(): void {
    const { state } = this;
    const angles = state.players.map((player) => `P${player.id} ${player.offBy.toFixed(0)}°`).join(' ');
    session.status =
      `freeze-frame ${state.phase}  라운드 ${state.round}  자세 ${state.pose.key}  ` +
      `허용 ${state.tolerance.toFixed(0)}°  ` +
      `유지 ${(state.freezeMs / 1000).toFixed(1)}s  ${angles}`;
  }

  override debugState(): unknown {
    return {
      scene: this.scene.key,
      mode: this.mode,
      phase: this.state.phase,
      round: this.state.round,
      players: this.state.players.length,
      stats: this.world?.stats() ?? null,
    };
  }

  protected override applyMute(muted: boolean): void {
    this.audio?.setMuted(muted);
  }

  protected override dispose(): void {
    this.view?.dispose();
    this.audio?.dispose();
    this.hud?.dispose();
    this.world?.dispose();
    this.audio = this.hud = this.extra = this.world = this.view = null;
  }
}
