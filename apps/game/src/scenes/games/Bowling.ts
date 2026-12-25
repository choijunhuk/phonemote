import { avatarOf } from '../../avatars.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { signed } from '../../ui/format.js';
import type { GameAction } from '../../input/types.js';
import type { BowlingHud } from './bowling/hud.js';
import { frameMarks } from './bowling/marks.js';
import type { BowlingView, Bowler } from './bowling/view.js';
import { ToyScene } from './layer.js';
import { seatOf } from './seats.js';
import type { TableAudio } from './table/audio.js';
import {
  MAX_SPEED,
  MIN_SPEED,
  PIN_COUNT,
  canThrow,
  createBowling,
  currentDrill,
  findPlayer,
  frameScores,
  leader,
  pressTrigger,
  readPose,
  readStillness,
  readSwing,
  release,
  standings,
  stepBowling,
  syncPlayers,
  upNext,
  type BowlingEvent,
  type BowlingPlayer,
  type BowlingState,
  type Trace,
  HARD_RATE,
  SOFT_RATE,
} from './bowlingState.js';

/**
 * Bowling: the wrist picks the stance, the trigger going up rolls the ball.
 *
 * Every rule is in bowlingState.ts. This draws what that module holds and turns
 * the events it returns into sound and vibration; it decides nothing about
 * pins, frames or turns (ARCHITECTURE.md 8), and it never sees a sensor frame
 * (P4).
 *
 * The picture is in bowling/view.ts (a lane on the desk) and bowling/hud.ts.
 * Practice gives everybody a lane; a match shares one and the toys take turns,
 * with every frame anybody has rolled kept on the sheet at the top.
 */

/** Seconds of the last pins falling and the party before the score sheet. */
const RESULTS_AFTER = 2.6;

export class Bowling extends ToyScene {
  private state!: BowlingState;
  private view: BowlingView | null = null;
  private hud: BowlingHud | null = null;
  private audio: TableAudio | null = null;
  private hushed = false;
  private overFor = 0;
  /** Who was last told their grip was too flat, so the reason stays on screen. */
  private flatRefused: number | null = null;

  constructor() {
    super('bowling');
  }

  protected async boot(layer: HTMLElement): Promise<void> {
    // Phaser hands back the same instance on a restart, so a state left in a
    // field would start the second match on the first one's tenth frame.
    this.state = createBowling(
      this.mode,
      session.presentPlayers.map((player) => player.id),
    );
    this.flatRefused = null;
    this.overFor = 0;

    const [{ BowlingView }, { BowlingHud }, { TableAudio }, { FIGHTER_KEYS }] = await Promise.all([
      import('./bowling/view.js'),
      import('./bowling/hud.js'),
      import('./table/audio.js'),
      import('./brawl/types.js'),
    ]);
    if (!layer.isConnected) return;
    const view = new BowlingView(layer);
    const hud = new BowlingHud(layer);
    const audio = new TableAudio();
    this.view = view;
    this.hud = hud;
    this.audio = audio;
    hud.progress(0);
    await view.load(FIGHTER_KEYS, (done) => hud.progress(done));
    if (this.hud !== hud) return;
    hud.progress(null);
    audio.setMuted(this.hushed);
  }

  protected override onLoaded(): void {
    // Anybody who came while the toys were loading.
    this.onRoster();
  }

  protected applyMute(muted: boolean): void {
    this.hushed = muted;
    this.audio?.setMuted(muted);
  }

  protected dispose(): void {
    this.view?.dispose();
    this.hud?.dispose();
    this.audio?.dispose();
    this.view = null;
    this.hud = null;
    this.audio = null;
  }

  protected override onGameAction(action: GameAction): void {
    switch (action.kind) {
      case 'pose':
        // Gravity, not angles: the stance is read off `up` so that a phone held
        // near vertical does not swing the reading by 1/cos(pitch).
        readPose(this.state, action.playerId, action.up, this.time.now);
        return;
      case 'stillness':
        this.react(readStillness(this.state, action.playerId, action, this.time.now));
        return;
      case 'release':
        this.react(
          release(this.state, action.playerId, action.rate, action.rotation, {
            rate: action.peakRate,
            agoMs: action.peakAgoMs,
          }),
        );
        return;
      case 'swing':
        // A player who never touches the trigger: the swing itself is the throw,
        // and deciding that is the module's rule, not this scene's.
        this.react(
          readSwing(this.state, action.playerId, action.peakRate, action.rotation, this.time.now),
        );
        return;
      case 'button_down':
        this.pressButton(action.playerId, action.button);
        return;
      default:
        return;
    }
  }

  protected play(dt: number): void {
    this.react(stepBowling(this.state, dt, this.time.now));
    if (this.state.over) {
      this.overFor += dt;
      this.returnToLobbyAfter(12 + RESULTS_AFTER);
    }
    const phases = this.state.players.map((player) => `P${player.id} ${player.phase}`).join(' ');
    session.status =
      `bowling ${this.state.config.mode}${this.state.over ? ' 종료' : ''}  ` +
      `${phases}  ${this.state.turn ? `차례 P${this.state.turn.seats[this.state.turn.index] ?? '-'}` : '동시'}`;
  }

  private pressButton(playerId: number, button: string): void {
    if (button === 'A' && this.state.over) {
      // Restarting without the mode would drop a versus match into practice,
      // because init() defaults anything it does not recognise.
      this.scene.restart({ mode: this.mode });
      return;
    }
    if (button !== 'TRIGGER') return;
    if (!canThrow(this.state, playerId)) {
      // A press that the rules refuse must not be silence: silence is what a
      // game that never saw the phone looks like.
      session.vibrate(playerId, [25, 60, 25]);
      session.log(`트리거 무시 P${playerId} (${this.refusalReason(playerId)})`);
      return;
    }
    this.react(pressTrigger(this.state, playerId));
  }

  private refusalReason(playerId: number): string {
    const player = findPlayer(this.state, playerId);
    if (!player) return '이 판에 없음';
    if (this.state.over) return '경기 종료';
    if (player.phase === 'grip') return '그립 설정 전';
    if (player.phase === 'done') return '다 던짐';
    if (this.state.config.turnBased && seatOf(this.state.seats, playerId) === null) {
      return '자리 없음, 다음 판부터';
    }
    return '자기 차례 아님';
  }

  /** Sound and vibration, which are the only things the rules cannot do. */
  private react(events: readonly BowlingEvent[]): void {
    for (const event of events) {
      switch (event.kind) {
        case 'grip_set':
          this.flatRefused = null;
          this.audio?.play('pick');
          this.view?.say(event.playerId, '준비!', '#8dff7a');
          session.vibrate(event.playerId, [40]);
          session.log(`그립 P${event.playerId} 품질 ${event.quality.toFixed(2)}`);
          break;
        case 'grip_refused':
          this.flatRefused = event.playerId;
          this.audio?.play('bad');
          // Pulses under 25 ms never survive an Android motor's spin-up, so a
          // refusal felt exactly like a phone that was not listening.
          session.vibrate(event.playerId, [25, 60, 25]);
          break;
        case 'armed':
          this.audio?.play('tick');
          session.vibrate(event.playerId, [30]);
          break;
        case 'released':
          this.playRelease(event.playerId, event.weak);
          // The design's rule, kept: a delivery too slow to read still rolls,
          // and the screen says so rather than looking like nothing happened.
          if (event.weak) this.view?.say(event.playerId, '너무 약해!', '#ffc61a');
          break;
        case 'gutter':
          // Its own low sound rather than a second whiff: the pins event that
          // follows it reports zero, and two failure noises on top of each
          // other read as one thing going wrong twice.
          this.audio?.play('aww');
          session.vibrate(event.playerId, [30, 60, 30]);
          this.hud?.call('아이고', 'bad', '거터에 빠졌어');
          this.view?.slump(event.playerId);
          session.log(`거터 P${event.playerId}`);
          break;
        case 'pins':
          if (event.down > 0) {
            this.audio?.play('hit', event.down / PIN_COUNT);
            if (event.down < PIN_COUNT && event.standing > 0) this.view?.say(event.playerId, `${event.down}개!`, '#ffc61a');
            session.vibrate(event.playerId, [Math.round(30 + event.down * 7)]);
          } else {
            this.audio?.play('bad');
            // A gutter ball has had its own word already.
            if (this.state.players.find((player) => player.id === event.playerId)?.traces[0]?.gutter !== true) {
              this.view?.say(event.playerId, '헛방!', '#ffc61a');
            }
          }
          session.log(`P${event.playerId} ${event.down}핀, ${event.standing}개 남음`);
          break;
        case 'strike':
          this.audio?.play('great');
          this.audio?.play('cheer');
          this.view?.cheer(event.playerId, true);
          this.hud?.call('스트라이크!', 'sun', this.nameOf(event.playerId));
          session.vibrate(event.playerId, [60, 40, 60, 40, 120]);
          break;
        case 'spare':
          this.audio?.play('great');
          this.view?.cheer(event.playerId, false);
          this.hud?.call('스페어!', 'good', this.nameOf(event.playerId));
          session.vibrate(event.playerId, [40, 50, 90]);
          break;
        case 'frame':
          this.audio?.play('move');
          session.log(`P${event.playerId} ${event.frame}프레임 종료, 합계 ${event.score}`);
          break;
        case 'drill_cleared':
          this.audio?.play('good');
          session.vibrate(event.playerId, [40, 60, 40]);
          this.view?.cheer(event.playerId, false);
          this.view?.say(event.playerId, `성공 ${event.clears}/${this.state.config.drillClears}`, '#8dff7a');
          session.log(`P${event.playerId} ${event.drill} 성공 ${event.clears}회`);
          break;
        case 'drill_next':
          this.audio?.play('pick');
          session.log(`P${event.playerId} 다음 드릴 ${event.drill ?? '없음, 종료'}`);
          break;
        case 'turn':
          this.audio?.play('pop');
          // The player whose turn it now is may well be looking at their phone
          // rather than at the television across the room.
          session.vibrate(event.playerId, [60]);
          break;
        case 'timed_out':
          this.audio?.play('buzzer');
          session.vibrate(event.playerId, [200]);
          this.hud?.call('시간 초과', 'bad', '다음 사람!');
          session.log(`P${event.playerId} 시간 초과, 다음 사람`);
          break;
        default:
          this.audio?.play('great');
          this.audio?.play('cheer');
          session.log('경기 종료');
          break;
      }
    }
  }

  /**
   * How hard the ball was rolled, read back off the throw the rules recorded
   * rather than recomputed here from the rate.
   */
  private playRelease(playerId: number, weak: boolean): void {
    const reading = findPlayer(this.state, playerId)?.lastThrow;
    const power = reading ? (reading.speed - MIN_SPEED) / (MAX_SPEED - MIN_SPEED) : 0;
    this.audio?.play('whoosh', power);
    session.vibrate(playerId, [Math.round(30 + power * 70)]);
    if (!reading) return;
    session.log(
      `릴리스 P${playerId} ${Math.round(reading.rate)}°/s 훅 ${reading.hook.toFixed(2)}` +
        `${weak ? ' (약함)' : ''}`,
    );
  }

  /**
   * The state keeps everybody it has ever seen, so a phone that dropped keeps
   * its frames and its score; a phone that joins mid-match gets a toy and is
   * told that it plays from the next match.
   */
  protected override onRoster(): void {
    const present = session.presentPlayers.map((player) => player.id);
    // Nobody was connected when this scene started, so there is no match yet to
    // protect: seating the first phones that arrive beats a versus screen whose
    // seats are empty and whose turn can never come round.
    if (this.state.seats.length === 0 && present.length > 0) {
      this.state = createBowling(this.mode, present);
    }
    this.react(
      syncPlayers(
        this.state,
        session.players.map((player) => ({ id: player.id, present: player.present })),
      ),
    );
  }

  protected draw(dt: number): void {
    const { view, hud, state } = this;
    if (!view || !hud) return;
    const bowlers: Bowler[] = state.players.map((player) => ({
      id: player.id,
      key: avatarOf(player.id),
      color: this.colorOf(player.id),
      label: `P${player.id}`,
    }));
    const knocks = view.update(state, bowlers, dt);
    if (knocks > 0) this.audio?.play('knock', Math.min(1, knocks / 4));
    this.audio?.music(state.over ? 'results' : state.config.frames > 0 ? 'sport' : 'focus');
    this.showWaiting(this.waitingMessage());

    if (state.over && this.overFor >= RESULTS_AFTER) {
      this.drawResults(hud, view);
      return;
    }
    hud.hideResults();

    const turn = state.turn?.seats[state.turn.index];
    const shooter =
      state.players.find((player) => player.phase === 'armed') ??
      state.players.find((player) => player.id === turn && player.phase === 'roll');
    if (shooter && (shooter.phase === 'armed' || (shooter.lastThrow?.rate ?? 0) > SOFT_RATE)) {
      const level = (rate: number): number => Math.min(1, Math.max(0, (rate - SOFT_RATE) / (HARD_RATE - SOFT_RATE)));
      const rolled = shooter.phase === 'roll';
      hud.meter(
        level(rolled ? (shooter.lastThrow?.rate ?? 0) : shooter.swingRate),
        rolled ? 0 : level(shooter.swingPeak),
      );
    } else hud.meter(null);

    if (state.config.diagnostics) {
      hud.scores(null);
      hud.practice(
        state.players.map((player) => ({
          name: this.nameOf(player.id),
          color: this.colorOf(player.id),
          status: this.laneStatus(player),
          // Four side by side have room for three throws each.
          lines: this.readingBlock(player, state.players.length > 2 ? 3 : 5),
        })),
      );
      hud.hint('폰 기울여 자리 잡고, 휘둘러 올리기 (또는 트리거 누르고 휘두르며 놓기)');
      return;
    }
    hud.practice([]);
    hud.scores(
      state.players
        .filter((player) => seatOf(state.seats, player.id) !== null)
        .map((player) => ({
          name: this.nameOf(player.id),
          color: this.colorOf(player.id),
          frames: player.frames,
          totals: frameScores(player.frames),
          score: player.score,
          active: !state.over && player.id === turn,
          away: !player.present,
        })),
      this.statusLine(),
    );
    hud.hint(state.over ? null : '폰 기울여 자리 잡고, 휘둘러 올리기 (또는 트리거 누르고 휘두르며 놓기)');
  }

  private drawResults(hud: BowlingHud, view: BowlingView): void {
    const { state } = this;
    hud.meter(null);
    hud.scores(null);
    hud.practice([]);
    hud.hint(null);
    const ranked = state.config.frames > 0 ? standings(state) : state.players;
    const best = leader(state);
    const title =
      state.config.frames === 0
        ? '연습 끝!'
        : ranked.length > 1 && best
          ? ranked.filter((player) => player.score === best.score).length > 1
            ? '공동 우승!'
            : `${this.nameOf(best.id)} 우승!`
          : `${best?.score ?? 0}점!`;
    hud.showResults(
      title,
      ranked.map((player) => ({
        id: player.id,
        // A tie shares the place.
        place: 1 + ranked.filter((other) => other.score > player.score).length,
        key: avatarOf(player.id),
        name: this.nameOf(player.id),
        color: this.colorOf(player.id),
        main: state.config.frames > 0 ? `${player.score}점` : '완료',
        sub:
          state.config.frames > 0
            ? `스트라이크 ${player.frames.flatMap((frame) => frameMarks(frame)).filter((mark) => mark === 'X').length} · 스페어 ${player.frames.flatMap((frame) => frameMarks(frame)).filter((mark) => mark === '/').length}`
            : `공 ${player.throws}개`,
      })),
      view.world.portraits,
      'A: 한 판 더   ·   HOME: 로비',
    );
  }

  private laneStatus(player: BowlingPlayer): string {
    if (!player.present) return '연결 끊김 — 기록은 그대로';
    const drill = currentDrill(this.state, player);
    if (!drill) return '드릴 끝!';
    return (
      `${drill.label}  성공 ${player.drillClears}/${this.state.config.drillClears}\n` +
      `시도 ${player.drillAttempts}/${this.state.config.drillAttempts}`
    );
  }

  /**
   * The practice screen's whole point: the numbers this player's own movement
   * produced, next to the path it produced them on. Somebody who cannot see
   * what their delivery measured cannot tell a bad ball from one the game never
   * saw, which is the complaint this project hears most.
   */
  private readingBlock(player: BowlingPlayer, keep: number): string[] {
    const lines = [`각도 ${player.aimDeg.toFixed(1)}° · 자리 ${player.standX.toFixed(2)} · 그립 ${player.gripQuality.toFixed(2)}`];
    if (player.traces.length === 0) return [...lines, '아직 굴린 공 없음'];
    return [...lines, ...player.traces.slice(0, keep).map((trace) => this.traceLine(trace))];
  }

  private traceLine(trace: Trace): string {
    const pins = trace.gutter ? '거터' : `${trace.pinsDown}핀`;
    return (
      `${trace.aimDeg.toFixed(1)}° · ${Math.round(trace.rate)}°/s · 훅 ${signed(trace.hook, 2)} · ` +
      `${pins}${trace.source === 'release' ? ' · 트리거' : ''}${trace.weak ? ' · 약함' : ''}`
    );
  }

  /** What the match is waiting for, in one line, always. */
  private statusLine(): string {
    const { state } = this;
    if (state.players.length === 0) return '폰을 기다리는 중';
    if (state.over) return '경기 끝!';
    const turn = state.turn?.seats[state.turn.index];
    const player = turn === undefined ? undefined : findPlayer(state, turn);
    if (!player || !state.turn) return '차례를 받을 폰을 기다리는 중';
    const left = Math.ceil(Math.max(0, state.config.turnSeconds - state.turn.elapsed));
    const who = this.nameOf(player.id);
    const next = upNext(player);
    const where = `${next.frame}프레임 ${next.ball}구`;
    switch (player.phase) {
      case 'grip':
        return `${who} 던질 자세로 폰 들기`;
      case 'aim':
        return `${who} 차례 · ${where} · ${left}초`;
      case 'armed':
        return `${who} 휘두르며 트리거 놓기!`;
      case 'roll':
        return `${who} 굴러간다…`;
      default:
        return `${who} 핀 정리 중`;
    }
  }

  /**
   * The overlay, for the two things that are not the game being slow: a phone
   * that is not answering, and a phone that has not said how it is being held.
   */
  private waitingMessage(): string | null {
    if (session.players.length === 0) {
      return '폰을 연결해\n(?fake=1 로 키보드 사용)';
    }
    // Only phones still inside their rejoin window. A player the session has
    // given up on keeps their score, but leaving "waiting for P2" across the
    // middle of the screen for the rest of the match is the frozen game this
    // overlay exists to rule out.
    const absent = this.state.players.filter(
      (player) => !player.present && session.players.some((entry) => entry.id === player.id),
    );
    if (absent.length > 0) {
      const who = absent.map((player) => this.nameOf(player.id)).join(', ');
      return `${who} 연결 대기 중\n점수와 프레임은 그대로야`;
    }
    if (this.flatRefused !== null) {
      return `${this.nameOf(this.flatRefused)}: 폰을 세워서 잡아\n눕혀 잡으면 손목을 틀어도 자리가 안 움직여`;
    }
    const gripping = this.state.players.filter((player) => player.phase === 'grip');
    if (gripping.length > 0) {
      const who = gripping.map((player) => this.nameOf(player.id)).join(', ');
      return `${who}: 던질 자세로 폰 들고 잠깐 멈춰\n그 자세가 기준 (${this.state.config.autoGripSeconds}초 뒤 자동)`;
    }
    return null;
  }

  protected phoneView(player: SessionPlayer): ControllerView {
    const { state } = this;
    const bowler = findPlayer(state, player.id);
    const base = { pad: 'classic', hold: 'remote', accent: player.color } as const;
    if (state.over) return { ...base, labels: { A: '한 판 더', B: ' ', TRIGGER: ' ' }, headline: `${bowler?.score ?? 0}점`, detail: 'A를 누르면 다시' };
    const labels = { A: ' ', B: ' ', TRIGGER: '던지기' };
    if (!bowler) return { ...base, labels, headline: '볼링', detail: '잠깐만 기다려' };
    if (bowler.phase === 'grip') return { ...base, labels, headline: '자세 잡기', detail: '던질 자세로 들고 멈춰' };
    if (bowler.phase === 'done') return { ...base, labels, headline: `${bowler.score}점`, detail: '다 던졌어' };
    if (!canThrow(state, player.id)) {
      const spectator = state.config.turnBased && seatOf(state.seats, player.id) === null;
      return { ...base, labels, headline: spectator ? '구경 중' : '기다려', detail: spectator ? '다음 판부터 같이 해' : `${bowler.score}점 · 내 차례 아님` };
    }
    return {
      ...base,
      labels,
      headline: bowler.phase === 'armed' ? '휘두르고 놓아!' : bowler.phase === 'aim' ? '네 차례!' : '굴러간다!',
      detail: '기울여 자리 · 누른 채 휘두르고 놓기',
    };
  }

  override debugState(): unknown {
    return {
      scene: this.scene.key,
      mode: this.mode,
      over: this.state?.over,
      turn: this.state?.turn?.seats[this.state.turn.index],
      players: this.state?.players.map((player) => ({ id: player.id, phase: player.phase, score: player.score, frames: player.frames.length })),
      stats: this.view?.world.stats(),
    };
  }

  private colorOf(playerId: number): string {
    return session.players.find((player) => player.id === playerId)?.color ?? '#98a0b3';
  }

  private nameOf(playerId: number): string {
    return session.players.find((player) => player.id === playerId)?.name ?? `P${playerId}`;
  }
}
