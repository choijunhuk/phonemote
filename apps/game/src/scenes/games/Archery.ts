import { avatarOf } from '../../avatars.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { signed } from '../../ui/format.js';
import type { CanonicalAngles, GameAction } from '../../input/types.js';
import type { FighterKey } from './brawl/types.js';
import type { ArcheryHud, LaneInfo } from './archery/hud.js';
import type { ArcheryView } from './archery/view.js';
import { ToyScene } from './layer.js';
import type { TableAudio } from './table/audio.js';
import type { TableHud } from './table/hud.js';
import {
  archeryConfigFor,
  createArchery,
  endTotal,
  maxScore,
  pullTrigger,
  readPose,
  readStillness,
  releaseTrigger,
  shotsThisEnd,
  standings,
  stepArchery,
  syncArchers,
  totalScore,
  type Archer,
  type ArcheryEvent,
  type ArcheryModeKey,
  type ArcheryShot,
  type ArcheryState,
} from './archeryState.js';

/**
 * Archery: draw, hold, and let go before the shake arrives.
 *
 * Every rule is in archeryState.ts; the range is archery/view.ts and the
 * stickers are archery/hud.ts. This file passes the phone in and the events out.
 *
 * There is no wind and no distance in the rules: elevation maps straight to a
 * point on the face, so the sight sits exactly on that point and the flight is
 * only the replay of it.
 *
 * The release is read two ways on purpose. Archery's registry entry asks for
 * pose and stillness only, so the trigger coming up arrives as a plain
 * button_up carrying no rotation; if the entry ever gains `release`, the mapper
 * emits button_up first and the measured release immediately after. So a bare
 * button edge only arms the shot and the next frame fires it, which lets the
 * measured release overtake it.
 */

/** A shot fired from a bare button edge has no rotation to report. */
const NO_ROTATION: CanonicalAngles = { yaw: 0, pitch: 0, roll: 0 };

const MODE_LABEL: Readonly<Record<ArcheryModeKey, string>> = {
  practice: '양궁 연습',
  solo: '혼자 쏘기',
  versus: '양궁 대전',
};

/** A lane each, and a screen divides into four. */
const LANES = 4;
/** Seconds the last arrow is looked at before the results cover it. */
const FINISH_LOOK = 2.8;

/**
 * The lobby can hand over any mode key. archeryConfigFor falls back to practice
 * and so does this, so the label on screen and the rules being played always
 * name the same mode.
 */
function asArcheryMode(mode: string): ArcheryModeKey {
  return mode === 'solo' || mode === 'versus' ? mode : 'practice';
}

export class Archery extends ToyScene {
  private state: ArcheryState = createArchery();
  private view: ArcheryView | null = null;
  private hud: TableHud | null = null;
  private lanes: ArcheryHud | null = null;
  private audio: TableAudio | null = null;
  /** Trigger edges waiting one frame for a measured release to overtake them. */
  private readonly pendingRelease = new Set<number>();
  private seated = '';
  private overFor = 0;

  constructor() {
    super('archery');
  }

  private get archeryMode(): ArcheryModeKey {
    return asArcheryMode(this.mode);
  }

  protected override async boot(layer: HTMLElement): Promise<void> {
    // The same instance is used again, so nothing of the last round is trusted.
    this.state = createArchery(archeryConfigFor(this.mode));
    this.pendingRelease.clear();
    this.seated = '';
    this.overFor = 0;

    const [{ TableHud: Hud }, { TableAudio: Audio }, { ArcheryHud: Lanes }, { ArcheryView: View }] = await Promise.all([
      import('./table/hud.js'),
      import('./table/audio.js'),
      import('./archery/hud.js'),
      import('./archery/view.js'),
    ]);
    if (!layer.isConnected) return;
    const stage = document.createElement('div');
    stage.className = 'arcade-pane';
    layer.append(stage);
    const lanes = new Lanes(layer);
    const hud = new Hud(layer, '데스크 양궁');
    // The lane stickers sit inside the sheet, which is where --u is.
    hud.box.prepend(lanes.box);
    hud.progress(0);
    this.hud = hud;
    this.lanes = lanes;
    this.audio = new Audio();
    const view = new View(stage);
    this.view = view;
    view.onImpact = (_id, shot) => this.impact(shot);
    const keys = new Set<FighterKey>([1, 2, 3, 4].map(avatarOf));
    for (const player of session.players) keys.add(avatarOf(player.id));
    await view.load([...keys], (done) => hud.progress(done));
    if (this.view !== view) return;
    hud.progress(null);
    this.seat();
    this.audio.music('focus');
  }

  /** Everybody already here keeps their record; the lanes follow who is here. */
  private seat(): void {
    const players = session.players.slice(0, LANES);
    syncArchers(
      this.state,
      players.map((player) => ({ id: player.id, present: player.present })),
    );
    const cast = players.map((player) => `${player.id}:${avatarOf(player.id)}`).join();
    if (cast === this.seated) return;
    this.seated = cast;
    const seats = players.map((player) => ({ id: player.id, key: avatarOf(player.id), name: player.name, color: player.color }));
    this.view?.build(seats);
    this.lanes?.build(seats);
  }

  protected override onRoster(): void {
    this.seat();
  }

  protected override onGameAction(action: GameAction): void {
    if (!this.view) return;
    switch (action.kind) {
      case 'pose':
        // Gravity, not angles: elevation is read against the archer's own grip
        // and both are `up` vectors (ARCHITECTURE.md 5.8).
        readPose(this.state, action.playerId, action.up, this.time.now);
        return;
      case 'stillness':
        readStillness(this.state, action.playerId, action.rate, action.still, action.stalled, this.time.now);
        return;
      case 'button_down':
        if (action.button === 'TRIGGER') this.apply(pullTrigger(this.state, action.playerId, this.time.now));
        if (action.button === 'A' && this.state.phase === 'over' && this.overFor > FINISH_LOOK) {
          this.scene.restart({ mode: this.mode });
        }
        return;
      case 'button_up':
        // Armed, not fired: see the release note at the top of this file.
        if (action.button === 'TRIGGER') this.pendingRelease.add(action.playerId);
        return;
      case 'release':
        this.pendingRelease.delete(action.playerId);
        this.apply(releaseTrigger(this.state, action.playerId, action.rotation, action.rate, this.time.now));
        return;
      default:
        return;
    }
  }

  protected play(dt: number): void {
    for (const playerId of this.pendingRelease) {
      // Zero rotation is the honest reading of a bare button edge, and a zero
      // release rate leaves the shake to the smoothed wobble the rules kept.
      this.apply(releaseTrigger(this.state, playerId, NO_ROTATION, 0, this.time.now));
    }
    this.pendingRelease.clear();
    this.apply(stepArchery(this.state, dt, this.time.now));
    if (this.state.phase === 'over') {
      this.overFor += dt;
      this.returnToLobbyAfter(25);
    }
    session.status =
      `archery ${this.state.phase} ${this.state.end}/${this.state.config.ends}  ` +
      this.state.archers
        .map(
          (archer) =>
            `P${archer.id} ${archer.phase} ${totalScore(archer)}점 ` +
            `앙각 ${archer.elevationDeg.toFixed(1)}° 흔들림 ${archer.wobble.toFixed(1)}°/s`,
        )
        .join('  ');
  }

  /** Sound, words and vibration, which are the only things the rules cannot do. */
  private apply(events: readonly ArcheryEvent[]): void {
    const { audio } = this;
    for (const event of events) {
      switch (event.kind) {
        case 'grip_taken':
          audio?.play('pick');
          // Every pulse here is at least 25 ms: shorter than that an Android
          // motor never finishes spinning up and the phone feels dead.
          session.vibrate(event.playerId, [30]);
          session.log(`그립 P${event.playerId}`);
          break;
        case 'grip_rejected':
          audio?.play('bad');
          session.vibrate(event.playerId, [25, 60, 25]);
          session.log(`그립 거부 P${event.playerId} (앙각을 못 읽는 자세)`);
          break;
        case 'draw_started':
          audio?.play('creak');
          session.vibrate(event.playerId, [30]);
          this.view?.beginDraw(event.playerId);
          break;
        case 'full_draw':
          audio?.play('move');
          session.vibrate(event.playerId, [45]);
          break;
        case 'overhold':
          audio?.play('buzzer');
          session.vibrate(event.playerId, [25, 60, 25]);
          break;
        case 'loose': {
          const { shot } = event;
          audio?.play('twang', shot.draw);
          audio?.play('whoosh', shot.draw);
          // Longer for a full draw, because that is the string that had the most in it.
          session.vibrate(event.playerId, [Math.round(30 + shot.draw * 40)]);
          this.view?.loose(event.playerId, shot);
          session.log(
            `발사 P${event.playerId} ${shot.ring}점 앙각 ${shot.elevationDeg.toFixed(1)}° ` +
              `흔들림 ${shot.wobble.toFixed(1)}°/s`,
          );
          break;
        }
        case 'arrows_lost':
          audio?.play('buzzer');
          session.vibrate(event.playerId, [200]);
          this.hud?.call('시간 초과!', 'bad', `${this.nameOf(event.playerId)} ${event.arrows}발 놓침`);
          session.log(`시간 초과 P${event.playerId} — ${event.arrows}발 잃음`);
          break;
        case 'end_started':
          audio?.play('whistle');
          this.hud?.call(event.end === this.state.config.ends ? '마지막 엔드!' : `${event.end}엔드`, 'cool');
          session.log(`${event.end}엔드 시작`);
          break;
        case 'end_finished':
          audio?.play('coin');
          break;
        case 'over': {
          audio?.play('cheer');
          audio?.music('results');
          const best = standings(this.state)[0];
          if (best) this.view?.celebrate(best.id);
          session.log('경기 종료');
          break;
        }
      }
    }
  }

  private impact(shot: ArcheryShot): void {
    const { audio } = this;
    audio?.play('knock', shot.ring / 10);
    if (shot.ring >= 10) audio?.play('great');
    else if (shot.ring >= 8) audio?.play('good');
    else if (shot.ring === 0) audio?.play('aww');
  }

  private nameOf(id: number): string {
    return session.players.find((player) => player.id === id)?.name ?? `P${id}`;
  }

  protected draw(dt: number): void {
    const { view, hud, state } = this;
    if (!view || !hud) return;
    view.render(state, dt);
    if (!this.seated) {
      this.showWaiting('휴대폰을 연결하면 바로 시작해');
      return;
    }
    this.showWaiting(null);

    const results = state.phase === 'over' && this.overFor > FINISH_LOOK;
    this.lanes?.hide(results);
    if (results) {
      this.results(hud, view);
      return;
    }
    for (const archer of state.archers) this.lanes?.show(this.laneOf(archer), view.portraits);

    const { config } = state;
    const limit =
      config.endSeconds > 0 && state.phase === 'shooting'
        ? `남은 시간 ${Math.max(0, Math.ceil(config.endSeconds - state.endClock))}초`
        : `한 엔드 ${config.arrowsPerEnd}발`;
    if (state.phase === 'end_break') {
      hud.banner(
        `${state.end}엔드 끝`,
        state.archers.map((a) => `${this.nameOf(a.id)} ${endTotal(a, state.end)}점`).join('  ·  '),
      );
    } else if (state.phase === 'over') hud.banner('경기 끝!');
    else hud.banner(`${MODE_LABEL[this.archeryMode]}  ${state.end}/${config.ends}`, limit);
    hud.hint(
      state.archers.some((a) => !a.grip)
        ? `활 든 자세로 ${config.nockStillSeconds.toFixed(1)}초만 멈춰. 그 자세가 조준 기준이야`
        : state.archers.length > 1
          ? null
          : '기울여서 위아래 조준 · TRIGGER 누르면 당기고 놓으면 발사 · 덜 당기면 아래로 떨어져',
    );
  }

  private laneOf(archer: Archer): LaneInfo {
    const { state } = this;
    const { config } = state;
    const flying = this.view?.inFlight(archer.id) ?? null;
    const shots = shotsThisEnd(archer, state.end).filter((s) => s !== flying);
    const player = session.players.find((p) => p.id === archer.id);
    const shot = flying ? null : archer.lastShot;
    const practising = this.archeryMode === 'practice';
    return {
      id: archer.id,
      key: avatarOf(archer.id),
      name: player?.name ?? `P${archer.id}`,
      color: player?.color ?? '#ffffff',
      score: totalScore(archer) - (flying?.ring ?? 0),
      arrows: Array.from({ length: config.arrowsPerEnd }, (_, i) => {
        const s = shots[i];
        return !s ? '' : s.timedOut ? '×' : s.ring === 0 ? 'M' : String(s.ring);
      }),
      status: this.statusOf(archer),
      ask: !archer.present
        ? '휴대폰 기다리는 중'
        : archer.grip || state.phase !== 'shooting'
          ? null
          : archer.gripRejected
            ? '폰을 세워서 잡아!'
            : '활 든 자세로 멈춰!',
      elevation: `앙각 ${signed(archer.elevationDeg)}°`,
      draw: archer.phase === 'draw' ? archer.draw : 0,
      tired: archer.phase === 'draw' && archer.announcedOverhold,
      away: !archer.present,
      practice: practising
        ? {
            live: `흔들림 ${archer.wobble.toFixed(1)}°/s  ·  버팀 ${(archer.phase === 'draw' ? archer.holdSeconds : (shot?.holdMs ?? 0) / 1000).toFixed(1)}초`,
            last: shot
              ? `지난 발 ${shot.ring === 0 ? '빗나감' : `${shot.ring}점`} · 앙각 ${signed(shot.elevationDeg)}° · 평균 ${shot.meanWobble.toFixed(1)} 놓을 때 ${shot.wobble.toFixed(1)}`
              : '첫 발을 쏘면 여기에 남아',
            trace: archer.phase === 'draw' ? archer.trace : (shot?.trace ?? []),
            mean: shot?.meanWobble ?? 0,
            shot: archer.phase !== 'draw' && shot !== null,
            color: player?.color ?? '#ee3b24',
          }
        : null,
    };
  }

  private statusOf(archer: Archer): string {
    if (!archer.present) return '연결 대기';
    if (this.view?.inFlight(archer.id)) return '날아간다!';
    switch (archer.phase) {
      case 'nock':
        return archer.nocked ? 'TRIGGER 꾹!' : '멈춰 잡기';
      case 'draw':
        return archer.announcedOverhold ? '팔 떨려! 얼른 놔' : archer.draw >= 1 ? '다 당겼어, 놓아!' : '당기는 중';
      case 'score': {
        const ring = archer.lastShot?.ring ?? 0;
        return ring === 0 ? '빗나갔다' : `${ring}점!`;
      }
      default:
        return '이번 엔드 끝';
    }
  }

  private results(hud: TableHud, view: ArcheryView): void {
    const order = standings(this.state);
    const best = order[0];
    if (!best) {
      hud.showResults('경기 끝', [], view.portraits);
      return;
    }
    const top = totalScore(best);
    const tied = order.length > 1 && totalScore(order[1]!) === top;
    const title = order.length === 1 ? `${top} / ${maxScore(this.state.config)}점` : tied ? '동점!' : `${this.nameOf(best.id)} 우승!`;
    hud.hint(null);
    hud.showResults(
      title,
      order.map((archer) => ({
        id: archer.id,
        key: avatarOf(archer.id),
        name: this.nameOf(archer.id),
        color: session.players.find((p) => p.id === archer.id)?.color ?? '#ffffff',
        main: `${totalScore(archer)}점`,
        sub: `10점 ${archer.shots.filter((s) => s.ring === 10).length}번 · 만점 ${maxScore(this.state.config)}`,
        place: 1 + order.filter((other) => totalScore(other) > totalScore(archer)).length,
      })),
      view.portraits,
    );
  }

  protected phoneView(player: SessionPlayer): ControllerView {
    const archer = this.state.archers.find((a) => a.id === player.id);
    const base = { pad: 'action', hold: 'remote', accent: player.color } as const;
    const idle = { A: ' ', B: ' ', MINUS: ' ', PLUS: ' ' };
    if (this.state.phase === 'over') {
      return {
        ...base,
        labels: { ...idle, A: '다시', TRIGGER: ' ' },
        headline: archer ? `${totalScore(archer)}점` : '끝',
        detail: 'A 한 번 더 · HOME 로비',
      };
    }
    if (!archer) return { ...base, labels: { ...idle, TRIGGER: ' ' }, headline: '구경 중', detail: '다음 판부터 참가' };
    return {
      ...base,
      labels: { ...idle, TRIGGER: archer.phase === 'draw' ? '놓으면 발사' : '당기기' },
      headline: `${totalScore(archer) - (this.view?.inFlight(archer.id)?.ring ?? 0)}점`,
      detail: this.state.phase === 'end_break' ? '잠깐 쉬고 다음 엔드' : this.statusOf(archer),
    };
  }

  protected applyMute(muted: boolean): void {
    this.audio?.setMuted(muted);
  }

  protected dispose(): void {
    this.audio?.dispose();
    this.view?.dispose();
    this.lanes?.dispose();
    this.hud?.dispose();
    this.audio = null;
    this.view = null;
    this.lanes = null;
    this.hud = null;
    this.pendingRelease.clear();
  }

  override debugState(): unknown {
    return {
      scene: 'archery',
      mode: this.mode,
      phase: this.state.phase,
      end: this.state.end,
      archers: this.state.archers.map((a) => ({
        id: a.id,
        phase: a.phase,
        score: totalScore(a),
        elevationDeg: a.elevationDeg,
        draw: a.draw,
        grip: a.grip !== null,
      })),
      view: this.view?.stats() ?? null,
    };
  }
}
