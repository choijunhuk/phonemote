import { avatarOf } from '../../avatars.js';
import type { GameAction } from '../../input/types.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { signed } from '../../ui/format.js';
import { FIGHTER_KEYS } from './brawl/types.js';
import { ToyScene } from './layer.js';
import { TableAudio } from './table/audio.js';
import { TableHud, type CardInfo, type ResultRow } from './table/hud.js';
import type { ToyWorld } from './table/world.js';
import type { TrayView } from './together/view.js';
import {
  ABANDON_SECONDS,
  AUTO_GRIP_SECONDS,
  MAX_TILT_DEG,
  biasDeg,
  createTable,
  drivingPlayers,
  leader,
  medalFor,
  readPose,
  readStillness,
  regrip,
  ringHold,
  ringRms,
  stepTable,
  syncPlayers,
  wobbleRms,
  type TableEvent,
  type TablePlayer,
  type TableState,
} from './tableState.js';

/**
 * Together Table: one tray, tilted by everybody at once.
 *
 * The rules are in tableState.ts and this scene owns none of them; the picture
 * is together/view.ts. It turns the rules' events into sound, vibration and
 * words, and does the one thing the rules cannot: it shows each hand its own
 * numbers, because the mean is a structure where a single drifting grip biases
 * the tray for everyone and nothing else would ever say whose it was.
 *
 * It reads `pose` and `stillness` and no other action, which is the whole
 * sensor story (ARCHITECTURE.md P4).
 */

/** Two rail knocks inside this are one knock; the ball can hit a corner twice. */
const RIM_GAP_MS = 90;
/** Seconds the end is looked at before the results cover it, and A starts over. */
const FINISH_LOOK = 1.6;

const TITLES = { practice: '기울기 보기', solo: '혼자', coop: '협동', versus: '줄다리기' } as const;

export class TogetherTable extends ToyScene {
  private state: TableState = createTable('practice');
  private world: ToyWorld | null = null;
  private view: TrayView | null = null;
  private hud: TableHud | null = null;
  private audio: TableAudio | null = null;
  private meter: HTMLElement | null = null;
  private cast = '';
  private lastRimAt = 0;
  private sinceOver = 0;

  constructor() {
    super('together-table');
  }

  protected async boot(layer: HTMLElement): Promise<void> {
    // Phaser hands back the same instance on a restart, so a run's state is
    // built here and never in a field.
    this.state = createTable(this.mode);
    this.world = null;
    this.view = null;
    this.cast = '';
    this.lastRimAt = 0;
    this.sinceOver = 0;
    this.sync();
    const stage = document.createElement('div');
    stage.className = 'arcade-pane';
    layer.append(stage);
    const hud = new TableHud(layer, '다 같이 상 기울이기');
    this.hud = hud;
    this.audio = new TableAudio();
    this.meter = hud.sticker('right');
    this.meter.style.whiteSpace = 'pre-line';
    this.meter.style.fontVariantNumeric = 'tabular-nums';
    // Practice prints two lines a player.
    if (this.mode === 'practice') this.meter.style.fontSize = 'calc(var(--u) * 2.1)';
    this.meter.hidden = true;
    hud.progress(0);

    const [{ ToyWorld }, { TrayView: View }] = await Promise.all([
      import('./table/world.js'),
      import('./together/view.js'),
    ]);
    if (this.hud !== hud) return;
    const world = new ToyWorld(stage);
    this.world = world;
    await world.load(FIGHTER_KEYS, (done) => hud.progress(done));
    if (this.world !== world) return;
    this.view = new View(world);
    this.seat();
    hud.progress(null);
    this.audio.music('party');
    this.audio.play('whistle');
  }

  /**
   * The rules keep every player they have ever seen, so somebody dropping out
   * or joining halfway costs the rest of the room nothing.
   */
  private sync(): void {
    syncPlayers(
      this.state,
      session.players.map((player) => ({ id: player.id, present: player.present })),
    );
  }

  private seat(): void {
    const players = session.players.slice(0, 4);
    const cast = players.map((player) => `${player.id}:${avatarOf(player.id)}:${player.color}`).join();
    if (cast === this.cast) return;
    this.cast = cast;
    this.view?.setCast(
      players.map((player, i) => ({ id: player.id, key: avatarOf(player.id), color: player.color, name: player.name, tag: `P${i + 1}` })),
    );
  }

  protected override onRoster(): void {
    this.sync();
    this.seat();
  }

  protected override onGameAction(action: GameAction): void {
    if (action.kind === 'pose') {
      readPose(this.state, action.playerId, action.up, this.time.now);
      return;
    }
    if (action.kind === 'stillness') {
      readStillness(this.state, action.playerId, action.steadyMs, action.stalled);
      return;
    }
    if (action.kind !== 'button_down' || action.button !== 'A' || !this.view) return;

    if (this.over()) {
      if (this.sinceOver > FINISH_LOOK) this.rematch();
      return;
    }

    // Re-levelling is A and not HOME. HOME leaves the game on every screen of
    // this console, and one game quietly meaning something else by it is how a
    // player across the room loses the only way out they can remember.
    regrip(this.state, action.playerId);
    this.audio?.play('move');
    session.vibrate(action.playerId, [30]);
    session.log(`기준 다시 P${action.playerId}`);
  }

  private over(): boolean {
    return this.state.phase === 'cleared' || this.state.phase === 'failed';
  }

  private rematch(): void {
    this.state = createTable(this.mode);
    this.sinceOver = 0;
    this.sync();
    this.view?.reset();
    this.hud?.hideResults();
    this.audio?.music('party');
    this.audio?.play('whistle');
  }

  protected override play(dt: number): void {
    // Nobody can play a tray they cannot see yet.
    if (!this.view) return;
    for (const event of stepTable(this.state, dt, this.time.now)) this.react(event);
    if (this.over()) {
      this.sinceOver += dt;
      this.returnToLobbyAfter(14);
    }
    const state = this.state;
    session.status =
      `together-table ${state.config.mode} ${state.phase}  ` +
      `판 x${state.table.x.toFixed(1)}° y${state.table.y.toFixed(1)}° ${state.tableRate.toFixed(0)}°/s  ` +
      `공 ${state.ball.x.toFixed(2)},${state.ball.y.toFixed(2)}  손 ${drivingPlayers(state).length}/${state.players.length}`;
  }

  /**
   * Every one of these comes off an event the rules returned. Deciding here that
   * a knock was hard enough to buzz, or that a hand was the roughest in the
   * room, would be a second set of rules quietly disagreeing with the first.
   */
  private react(event: TableEvent): void {
    const { audio, view, hud, state } = this;
    switch (event.kind) {
      case 'grip':
        audio?.play('pop');
        session.vibrate(event.playerId, [30]);
        session.log(`기준 잡음 P${event.playerId}`);
        break;
      case 'joined':
        session.log(`합류 P${event.playerId}`);
        break;
      case 'left':
        session.log(`이탈 P${event.playerId}`);
        break;
      case 'rim':
        if (this.time.now - this.lastRimAt >= RIM_GAP_MS) {
          this.lastRimAt = this.time.now;
          // Terminal speed is about 1.1 boards a second: as loud as it gets.
          audio?.play('knock', Math.min(1, event.speed / 1.1));
          view?.knock(event.speed);
        }
        break;
      case 'goal':
        view?.sink(state, 'goal');
        audio?.play('pop');
        audio?.play('great');
        if (event.playerId !== null) {
          session.vibrate(event.playerId, [40, 60, 120]);
          hud?.call(`${this.nameOf(event.playerId)} ${event.goals}골!`, 'good');
        }
        break;
      case 'trap':
        view?.sink(state, 'trap');
        audio?.play('splash');
        audio?.play('bad');
        for (const player of drivingPlayers(state)) session.vibrate(player.id, [25, 60, 25]);
        hud?.call('퐁당!', 'bad', state.config.seatGoals ? '공 다시' : undefined);
        break;
      case 'collapse':
        view?.collapse();
        audio?.play('boom');
        // The long pulse goes to the hand the rules blamed: the person who
        // shoved the tray is looking at their phone, not at the screen.
        if (event.playerId !== null) session.vibrate(event.playerId, [200]);
        this.vibrateRoom([25, 50, 25], event.playerId);
        hud?.call(
          '탑이 와르르!',
          'bad',
          event.playerId === null ? undefined : `${this.nameOf(event.playerId)} 너무 급해!`,
        );
        break;
      case 'course':
        audio?.play('whoosh', 1);
        audio?.play('go');
        hud?.call(state.course.label, 'cool', `${event.index + 1}번째 판`);
        session.log(`다음 코스 ${state.course.label}`);
        break;
      case 'cleared':
        view?.win(event.winner);
        audio?.play('great');
        audio?.play('cheer');
        audio?.music('results');
        hud?.call(event.winner === null ? '통과!' : `${this.nameOf(event.winner)} 승리!`, 'sun');
        this.vibrateRoom([40, 60, 140]);
        session.log(event.winner === null ? '통과' : `승리 P${event.winner}`);
        break;
      case 'failed':
        view?.lose();
        audio?.play('aww');
        audio?.music('results');
        hud?.call(event.reason === 'time' ? '시간 끝!' : event.reason === 'trap' ? '퐁당!' : '아무도 없네', 'bad');
        this.vibrateRoom([180]);
        session.log(`실패 (${event.reason})`);
        break;
    }
  }

  private vibrateRoom(pattern: number[], exceptId: number | null = null): void {
    for (const player of session.presentPlayers) {
      if (player.id !== exceptId) session.vibrate(player.id, pattern);
    }
  }

  private nameOf(playerId: number): string {
    return session.players.find((player) => player.id === playerId)?.name ?? `P${playerId}`;
  }

  protected override draw(dt: number): void {
    const { view, world } = this;
    if (!view || !world) return;
    view.update(this.state, dt);
    world.render(dt);
    this.drawHud();
  }

  private drawHud(): void {
    const { hud, state, world } = this;
    if (!hud || !world) return;
    this.showWaiting(this.blockingLine());
    if (this.over() && this.sinceOver > FINISH_LOOK) {
      if (this.meter) this.meter.hidden = true;
      this.showResults(hud, world);
      return;
    }
    hud.banner(state.course.label, this.clockLine());
    if (this.meter) {
      const lines = this.roomLines();
      this.meter.hidden = lines === '';
      if (this.meter.textContent !== lines) this.meter.textContent = lines;
    }
    const cards: CardInfo[] = session.players.slice(0, 4).map((player) => {
      const hand = state.players.find((other) => other.id === player.id);
      return {
        id: player.id,
        key: avatarOf(player.id),
        name: player.name,
        color: player.color,
        main: hand ? this.cardMain(hand) : '',
        sub: hand ? this.cardSub(hand) : '',
        out: !player.present,
      };
    });
    hud.showCards(cards, world.portraits);
    hud.hint(this.over() ? null : this.waitingLine());
  }

  private showResults(hud: TableHud, world: ToyWorld): void {
    const { state } = this;
    const versus = state.config.goalsToWin > 0;
    const best = leader(state);
    const rows: ResultRow[] = session.players.slice(0, 4).map((player) => {
      const hand = state.players.find((other) => other.id === player.id);
      const goals = hand?.goals ?? 0;
      return {
        id: player.id,
        key: avatarOf(player.id),
        name: player.name,
        color: player.color,
        place: versus ? 1 + state.players.filter((other) => other.goals > goals).length : 1,
        main: versus ? `${goals}골` : state.phase === 'cleared' ? '통과' : '실패',
        sub: versus ? '' : this.courseSummary(),
      };
    });
    rows.sort((a, b) => a.place - b.place);
    const title =
      state.phase === 'failed'
        ? `${state.courseIndex + 1}번째 판에서 실패`
        : versus && best
          ? `${this.nameOf(best.id)} 승리!`
          : '전부 통과!';
    hud.showResults(title, rows, world.portraits);
  }

  private courseSummary(): string {
    const state = this.state;
    return state.courseTimes
      .map((seconds, index) => {
        const course = state.config.courses[index];
        const medal = course ? medalFor(course, seconds) : null;
        const mark = medal === 'gold' ? ' 금' : medal === 'silver' ? ' 은' : medal === 'bronze' ? ' 동' : '';
        return `${seconds.toFixed(1)}초${mark}`;
      })
      .join(' · ');
  }

  private clockLine(): string {
    const state = this.state;
    const total = state.config.courses.length;
    const title = TITLES[state.config.mode];
    // The tug of war's course is already called by the mode's name.
    const parts: string[] = title === state.course.label ? [] : [title];
    if (total > 1) parts.push(`${state.courseIndex + 1}/${total}`);
    if (state.config.goalsToWin > 0) parts.push(`${state.config.goalsToWin}골 먼저`);
    // Survival inverts the clock, so the words have to invert with it.
    else if (state.course.seconds <= 0) parts.push(`${Math.floor(state.elapsed)}초`);
    else parts.push(`${state.course.onTimeout === 'clear' ? '버텨!' : '남은 시간'} ${Math.ceil(state.timeLeft)}초`);
    return parts.join(' · ');
  }

  /** What the game is waiting for, in one line, at all times. */
  private waitingLine(): string {
    const state = this.state;
    if (session.players.length === 0) return '폰을 연결해 줘';
    const names = (players: readonly TablePlayer[]): string => players.map((player) => this.nameOf(player.id)).join(', ');

    const absent = state.players.filter((player) => !player.present);
    if (absent.length > 0) return `${names(absent)} 다시 연결 중 — 남은 손으로 판은 계속 기울어`;

    if (state.phase === 'grip') {
      const waiting = state.players.filter((player) => player.present && !player.grip);
      if (waiting.length === 0) return '준비 완료!';
      const left = Math.max(0, AUTO_GRIP_SECONDS - state.gripFor);
      return `${names(waiting)} — 편하게 들고 잠깐 멈춰 (${left.toFixed(0)}초 뒤 자동)`;
    }
    if (state.pause > 0) return '공 다시 놓는 중…';

    // A phone that joined mid-match has no level yet and is told how to take
    // one, rather than that its signal is missing.
    const ungripped = state.players.filter((player) => !player.grip);
    if (ungripped.length > 0) return `${names(ungripped)} — 편하게 들고 잠깐 멈춰`;

    const driving = drivingPlayers(state).length;
    if (driving === 0) {
      const left = Math.max(0, ABANDON_SECONDS - state.idleFor);
      return `기울이는 폰이 없어 — 폰을 기울여 (${left.toFixed(0)}초 뒤 끝)`;
    }
    if (driving < state.players.length) {
      return `${names(state.players.filter((player) => !player.driving))} 신호 없음 — 나머지 ${driving}명이 잡고 있어`;
    }
    switch (state.config.mode) {
      case 'practice':
        return '공을 초록 원 안에! 화살표는 실제의 10배 · A: 기준 다시';
      case 'versus':
        return '내 이름 구멍에 구슬 넣기 · A: 기준 다시';
      case 'coop':
        return '초록 구멍으로! 판은 모두의 평균, 급하게 흔들면 탑이 무너져';
      default:
        return '초록 구멍으로! · A: 기준 다시';
    }
  }

  /** The overlay, for the two things that stop the game rather than slow it. */
  private blockingLine(): string | null {
    const state = this.state;
    if (this.over()) return null;
    if (session.players.length === 0) return '폰을 연결해 줘';
    const absent = state.players.filter((player) => !player.present);
    if (absent.length > 0) {
      return `${absent.map((player) => this.nameOf(player.id)).join(', ')} 연결 끊김\n점수와 기준은 그대로야`;
    }
    if (state.phase === 'grip') {
      const waiting = state.players.filter((player) => player.present && !player.grip);
      if (waiting.length === 0) return null;
      return `폰을 편하게 들고 잠깐 멈춰!\n${waiting.length}명 기다리는 중`;
    }
    return null;
  }

  /** The numbers that belong to the room rather than to one hand. */
  private roomLines(): string {
    const state = this.state;
    const config = state.config;
    if (config.showNumbers) {
      // Practice prints all of them: its answer is a number, and a player who
      // cannot see it cannot tell a bad attempt from one never measured.
      return [
        `판 좌우 ${signed(state.table.x)}° 앞뒤 ${signed(state.table.y)}° (최대 ${MAX_TILT_DEG}°)`,
        `판 속도 ${state.tableRate.toFixed(0)}°/s`,
        `원 안 ${(ringHold(state) * 100).toFixed(0)}% · 중심 거리 ${(ringRms(state) * 100).toFixed(0)}%`,
        ...state.players.map((player, i) => {
          if (!player.grip) return `P${i + 1} 기준 잡는 중`;
          const wobble = player.wobbleTime > 0 ? `${wobbleRms(player).toFixed(1)}°` : '—';
          return (
            `P${i + 1} 좌우 ${signed(player.tilt.x)}° 앞뒤 ${signed(player.tilt.y)}° · 속도 ${player.rate.toFixed(0)}°/s\n` +
            `     그립 ${(player.quality * 100).toFixed(0)}% · 치우침 ${biasDeg(player).toFixed(1)}° · 흔들림 ${wobble}`
          );
        }),
      ].join('\n');
    }
    if (config.collapseDegPerSecond > 0) {
      const full = Math.min(10, Math.round((state.tableRate / config.collapseDegPerSecond) * 10));
      return `탑 흔들림 ${'■'.repeat(full)}${'□'.repeat(10 - full)}\n무너짐 ${state.collapses}번`;
    }
    if (state.course.medals.length > 0) {
      const [gold, silver, bronze] = state.course.medals;
      return `금 ${gold}초\n은 ${silver}초\n동 ${bronze}초`;
    }
    return '';
  }

  private cardMain(player: TablePlayer): string {
    const { config, phase, seats } = this.state;
    if (!player.grip) return '…';
    if (config.goalsToWin > 0 && phase !== 'grip') {
      return seats.includes(player.id) ? `${player.goals}/${config.goalsToWin}골` : '도움';
    }
    return `${(player.share * 100).toFixed(0)}%`;
  }

  private cardSub(player: TablePlayer): string {
    if (!player.present) return '연결 끊김';
    if (!player.grip) return '멈추면 시작';
    if (player.stalled) return '신호 없음';
    if (!player.driving) return '대기';
    const { config } = this.state;
    if (config.collapseDegPerSecond > 0 && player.rate > config.collapseDegPerSecond * 0.6) return '너무 급해!';
    return config.goalsToWin > 0 ? `힘 ${(player.share * 100).toFixed(0)}%` : '내 힘';
  }

  protected phoneView(player: SessionPlayer): ControllerView {
    const { state } = this;
    const base = { pad: 'classic', accent: player.color } as const;
    const hand = state.players.find((other) => other.id === player.id);
    if (this.over()) {
      return {
        ...base,
        labels: { A: '다시' },
        headline: state.phase === 'failed' ? '실패…' : state.winner === null ? '통과!' : state.winner === player.id ? '이겼다!' : '졌다…',
        detail: 'A: 한 번 더 · HOME: 로비',
      };
    }
    const labels = { A: '기준 다시' };
    if (!hand?.grip) return { ...base, labels, headline: '잠깐 멈춰!', detail: '그 자세가 평평한 판이 돼' };
    const seated = state.config.seatGoals && state.seats.includes(player.id);
    return {
      ...base,
      labels,
      headline: '기울여!',
      detail: seated ? `내 구멍에 구슬 넣기 · ${hand.goals}골` : state.config.ringRadius > 0 ? '공을 원 안에' : '초록 구멍으로',
    };
  }

  protected applyMute(muted: boolean): void {
    this.audio?.setMuted(muted);
  }

  protected dispose(): void {
    this.view?.dispose();
    this.world?.dispose();
    this.hud?.dispose();
    this.audio?.dispose();
    this.world = null;
    this.view = null;
    this.hud = null;
    this.audio = null;
    this.meter = null;
  }

  override debugState(): unknown {
    const { phase, courseIndex, ball, table, collapses, winner } = this.state;
    return {
      scene: 'together-table',
      mode: this.mode,
      phase,
      course: courseIndex,
      ball: { x: Number(ball.x.toFixed(2)), y: Number(ball.y.toFixed(2)) },
      table: { x: Number(table.x.toFixed(1)), y: Number(table.y.toFixed(1)) },
      goals: this.state.players.map((player) => player.goals),
      collapses,
      winner,
      render: this.world?.stats(),
    };
  }
}
