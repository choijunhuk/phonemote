import { avatarOf } from '../../avatars.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { signed } from '../../ui/format.js';
import type { GameAction } from '../../input/types.js';
import { FIGHTER_KEYS } from './brawl/types.js';
import type { GolfHud, MapInfo, Meter, PaneInfo } from './golf/hud.js';
import type { GolfView } from './golf/view.js';
import { ToyScene } from './layer.js';
import { places, seatOf } from './seats.js';
import type { TableAudio } from './table/audio.js';
import type { TableHud } from './table/hud.js';
import {
  HOLE_TERMS,
  RANGE_FLAGS_M,
  applyStroke,
  applySwing,
  cardOf,
  createGolf,
  dispersionOf,
  distanceToPin,
  findPlayer,
  holeFor,
  leaderboard,
  powerOf,
  puttBand,
  readPose,
  readStillness,
  setClub,
  setDrill,
  setGrip,
  shooter,
  stepGolf,
  syncPlayers,
  termFor,
  type Club,
  type GolfEvent,
  type GolfMode,
  type GolfPlayer,
  type GolfState,
  type Lie,
  type RefusedReason,
} from './golfState.js';

/**
 * Golf: the scene that shows golfState and turns its events into sound.
 *
 * Every rule is in golfState.ts (ARCHITECTURE.md 8). Nothing here decides
 * whether a shot counted, how far it went or whose turn it is; golf/view.ts
 * draws the course to the rules' metres and golf/hud.ts prints their numbers.
 * The numbers on the cards are the plan and the record the rules built, not a
 * second calculation off the same action.
 */

/**
 * The same course every time.
 *
 * The design asks for a fixed seed so a round can be replayed hole for hole; a
 * clock-derived seed would make "the same course again" impossible to offer.
 */
const COURSE_SEED = 7;

/** The top of the backstroke bar, degrees, unless the putt asks for more. */
const BAR_MAX_DEG = 60;
/** A putt is not struck hard, and plan.power is 0 for one by definition. */
const PUTT_FEEDBACK = 0.25;
/** A screen divides into four, and no mode seats more. */
const SEATS = 4;
/** Seconds the last putt is looked at before the results cover it. */
const FINISH_LOOK = 3.5;
const NOTE_S = 2;

const CLUB_ORDER: readonly Club[] = ['driver', 'iron', 'wedge', 'putter'];

const CLUB_NAMES: Record<Club, string> = {
  driver: '드라이버',
  iron: '아이언',
  wedge: '웨지',
  putter: '퍼터',
};

const LIE_NAMES: Record<Lie, string> = {
  tee: '티',
  fairway: '페어웨이',
  rough: '러프',
  bunker: '벙커',
  green: '그린',
};

/**
 * Every refusal reaches the screen.
 *
 * A shot that is dropped in silence is indistinguishable from one the detector
 * never saw, and the room reads the second as a broken game — the reason
 * golfState reports a reason at all rather than returning nothing.
 */
const REFUSED_TEXT: Record<RefusedReason, string> = {
  not_your_turn: '아직 네 차례 아니야',
  no_grip: '먼저 가만히 잡아',
  ball_moving: '공이 굴러가는 중',
  green_needs_putt: '그린에선 살살 퍼팅',
  too_small: '너무 살짝!',
  hole_finished: '이 홀은 끝났어',
};

const metres = (m: number): string => (m < 10 ? `${m.toFixed(1)}m` : `${Math.round(m)}m`);
const side = (value: number): string => (value >= 0 ? '오른쪽' : '왼쪽');

export class Golf extends ToyScene {
  private state: GolfState = createGolf({ mode: 'practice' });
  private view: GolfView | null = null;
  private hud: TableHud | null = null;
  private board: GolfHud | null = null;
  private audio: TableAudio | null = null;
  private readonly notes = new Map<number, { text: string; left: number }>();
  private seated = '';
  private overFor = 0;

  constructor() {
    super('golf');
  }

  /**
   * The lobby's mode key, as a golf mode.
   *
   * coop and party are not in golf's registry entry, so they only arrive from a
   * direct start; practice is the one mode it is safe to land in, because it
   * has no card to get wrong and no turn to be stuck on.
   */
  private golfMode(): GolfMode {
    if (this.mode === 'versus') return 'versus';
    if (this.mode === 'solo') return 'solo';
    return 'practice';
  }

  protected override async boot(layer: HTMLElement): Promise<void> {
    // Seats freeze here, from the roster as it stands now: a phone that arrives
    // mid-round is a spectator until the next game rather than a player who
    // pushes everybody else down a seat (seats.ts).
    this.state = createGolf({
      mode: this.golfMode(),
      playerIds: session.players.slice(0, SEATS).map((player) => player.id),
      seed: COURSE_SEED,
    });
    this.notes.clear();
    this.seated = '';
    this.overFor = 0;

    const [{ TableHud: Hud }, { TableAudio: Audio }, { GolfHud: Board }, { GolfView: View }] = await Promise.all([
      import('./table/hud.js'),
      import('./table/audio.js'),
      import('./golf/hud.js'),
      import('./golf/view.js'),
    ]);
    if (!layer.isConnected) return;
    const stage = document.createElement('div');
    stage.className = 'arcade-pane';
    layer.append(stage);
    const board = new Board(layer);
    const hud = new Hud(layer, '데스크 골프');
    hud.box.prepend(board.box);
    hud.progress(0);
    this.hud = hud;
    this.board = board;
    this.audio = new Audio();
    const view = new View(stage);
    this.view = view;
    // All of them: whoever takes a seat halfway through may be any toy.
    await view.load(FIGHTER_KEYS, (done) => hud.progress(done));
    if (this.view !== view) return;
    hud.progress(null);
    this.seat();
    this.audio.music('sport');
  }

  private seat(): void {
    const players = session.players.slice(0, SEATS);
    // The roster is merged into the state, never used to rebuild it: a phone
    // that drops for two seconds keeps its grip, its ball and its card (D48).
    this.apply(
      syncPlayers(
        this.state,
        players.map((player) => ({ id: player.id, present: player.present })),
      ),
    );
    const cast = players.map((player) => `${player.id}:${avatarOf(player.id)}`).join();
    if (cast === this.seated) return;
    this.seated = cast;
    this.view?.build(
      players.map((player) => ({ id: player.id, key: avatarOf(player.id), name: player.name, color: player.color })),
      this.state.config.mode === 'practice',
    );
  }

  protected override onRoster(): void {
    this.seat();
  }

  protected override onGameAction(action: GameAction): void {
    if (!this.view) return;
    switch (action.kind) {
      case 'pose':
        // Gravity, never yaw: aim is a roll against the player's own grip, so a
        // phone that has drifted forty degrees since the last HOME aims the
        // same as one that has not.
        readPose(this.state, action.playerId, action.up, this.time.now);
        return;
      case 'stillness':
        this.apply(
          readStillness(this.state, action.playerId, {
            rate: action.rate,
            steadyMs: action.steadyMs,
            stalled: action.stalled,
          }),
        );
        return;
      case 'swing':
        this.apply(
          applySwing(this.state, action.playerId, {
            peakRate: action.peakRate,
            rotation: action.rotation,
            durationMs: action.durationMs,
            timestamp: action.timestamp,
          }),
        );
        return;
      case 'stroke':
        this.apply(
          applyStroke(this.state, action.playerId, {
            angleDeg: action.angleDeg,
            durationMs: action.durationMs,
            peakRate: action.peakRate,
            reversedFromPrevious: action.reversedFromPrevious,
            timestamp: action.timestamp,
          }),
        );
        return;
      case 'button_down':
        this.press(action.playerId, action.button);
        return;
      default:
        return;
    }
  }

  private press(playerId: number, button: string): void {
    if (button === 'A') {
      if (this.state.phase === 'over') {
        // The mode is handed back deliberately. scene.restart() with no data
        // re-inits at the default, so a versus round would restart as practice
        // and take the seats with it.
        if (this.overFor > FINISH_LOOK) this.scene.restart({ mode: this.mode });
        return;
      }
      this.apply(setGrip(this.state, playerId, this.time.now));
      return;
    }
    if (button === 'B') {
      const before = this.state.drill;
      setDrill(this.state, before === 'range' ? 'putting' : 'range');
      if (this.state.drill === before) {
        this.note(playerId, '연습에서만 바꿀 수 있어');
        return;
      }
      this.audio?.play('pick');
      session.log(`연습 화면 ${this.state.drill === 'range' ? '레인지' : '퍼팅 그린'}`);
      return;
    }
    if (button === 'PLUS') this.cycleClub(playerId, 1);
    if (button === 'MINUS') this.cycleClub(playerId, -1);
  }

  private cycleClub(playerId: number, step: number): void {
    const player = findPlayer(this.state, playerId);
    if (!player) return;
    const index = CLUB_ORDER.indexOf(player.club);
    const next = CLUB_ORDER[(index + step + CLUB_ORDER.length) % CLUB_ORDER.length];
    if (!next) return;
    setClub(this.state, playerId, next);
    this.audio?.play('move');
    this.note(playerId, CLUB_NAMES[next]);
  }

  protected play(dt: number): void {
    this.apply(stepGolf(this.state, dt));
    for (const [id, note] of this.notes) {
      note.left -= dt;
      if (note.left <= 0) this.notes.delete(id);
    }
    // Never a dead screen: a round that ended while everybody had put their
    // phone down would otherwise sit there until somebody found the keyboard.
    if (this.state.phase === 'over') {
      this.overFor += dt;
      this.returnToLobbyAfter(25);
    }
    const { state } = this;
    session.status =
      `golf ${state.config.mode} ${state.phase}  ` +
      (state.config.mode === 'practice' ? `연습 ${state.drill}  ` : `${state.hole}/${state.config.holes}홀  `) +
      `차례 ${shooter(state) ?? '-'}  ` +
      state.players
        .map((p) => `P${p.id} ${p.strokes}타 ${p.lie} ${p.ball.x.toFixed(1)},${p.ball.y.toFixed(1)}`)
        .join('  ');
  }

  private note(playerId: number, text: string): void {
    this.notes.set(playerId, { text, left: NOTE_S });
  }

  /**
   * Sound and vibration, which are the only two things the rules cannot do.
   *
   * Driven entirely by the events handed back: nothing here re-decides whether
   * a shot was good, and every branch reads a field off the event it was given.
   */
  private apply(events: readonly GolfEvent[]): void {
    const { audio, view } = this;
    for (const event of events) {
      switch (event.kind) {
        case 'grip':
          audio?.play('pick');
          session.vibrate(event.playerId, [30]);
          session.log(`그립 ${this.nameOf(event.playerId)}`);
          break;
        case 'struck': {
          const plan = event.plan;
          const putt = plan.kind === 'putt';
          const strength = putt ? PUTT_FEEDBACK : plan.power;
          audio?.play(putt ? 'knock' : 'hit', strength);
          if (!putt) audio?.play('whoosh', strength);
          // Under 25 ms an Android motor never spins up, so a soft shot and a
          // dead phone felt identical in the hand.
          session.vibrate(event.playerId, [Math.round(25 + strength * 55)]);
          view?.struck(event.playerId, putt);
          if (!putt && plan.power >= 0.9) view?.pop(event.playerId, '나이스 샷!', '#ffc61a');
          session.log(
            `${this.nameOf(event.playerId)} ${CLUB_NAMES[plan.club]} ` +
              `${Math.round(plan.peakRate)}°/s 페이스 ${plan.faceDeg.toFixed(1)}° ` +
              `캐리 ${Math.round(plan.carryM)}m`,
          );
          break;
        }
        case 'landed':
          view?.landed(event.playerId, event.lie);
          audio?.play('land', event.lie === 'bunker' ? 0.9 : 0.5);
          if (event.lie === 'bunker') view?.pop(event.playerId, '벙커!', '#ffe08a');
          else if (event.lie === 'green') view?.pop(event.playerId, '온 그린!', '#8dff8d');
          break;
        case 'rested':
          view?.rested(event.playerId);
          if (!event.record.holed) audio?.play('tick');
          break;
        case 'refused':
          audio?.play('bad');
          session.vibrate(event.playerId, [25, 60, 25]);
          this.note(event.playerId, REFUSED_TEXT[event.reason]);
          break;
        case 'holed': {
          const good = event.strokes <= event.par;
          const term = HOLE_TERMS[event.term];
          audio?.play('coin');
          audio?.play(good ? 'cheer' : 'aww');
          session.vibrate(event.playerId, [40, 60, 140]);
          view?.react(event.playerId, good);
          view?.holed(event.playerId);
          this.hud?.call(
            event.strokes === 1 ? '홀인원!' : `${term}!`,
            good ? 'sun' : 'cool',
            `${this.nameOf(event.playerId)} ${event.strokes}타${event.conceded ? ' (컨시드)' : ''}`,
          );
          session.log(`${this.nameOf(event.playerId)} ${event.strokes}타 (파 ${event.par}) ${term}`);
          break;
        }
        case 'picked_up':
          audio?.play('aww');
          view?.react(event.playerId, false);
          this.hud?.call('여기까지!', 'bad', `${this.nameOf(event.playerId)} ${event.strokes}타로 픽업`);
          break;
        case 'turn':
          audio?.play('move');
          // The phone is where the player is looking, not the screen.
          session.vibrate(event.playerId, [40]);
          break;
        case 'target':
          audio?.play('good');
          session.vibrate(event.playerId, [40, 60, 140]);
          view?.react(event.playerId, true);
          view?.holed(event.playerId);
          this.note(event.playerId, `쏙! 다음은 ${metres(event.distanceM)}`);
          break;
        case 'hole_started':
          audio?.play('whistle');
          this.hud?.call(`${event.hole}번 홀`, 'cool', `파 ${event.par}`);
          session.log(`${event.hole}홀 파 ${event.par}`);
          break;
        case 'hole_over':
          audio?.play('good');
          break;
        default:
          audio?.play('cheer');
          audio?.music('results');
          break;
      }
    }
  }

  private nameOf(playerId: number): string {
    const player = session.players.find((entry) => entry.id === playerId);
    if (player) return player.name;
    return `P${seatOf(this.state.seats, playerId) ?? playerId}`;
  }

  private colorOf(playerId: number): string {
    return session.players.find((entry) => entry.id === playerId)?.color ?? '#98a0b3';
  }

  protected draw(dt: number): void {
    const { view, hud, board, state } = this;
    if (!view || !hud || !board) return;
    view.render(state, dt);

    const missing = state.seats.filter(
      (id) => !session.players.some((player) => player.id === id && player.present),
    );
    // The overlay covers the middle, so it goes up only when nothing can happen.
    if (state.players.length === 0) this.showWaiting('휴대폰을 연결하면 바로 시작해');
    else if (state.config.turnBased && missing.length > 0 && state.phase !== 'over') {
      this.showWaiting(`${missing.map((id) => this.nameOf(id)).join(', ')} 휴대폰 기다리는 중 (점수는 그대로)`);
    } else this.showWaiting(null);

    const results = state.phase === 'over' && this.overFor > FINISH_LOOK;
    board.hide(results);
    board.box.toggleAttribute('data-between', state.phase === 'hole_over');
    if (results) {
      this.results(hud, view);
      return;
    }

    const practice = state.config.mode === 'practice';
    const focus = view.focused ?? shooter(state) ?? state.players[0]?.id ?? null;
    const shown = practice
      ? state.players.slice(0, SEATS)
      : state.players.filter((player) => player.id === focus);
    board.show(
      view.rects().slice(0, shown.length),
      shown.map((player) => this.paneOf(player)),
      view.portraits,
    );
    const pinned = practice ? null : findPlayer(state, focus ?? -1);
    board.marker(pinned ? view.pinMarker(state) : null, pinned ? `⛳ ${metres(distanceToPin(state, pinned))}` : '');
    board.cards(
      practice
        ? []
        : state.seats.flatMap((id) => {
            const player = findPlayer(state, id);
            if (!player) return [];
            const card = cardOf(state, player);
            return [
              {
                key: avatarOf(id),
                name: this.nameOf(id),
                color: this.colorOf(id),
                strokes: player.holedOut ? `${player.strokes}타 ✓` : `${player.strokes}타`,
                total: card.holesPlayed === 0 ? '-' : card.toPar === 0 ? 'E' : signed(card.toPar, 0),
                active: shooter(state) === id && state.phase !== 'hole_over',
                away: !player.present,
              },
            ];
          }),
      view.portraits,
    );
    this.words(hud);
  }

  /** The heading and the line that says what the game is waiting for. */
  private words(hud: TableHud): void {
    const { state } = this;
    const config = state.config;
    if (config.mode === 'practice') {
      hud.banner(
        state.drill === 'range' ? '드라이빙 레인지' : '퍼팅 그린',
        state.drill === 'range' ? `깃발 ${RANGE_FLAGS_M.join(' · ')}m · B: 퍼팅` : '거리 사다리 2 · 5 · 10m · B: 레인지',
      );
      hud.hint(
        state.drill === 'range'
          ? '휘두르면 날아가. 손목이 비틀리면 휘어져 · + − 클럽 바꾸기'
          : '뒤로 뺀 각도가 거리야. 초록 칸에서 되돌려!',
      );
      return;
    }
    const hole = state.course[state.hole - 1];
    if (!hole) return;
    if (state.phase === 'over') {
      hud.banner('라운드 끝!');
      hud.hint(null);
      return;
    }
    if (state.phase === 'hole_over') {
      hud.banner(
        `${state.hole}번 홀 끝 (파 ${hole.par})`,
        state.seats
          .map((id) => {
            const strokes = findPlayer(state, id)?.card[state.hole - 1] ?? null;
            return strokes === null
              ? `${this.nameOf(id)} 기록 없음`
              : `${this.nameOf(id)} ${strokes}타 ${HOLE_TERMS[termFor(strokes, hole.par)]}`;
          })
          .join('  ·  '),
      );
      hud.hint(`${Math.max(0, Math.ceil(state.timer))}초 뒤 다음 홀`);
      return;
    }
    hud.banner(`${state.hole}/${config.holes}홀 · 파 ${hole.par} · ${Math.round(hole.lengthM)}m`);

    const rolling = state.players.filter((player) => player.flight !== null || player.pending !== null);
    if (rolling.length > 0) {
      hud.hint('공이 굴러가는 중…');
      return;
    }
    const id = shooter(state);
    const player = id === null ? undefined : findPlayer(state, id);
    if (!player) {
      hud.hint('휴대폰을 기다리는 중');
      return;
    }
    const left = Math.max(0, Math.ceil(state.order.timeoutSeconds - state.order.elapsed));
    const how = player.lie === 'green' ? '살살 뒤로 뺐다가 밀어' : '힘껏 휘둘러';
    hud.hint(
      player.grip
        ? `${this.nameOf(player.id)} 차례! ${how} (${left}초)`
        : `${this.nameOf(player.id)} 차례! 폰을 들고 0.4초 가만히`,
    );
  }

  private paneOf(player: GolfPlayer): PaneInfo {
    const { state } = this;
    const config = state.config;
    const hole = holeFor(state, player);
    const practice = config.mode === 'practice';
    const range = practice && state.drill === 'range';
    const last = player.lastShot;
    const d = distanceToPin(state, player);

    const lines: string[] = [];
    let big = metres(d);
    let bigLabel = '홀까지';
    let count = `${player.strokes}타 · 파 ${hole.par}`;
    if (range) {
      const spread = dispersionOf(player);
      bigLabel = '지난 샷 비거리';
      big = last ? metres(last.distanceM) : '-';
      count = `${player.shots.length}구`;
      lines.push(
        last ? `속도 ${last.peakRate.toFixed(0)}°/s · 파워 ${Math.round(last.power * 100)}%` : '아직 친 공이 없어',
        last ? `페이스 ${signed(last.faceDeg, 1)}° · 조준 ${signed(last.aimDeg, 1)}°` : `기준 ${player.power.softRate.toFixed(0)}~${player.power.hardRate.toFixed(0)}°/s`,
        last ? `좌우 ${signed(last.lineErrorM, 1)}m · 템포 ${last.tempoRatio === null ? '-' : `${last.tempoRatio.toFixed(1)}:1`}` : '',
        spread.count > 0 ? `최근 ${spread.count}구 ${spread.meanDistance.toFixed(0)}m ±${spread.sdDistance.toFixed(0)}` : '',
        spread.count > 0 ? `좌우 ${signed(spread.meanLine, 1)}m ±${spread.sdLine.toFixed(1)}` : '',
      );
    } else if (practice) {
      const putts = player.shots.filter((shot) => shot.kind === 'putt');
      const made = putts.filter((shot) => shot.holed).length;
      const putt = putts[putts.length - 1];
      count = `사다리 ${player.ladder + 1}/3`;
      lines.push(
        putt ? `지난 퍼트 ${putt.strokeAngleDeg.toFixed(0)}° · ${putt.distanceM.toFixed(1)}m` : '아직 친 퍼트가 없어',
        putt && putt.distanceErrorM !== null ? `거리 ${signed(putt.distanceErrorM, 2)}m · 좌우 ${signed(putt.lineErrorM, 2)}m` : '',
        `최근 ${putts.length}번 중 ${made}번 쏙`,
      );
    } else if (last) {
      lines.push(`지난 샷 ${metres(last.distanceM)} · ${LIE_NAMES[last.endLie]}`);
    }

    const conditions: string[] = [];
    if (!practice) {
      conditions.push(`바람 ${side(hole.wind)}으로 ${Math.abs(hole.wind).toFixed(1)}m/s`);
      conditions.push(
        Math.abs(hole.slopeDegPerM) < 0.05 ? '그린 평평' : `그린 ${side(hole.slopeDegPerM)}으로 ${Math.abs(hole.slopeDegPerM).toFixed(1)}°/m`,
      );
    }

    const balls = (practice ? [player] : state.players).map((p) => ({
      x: p.ball.x,
      y: p.ball.y,
      color: this.colorOf(p.id),
      big: p.id === player.id,
    }));
    const spread = range ? dispersionOf(player) : null;
    const map: MapInfo = {
      length: hole.lengthM,
      greenRadius: hole.greenRadiusM,
      bunkers: hole.bunkers,
      flags: range ? RANGE_FLAGS_M : [],
      balls,
      marks: range
        ? player.shots.map((shot) => {
            const along = Math.sqrt(Math.max(0, shot.distanceM ** 2 - shot.lineErrorM ** 2));
            return {
              x: shot.startX + shot.aimX * along + shot.aimY * shot.lineErrorM,
              y: shot.startY + shot.aimY * along - shot.aimX * shot.lineErrorM,
            };
          })
        : [],
      spread:
        spread && spread.count >= 3
          ? { x: spread.meanLine, y: spread.meanDistance, rx: 2 * spread.sdLine, ry: 2 * spread.sdDistance }
          : null,
      putting: practice && !range,
    };

    return {
      id: player.id,
      key: avatarOf(player.id),
      name: this.nameOf(player.id),
      color: this.colorOf(player.id),
      club: CLUB_NAMES[player.plan?.club ?? player.club],
      lie: LIE_NAMES[player.lie],
      big,
      bigLabel,
      count,
      lines: lines.filter((line) => line !== ''),
      meter: this.meterOf(player),
      map,
      conditions,
      ask: !player.present ? '휴대폰 기다리는 중' : player.grip || state.phase === 'over' ? null : '폰을 들고 0.4초 가만히!',
      note: this.notes.get(player.id)?.text ?? null,
    };
  }

  /**
   * Power and line for a swing; the backstroke for a putt.
   *
   * A putt is ninety percent backstroke, which nobody can see: the fill is the
   * angle being swept and the band is the angle that holes it.
   */
  private meterOf(player: GolfPlayer): Meter | null {
    const { state } = this;
    if (player.holedOut || player.pickedUp || state.phase === 'over') return null;
    const plan = player.plan;
    const putting = plan ? plan.kind === 'putt' : player.lie === 'green';
    if (putting) {
      const band = puttBand(state, player);
      const top = Math.max(BAR_MAX_DEG, (band?.maxDeg ?? 0) * 1.2);
      const swept = plan ? plan.strokeAngleDeg : player.sweptDeg;
      return {
        label: plan
          ? `뒤로 ${swept.toFixed(0)}° 로 쳤어`
          : `백스트로크 ${swept.toFixed(0)}°${band ? ` · 목표 ${band.targetDeg.toFixed(0)}°` : ''}`,
        fill: Math.min(1, swept / top),
        band: band && !plan ? [Math.min(1, band.minDeg / top), Math.min(1, band.maxDeg / top)] : null,
        needle: null,
        needleLabel: '',
      };
    }
    const power = plan ? plan.power : powerOf(player, player.rate);
    return {
      label: `파워 ${Math.round(power * 100)}%`,
      fill: power,
      band: null,
      needle: plan ? plan.faceDeg / 12 : player.aimDeg / 15,
      needleLabel: plan
        ? `페이스 ${signed(plan.faceDeg, 1)}° ${Math.abs(plan.faceDeg) < 1.5 ? '똑바로!' : plan.faceDeg > 0 ? '열렸어' : '닫혔어'}`
        : `조준 ${signed(player.aimDeg, 1)}° · 폰을 기울여`,
    };
  }

  private results(hud: TableHud, view: GolfView): void {
    const table = leaderboard(this.state);
    const best = table[0];
    const tied = best !== undefined && table.filter((card) => card.toPar === best.toPar && card.holesPlayed === best.holesPlayed).length > 1;
    const place = places(table, (a, b) => a.toPar === b.toPar && a.holesPlayed === b.holesPlayed);
    hud.hint(null);
    this.hud?.showResults(
      !best || table.length === 1 ? '라운드 끝' : tied ? '동점!' : `${this.nameOf(best.playerId)} 우승!`,
      table.map((card, index) => ({
        id: card.playerId,
        key: avatarOf(card.playerId),
        name: this.nameOf(card.playerId),
        color: this.colorOf(card.playerId),
        main: `${card.total}타`,
        sub: `파 대비 ${card.toPar === 0 ? 'E' : signed(card.toPar, 0)} · ${card.holesPlayed}홀`,
        place: place[index]!,
      })),
      view.portraits,
    );
  }

  protected phoneView(player: SessionPlayer): ControllerView {
    const { state } = this;
    const base = { pad: 'action', hold: 'remote', accent: player.color } as const;
    const golfer = findPlayer(state, player.id);
    if (state.phase === 'over') {
      return { ...base, labels: { A: '다시', B: ' ', TRIGGER: ' ', PLUS: ' ', MINUS: ' ' }, headline: '라운드 끝', detail: 'A 한 번 더 · HOME 로비' };
    }
    const practice = state.config.mode === 'practice';
    const labels = {
      A: '그립 다시',
      B: practice ? (state.drill === 'range' ? '퍼팅 연습' : '레인지') : ' ',
      PLUS: '클럽 +',
      MINUS: '클럽 −',
      TRIGGER: ' ',
    };
    if (!golfer) return { ...base, labels, headline: '구경 중', detail: '다음 판부터 참가' };
    const turn = !state.config.turnBased || shooter(state) === player.id;
    return {
      ...base,
      labels,
      headline: `${CLUB_NAMES[golfer.club]} · ${metres(distanceToPin(state, golfer))}`,
      detail: !golfer.grip
        ? '0.4초 가만히 잡아'
        : golfer.flight
          ? '날아간다!'
          : golfer.holedOut || golfer.pickedUp
            ? '이 홀 끝'
            : !turn
              ? `${this.nameOf(shooter(state) ?? player.id)} 차례`
              : golfer.lie === 'green'
                ? '살살 퍼팅!'
                : '휘둘러!',
    };
  }

  protected applyMute(muted: boolean): void {
    this.audio?.setMuted(muted);
  }

  protected dispose(): void {
    this.audio?.dispose();
    this.view?.dispose();
    this.board?.dispose();
    this.hud?.dispose();
    this.audio = null;
    this.view = null;
    this.board = null;
    this.hud = null;
    this.notes.clear();
  }

  override debugState(): unknown {
    return {
      scene: 'golf',
      mode: this.mode,
      phase: this.state.phase,
      hole: this.state.hole,
      drill: this.state.drill,
      shooter: shooter(this.state),
      players: this.state.players.map((player) => ({
        id: player.id,
        present: player.present,
        grip: player.grip !== null,
        lie: player.lie,
        strokes: player.strokes,
        rate: player.rate,
        sweptDeg: player.sweptDeg,
      })),
      view: this.view?.stats() ?? null,
    };
  }
}
