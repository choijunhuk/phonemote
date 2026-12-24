import { avatarOf } from '../../avatars.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import type { GameAction } from '../../input/types.js';
import { ToyScene } from './layer.js';
import type { SkiHud } from './ski/hud.js';
import type { SkiView, Skier } from './ski/view.js';
import type { TableAudio } from './table/audio.js';
import {
  EDGE_FULL_DEG,
  POOR_GRIP,
  createSki,
  findRacer,
  idealEdgeDeg,
  presentRacers,
  readPose,
  readStillness,
  recordedGhost,
  regrip,
  resultSeconds,
  skiConfigFor,
  standings,
  stepSki,
  syncRacers,
  type GhostRun,
  type Racer,
  type SkiDrill,
  type SkiEvent,
  type SkiState,
} from './skiState.js';

/**
 * Alpine Ski: the phone is the skier, and leaning it is the whole game.
 *
 * Every rule lives in skiState.ts. This scene feeds that module the gravity
 * readings arriving as GameActions, draws the state it hands back, and turns
 * the events it returns into sound and vibration. It decides nothing about the
 * race itself — not a gate, not a penalty, not a finish (ARCHITECTURE.md 8, P4).
 *
 * The picture is in ski/view.ts (a duvet slope on the desk) and ski/hud.ts.
 */

/** Where a best run is kept between visits, so a ghost survives the lobby. */
const GHOST_KEY = 'skiBest';

interface BestRun {
  readonly ghost: GhostRun;
  /** Elapsed plus penalties, which is what the record actually is. */
  readonly seconds: number;
}

/** Seconds of finish-line celebration before the score sheet covers it. */
const RESULTS_AFTER = 2.8;

/** Signed degrees, rounded, with the sign kept: it is which edge, not how much. */
function deg(value: number): string {
  const rounded = Math.round(value);
  if (rounded === 0) return '0°';
  return `${rounded > 0 ? '+' : '−'}${Math.abs(rounded)}°`;
}

export class Ski extends ToyScene {
  private state!: SkiState;
  /** Which practice drill is loaded. Races ignore it (skiConfigFor does). */
  private drill!: SkiDrill;
  private view: SkiView | null = null;
  private hud: SkiHud | null = null;
  private audio: TableAudio | null = null;
  private hushed = false;
  private finishedFor = 0;
  private counted = 0;
  /** Which side each racer's edge is on, to hear a turn change. */
  private readonly edgeSide = new Map<number, number>();
  /** The record this run is up against, seconds. */
  private record: number | null = null;

  constructor() {
    super('ski');
  }

  protected async boot(layer: HTMLElement): Promise<void> {
    // A restarted scene is the same object with the same fields, which is how
    // the lobby lost its QR code and a match its winner screen. Everything a
    // run owns is written here.
    this.drill = 'lane';
    this.startRun();

    const [{ SkiView }, { SkiHud }, { TableAudio }, { FIGHTER_KEYS }] = await Promise.all([
      import('./ski/view.js'),
      import('./ski/hud.js'),
      import('./table/audio.js'),
      import('./brawl/types.js'),
    ]);
    if (!layer.isConnected) return;
    const view = new SkiView(layer);
    const hud = new SkiHud(layer);
    const audio = new TableAudio();
    this.view = view;
    this.hud = hud;
    this.audio = audio;
    hud.progress(0);
    await view.load(FIGHTER_KEYS, (done) => hud.progress(done));
    if (this.hud !== hud) return;
    hud.progress(null);
    audio.setMuted(this.hushed);
    view.reset(this.state.config);
  }

  protected override onLoaded(): void {
    // Anybody who came while the toys were loading.
    this.syncRoster();
  }

  protected override onRoster(): void {
    // Scores, grips and distance live in the state, which keeps every racer it
    // already has: one phone joining must not restart the room's run.
    this.syncRoster();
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
        // Gravity, not angles: roll is an atan2 that blows up as the phone
        // stands on end, and this game is played by rolling the phone.
        readPose(this.state, action.playerId, action.up, this.time.now);
        return;
      case 'stillness':
        // A stalled phone is not a phone being held still, and only the input
        // layer can tell them apart.
        readStillness(
          this.state,
          action.playerId,
          action.steadyMs,
          action.stalled,
          this.time.now,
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
    this.react(stepSki(this.state, dt, this.time.now));

    const { state } = this;
    if (state.phase === 'ready' && state.countdown < state.config.countdownSeconds) {
      const count = Math.ceil(state.countdown);
      if (count !== this.counted && count > 0) {
        this.counted = count;
        this.hud?.call(String(count), 'sun');
        this.audio?.play('tick');
      }
    }
    for (const racer of state.racers) {
      const side = Math.abs(racer.edge) < 0.25 ? 0 : Math.sign(racer.edge);
      if (side !== 0 && side !== this.edgeSide.get(racer.id) && state.phase === 'run' && !racer.finished) {
        this.audio?.play('whoosh', racer.speed / 30);
      }
      if (side !== 0) this.edgeSide.set(racer.id, side);
    }
    // A run that ended while everyone had put their phone down would otherwise
    // sit there until somebody found the keyboard.
    if (state.phase === 'finish') {
      this.finishedFor += dt;
      this.returnToLobbyAfter(12 + RESULTS_AFTER);
    }

    const edges = state.racers
      .map((racer) => `P${racer.id} ${racer.edgeDeg.toFixed(0)}° y${racer.y.toFixed(0)}`)
      .join(' ');
    session.status = `ski ${state.phase} ${state.config.label}  t ${state.t.toFixed(2)}s  ${edges}`;
  }

  /**
   * Load a course and put the current room on the start line.
   *
   * Also the answer to A after a run and to B between drills: both want the
   * same course reloaded from the top, and both want the best ghost re-read,
   * because the run that just ended may have become it.
   */
  private startRun(): void {
    this.state = createSki(skiConfigFor(this.mode, this.drill), this.bestGhost());
    this.record = this.state.ghost?.seconds ?? null;
    this.finishedFor = 0;
    this.counted = 0;
    this.edgeSide.clear();
    this.hud?.hideResults();
    this.view?.reset(this.state.config);
    this.syncRoster();
  }

  private syncRoster(): void {
    syncRacers(
      this.state,
      session.players.map((player) => ({ id: player.id, present: player.present })),
    );
  }

  /** A is the re-zero, and after a run it is another run. */
  private pressButton(playerId: number, button: string): void {
    if (button === 'B' && this.state.config.timed) {
      this.hud?.call('지금은 안 돼', 'bad', '시간 경기 중에는 드릴 못 바꿔');
      this.audio?.play('bad');
      return;
    }
    if (button === 'B' && !this.state.config.timed) {
      // Only where there is no clock, which is the practice modes: swapping the
      // course under a race would throw away the time it was being run for.
      this.drill = this.drill === 'lane' ? 'gate' : 'lane';
      this.startRun();
      session.vibrate(playerId, [40]);
      session.log(`드릴 ${this.state.config.label}`);
      return;
    }
    if (button !== 'A') return;

    if (this.state.phase === 'finish') {
      this.startRun();
      session.vibrate(playerId, [40]);
      return;
    }
    if (!regrip(this.state, playerId, this.time.now)) {
      // No readings yet means the phone has not sent a single frame, so there
      // is nothing to buzz and nothing to zero.
      session.log(`재영점 실패 P${playerId} (센서 값 없음)`);
      return;
    }
    const racer = findRacer(this.state, playerId);
    const power = racer?.gripPower ?? 0;
    this.audio?.play('pick');
    this.view?.say(playerId, power < POOR_GRIP ? '세워서 A!' : '그립 OK', power < POOR_GRIP ? '#ff7a5c' : '#8dff7a');
    // A grip with no roll left in it is the failure the player has to be told
    // about here rather than halfway down the course, and it has to feel
    // different in the hand from a grip that was accepted.
    session.vibrate(playerId, power < POOR_GRIP ? [25, 60, 25] : [40]);
    session.log(`재영점 P${playerId} 여유 ${Math.round(power * 100)}%`);
  }

  /**
   * Sound and vibration, which are the only two things the rules cannot do.
   *
   * Every case here is driven by an event the module returned. Nothing in this
   * method looks at a gate, a corridor or a clock to decide what happened.
   */
  private react(events: readonly SkiEvent[]): void {
    const worded = new Set<string>();
    for (const event of events) {
      switch (event.kind) {
        case 'grip':
          this.audio?.play('pick');
          this.view?.say(event.playerId, '그립 OK', '#8dff7a');
          session.vibrate(event.playerId, event.power < POOR_GRIP ? [25, 60, 25] : [40]);
          session.log(`그립 P${event.playerId} 여유 ${Math.round(event.power * 100)}%`);
          break;
        case 'start':
          this.audio?.play('go');
          this.hud?.call('출발!', 'good');
          // In the hand, not on the screen: at the gate a racer is looking at
          // the course rather than at the countdown.
          for (const racer of presentRacers(this.state)) session.vibrate(racer.id, [60]);
          break;
        case 'gate':
          if (event.passed) {
            this.audio?.play('coin');
            session.vibrate(event.playerId, [30]);
          } else {
            this.audio?.play('knock', 1);
            this.audio?.play('bad');
            // A miss that costs seconds has to feel heavier than one that does
            // not, because in practice and after a stall it costs nothing.
            session.vibrate(event.playerId, event.penalty > 0 ? [40, 60, 120] : [25, 60, 25]);
          }
          this.view?.gate(event.index, event.passed, event.playerId);
          {
            const word = event.passed ? '통과!' : event.penalty > 0 ? `놓침 +${event.penalty.toFixed(0)}초` : '놓침';
            // Racers on one line get one word between them, not a smear of four.
            if (!worded.has(word)) {
              this.view?.say(event.playerId, word, event.passed ? '#8dff7a' : '#ff7a5c', event.passed ? 0.75 : 1);
              worded.add(word);
            }
          }
          break;
        case 'steering':
          // Both edges matter: losing steering is a thing the player has to
          // notice, and getting it back is the thing they are waiting for. The
          // return is silent because the first one of a run lands in the same
          // frame as the grip that caused it, and two ticks on top of each
          // other read as a fault rather than as a confirmation.
          if (event.lost) this.audio?.play('bad');
          else session.vibrate(event.playerId, [30]);
          break;
        case 'drift':
          this.audio?.play('buzzer');
          this.view?.say(event.playerId, 'A로 재영점!', '#ffc61a');
          session.vibrate(event.playerId, [25, 60, 25, 60, 25]);
          session.log(`그립 밀림 P${event.playerId} ${Math.round(event.edgeDeg)}°`);
          break;
        case 'finish': {
          this.audio?.play('great');
          this.audio?.play('cheer');
          this.view?.finish(event.playerId, findRacer(this.state, event.playerId)?.speed ?? 10);
          const total = event.seconds + event.penaltySeconds;
          if (this.state.config.timed) {
            const best = this.record !== null && total < this.record;
            this.hud?.call(best ? '신기록!' : '골인!', 'sun', `${this.nameOf(event.playerId)} ${total.toFixed(2)}초`);
          }
          session.vibrate(event.playerId, [200]);
          this.rememberGhost(event.playerId);
          session.log(
            `완주 P${event.playerId} ${event.seconds.toFixed(2)}초 ` +
              `(벌점 ${event.penaltySeconds.toFixed(0)}초)`,
          );
          break;
        }
        case 'retired':
          this.audio?.play('aww');
          this.view?.retire(event.playerId);
          this.hud?.call('아이고', 'bad', `${this.nameOf(event.playerId)} 리타이어`);
          session.vibrate(event.playerId, [200]);
          session.log(`리타이어 P${event.playerId}`);
          break;
        case 'over':
          this.audio?.play('great');
          break;
      }
    }
  }

  /** Keep this run only if it beat the one already stored. */
  private rememberGhost(playerId: number): void {
    if (!this.state.config.ghostEnabled) return;
    const ghost = recordedGhost(this.state, playerId);
    const racer = findRacer(this.state, playerId);
    const seconds = racer ? resultSeconds(racer) : null;
    if (!ghost || seconds === null) return;

    const key = `${GHOST_KEY}:${playerId}`;
    const best = this.registry.get(key) as BestRun | undefined;
    if (best && best.seconds <= seconds) return;
    this.registry.set(key, { ghost, seconds });
    session.log(`최고 기록 P${playerId} ${seconds.toFixed(2)}초`);
  }

  /**
   * The ghost to race, which is this phone's own best run.
   *
   * Only the time trial has one, and only one phone plays it, so the ghost
   * belongs to whoever is holding a phone right now. createSki drops it in
   * every other mode.
   */
  private bestGhost(): GhostRun | null {
    const owner = session.presentPlayers[0]?.id ?? session.players[0]?.id;
    if (owner === undefined) return null;
    const best = this.registry.get(`${GHOST_KEY}:${owner}`) as BestRun | undefined;
    return best?.ghost ?? null;
  }

  protected draw(dt: number): void {
    const { view, hud, state } = this;
    if (!view || !hud) return;
    const { config } = state;
    const skiers: Skier[] = state.racers.map((racer) => ({
      id: racer.id,
      key: avatarOf(racer.id),
      color: this.colorOf(racer.id),
      label: `P${racer.id}`,
    }));
    view.update(state, skiers, dt);
    this.audio?.music(state.phase === 'finish' ? 'results' : state.phase === 'run' ? 'sport' : 'focus');
    this.showWaiting(this.blockingMessage());

    if (state.phase === 'finish' && this.finishedFor >= RESULTS_AFTER) {
      this.drawResults(hud);
      return;
    }
    hud.banner(config.label, this.waitingLine());
    const lead = state.racers.reduce((most, racer) => Math.max(most, racer.y), 0);
    const left = `${Math.max(0, config.courseLength - lead).toFixed(0)} m`;
    if (config.timed) hud.time(`${state.t.toFixed(2)}초`, this.recordLine(left));
    else hud.time(left, '결승선까지\n시계 없이 연습');
    hud.showCards(
      state.racers.map((racer) => ({
        id: racer.id,
        key: avatarOf(racer.id),
        name: this.nameOf(racer.id),
        color: this.colorOf(racer.id),
        main: this.cardValue(racer),
        sub: this.cardSub(racer),
        out: racer.dnf || !racer.present,
      })),
      view.world.portraits,
    );
    const many = state.racers.length > 2;
    hud.gauges(
      state.racers.map((racer) => {
        const ideal = idealEdgeDeg(config, racer.y);
        const lines = this.cardDetail(racer, ideal);
        return {
          name: this.nameOf(racer.id),
          color: this.colorOf(racer.id),
          edge: racer.edgeDeg / EDGE_FULL_DEG,
          target: config.showsLine && state.phase === 'run' ? ideal / EDGE_FULL_DEG : null,
          text: (many ? [lines[0]] : lines).join('\n'),
          warning: this.warningFor(racer),
        };
      }),
    );
    hud.hint(
      (config.showsLine ? '폰을 좌우로 기울여 파란 선 따라가기' : '폰을 좌우로 기울여 깃발 사이로') +
        (config.timed ? '   ·   A: 그립 다시 잡기' : '   ·   A: 그립 다시 잡기   ·   B: 드릴 바꾸기'),
    );
  }

  private drawResults(hud: SkiHud): void {
    const { state, view } = this;
    if (!view) return;
    const { config } = state;
    hud.time(null);
    hud.gauges([]);
    hud.hint(null);
    const ranked = standings(state);
    const title = !config.timed
      ? '연습 끝!'
      : ranked[0] && resultSeconds(ranked[0]) !== null
        ? state.racers.length > 1
          ? `${this.nameOf(ranked[0].id)} 우승!`
          : '완주!'
        : '완주자 없음';
    hud.showResults(
      title,
      ranked.map((racer, i) => {
        const seconds = resultSeconds(racer);
        return {
          id: racer.id,
          place: i + 1,
          key: avatarOf(racer.id),
          name: this.nameOf(racer.id),
          color: this.colorOf(racer.id),
          main: config.timed
            ? seconds === null
              ? '기록 없음'
              : `${seconds.toFixed(2)}초`
            : `${racer.y.toFixed(0)} m`,
          sub: config.judgeGates
            ? `게이트 ${racer.gateResults.length - racer.missed}/${config.gates.length} · 벌점 +${racer.penaltySeconds.toFixed(0)}초`
            : racer.finished
              ? '끝까지 내려왔다'
              : '중간에 멈춤',
        };
      }),
      view.world.portraits,
      'A: 다시 달리기   ·   HOME: 로비',
    );
  }

  private recordLine(left: string): string {
    const ghost = this.state.ghostPos;
    const racer = this.state.racers[0];
    const lines = [`남은 거리 ${left}`];
    if (this.record !== null) lines.push(`최고 기록 ${this.record.toFixed(2)}초`);
    if (ghost && racer && this.state.phase === 'run') {
      const gap = ghost.y - racer.y;
      lines.push(`고스트보다 ${Math.abs(gap).toFixed(0)} m ${gap >= 0 ? '뒤' : '앞'}`);
    }
    return lines.join('\n');
  }

  private cardValue(racer: Racer): string {
    const { config } = this.state;
    if (config.timed) {
      const result = resultSeconds(racer);
      if (result !== null) return `${result.toFixed(2)}초`;
      if (racer.dnf) return '기록 없음';
      return `${(this.state.t + racer.penaltySeconds).toFixed(1)}초`;
    }
    // Practice leads with the number the player is actually producing.
    return `엣지 ${deg(racer.edgeDeg)}`;
  }

  private cardSub(racer: Racer): string {
    const { config } = this.state;
    if (racer.dnf) return '리타이어';
    if (!racer.present) return '연결 끊김';
    if (!config.judgeGates) return `${racer.y.toFixed(0)} m 내려옴`;
    const passed = racer.gateResults.length - racer.missed;
    const penalty = config.timed && racer.penaltySeconds > 0 ? ` · +${racer.penaltySeconds.toFixed(0)}초` : '';
    return `게이트 ${passed}/${config.gates.length}${penalty}`;
  }

  private cardDetail(racer: Racer, ideal: number): readonly string[] {
    const { config } = this.state;
    if (config.timed) {
      return [
        `속도 ${racer.speed.toFixed(1)} m/s · 엣지 ${deg(racer.edgeDeg)}`,
        `${this.placeLine(racer)} · 남은 ${Math.max(0, config.courseLength - racer.y).toFixed(0)} m`,
      ];
    }

    const first = config.showsLine
      ? `필요 ${deg(ideal)} · 차이 ${deg(racer.edgeDeg - ideal)} · ${racer.speed.toFixed(1)} m/s`
      : `속도 ${racer.speed.toFixed(1)} m/s`;
    const grip = `그립 여유 ${Math.round(racer.gripPower * 100)}%`;
    if (!config.judgeGates) return [first, grip];
    const last = racer.gateResults[racer.gateResults.length - 1];
    const lastLine =
      last === undefined
        ? '첫 게이트 전'
        : `${last.passed ? '통과' : '놓침'} ${last.offBy >= 0 ? '오른쪽' : '왼쪽'} ${Math.abs(last.offBy).toFixed(1)} m`;
    return [first, `${grip} · ${lastLine}`];
  }

  /** Where this racer stands, once there is anyone to stand against. */
  private placeLine(racer: Racer): string {
    const ghost = this.state.ghost;
    if (ghost && this.state.ghostPos) {
      const gap = this.state.ghostPos.y - racer.y;
      return `고스트 ${gap >= 0 ? '앞서' : '뒤져'} ${Math.abs(gap).toFixed(0)} m`;
    }
    const place = standings(this.state).findIndex((other) => other.id === racer.id) + 1;
    return `${place}위`;
  }

  /** The single most urgent thing wrong with this racer, or nothing. */
  private warningFor(racer: Racer): string | null {
    if (racer.dnf) return '리타이어 — 기록은 남아 있어';
    if (!racer.present) {
      const left = this.state.config.absentGraceSeconds - racer.absentSeconds;
      return `연결 끊김 — ${Math.max(0, left).toFixed(0)}초 뒤 리타이어`;
    }
    if (racer.finished) return null;
    if (racer.grip === null) return '폰을 편하게 들고 가만히 (또는 A)';
    if (!racer.steering) return '폰 응답을 기다리는 중';
    if (racer.driftWarning) return `그립이 밀렸어 ${deg(racer.edgeDeg)} — A로 재영점`;
    if (racer.gripPower < POOR_GRIP) return '폰이 너무 누웠어 — 세워 잡고 A';
    return null;
  }

  /**
   * The line that always says what the game is waiting for.
   *
   * A game that is waiting and a game that has frozen look identical from a
   * sofa. This is the difference.
   */
  private waitingLine(): string {
    const { state } = this;
    if (session.players.length === 0) return '로비 QR로 폰을 연결해';

    const present = presentRacers(state);
    if (present.length === 0) return '폰 응답을 기다리는 중 — 기록은 그대로야';

    if (state.phase === 'ready') {
      const missing = present.filter((racer) => racer.grip === null);
      if (missing.length > 0) {
        const auto = Math.max(0, state.config.autoStartSeconds - state.readyFor);
        return `${this.namesOf(missing)} 폰 들고 가만히 (${auto.toFixed(0)}초 뒤 자동 출발)`;
      }
      return `출발까지 ${Math.max(0, state.countdown).toFixed(1)}초`;
    }

    if (state.phase === 'run') {
      const gone = state.racers.filter((racer) => !racer.present && !racer.dnf && !racer.finished);
      if (gone.length > 0) {
        const worst = Math.min(...gone.map((racer) => racer.absentSeconds));
        const left = Math.max(0, state.config.absentGraceSeconds - worst);
        return `${this.namesOf(gone)} 폰 응답 없음 — ${left.toFixed(0)}초 더 기다릴게`;
      }
      const running = present.filter((racer) => !racer.finished).length;
      return running < state.racers.length ? `아직 ${running}명 내려오는 중` : '끝까지 달려!';
    }

    return '골인!';
  }

  /** What is standing between this room and a run, if anything. */
  private blockingMessage(): string | null {
    if (session.players.length === 0) return '폰을 연결해\n(?fake=1 로 키보드 사용)';

    const present = presentRacers(this.state);
    if (present.length === 0) return '폰 연결 대기 중…\n기록은 그대로야';

    if (this.state.phase === 'ready') {
      const missing = present.filter((racer) => racer.grip === null);
      if (missing.length > 0) return `${this.namesOf(missing)} 폰을 편하게 들고 가만히`;
    }
    return null;
  }

  protected phoneView(player: SessionPlayer): ControllerView {
    const racer = findRacer(this.state, player.id);
    const timed = this.state.config.timed;
    const done = this.state.phase === 'finish';
    return {
      pad: 'classic',
      hold: 'remote',
      accent: player.color,
      labels: { A: done ? '다시' : '그립', B: timed || done ? ' ' : '드릴' },
      headline: done ? '골인!' : racer?.finished ? '완주!' : racer?.dnf ? '리타이어' : '좌우로 기울여',
      detail: done
        ? 'A를 누르면 다시 달려'
        : this.state.phase === 'ready'
          ? '편하게 들고 가만히 있어'
          : '밀리면 A로 다시 잡아',
    };
  }

  override debugState(): unknown {
    return {
      scene: this.scene.key,
      mode: this.mode,
      phase: this.state?.phase,
      t: this.state?.t,
      drill: this.drill,
      racers: this.state?.racers.map((racer) => ({ id: racer.id, x: racer.x, y: racer.y, missed: racer.missed, finished: racer.finished, dnf: racer.dnf })),
      stats: this.view?.world.stats(),
    };
  }

  private colorOf(playerId: number): string {
    return session.players.find((player) => player.id === playerId)?.color ?? '#98a0b3';
  }

  private nameOf(playerId: number): string {
    return session.players.find((player) => player.id === playerId)?.name ?? `P${playerId}`;
  }

  private namesOf(racers: readonly Racer[]): string {
    return racers.map((racer) => this.nameOf(racer.id)).join(', ');
  }
}
