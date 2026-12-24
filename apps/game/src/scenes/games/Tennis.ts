import { avatarOf } from '../../avatars.js';
import type { GameAction } from '../../input/types.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { ToyScene } from './layer.js';
import { TableAudio } from './table/audio.js';
import { TableHud, type CardInfo, type ResultRow } from './table/hud.js';
import type { ToyWorld } from './table/world.js';
import type { CourtView } from './tennis/view.js';
import {
  HIT_ZONE,
  createTennis,
  isMatchPoint,
  step,
  swing,
  swingPower,
  type Side,
  type TennisState,
} from './tennisState.js';

/**
 * Tennis (ARCHITECTURE.md 11, Phase 3).
 *
 * All rules live in tennisState.ts; the picture is tennis/view.ts. This scene
 * turns GameActions into swings and tells the view, the HUD, the sound and the
 * phones what came of them. It never sees a sensor frame (P4).
 */

const MISS_TEXT = {
  early: '너무 빨라!',
  late: '늦었다!',
  'not-your-turn': '상대 서브!',
} as const;

/** Real seconds of slow motion after a point, and how slow. */
const SLOW_SECONDS = 0.55;
const SLOW_RATE = 0.3;
/** Seconds the last point is looked at before the results cover it. */
const FINISH_LOOK = 1.8;

export class Tennis extends ToyScene {
  private state: TennisState = createTennis();
  private world: ToyWorld | null = null;
  private view: CourtView | null = null;
  private hud: TableHud | null = null;
  private audio: TableAudio | null = null;
  private lastPhase: TennisState['phase'] = 'serve';
  private cast = '';
  private slow = 0;
  private sinceOver = 0;
  private paused = false;
  private reading: string | null = null;
  private practiceSticker: HTMLElement | null = null;

  constructor() {
    super('tennis');
  }

  protected async boot(layer: HTMLElement): Promise<void> {
    this.reset();
    this.world = null;
    this.view = null;
    this.cast = '';
    const hud = new TableHud(layer, '데스크 테니스');
    this.hud = hud;
    this.audio = new TableAudio();
    this.practiceSticker = null;
    if (this.state.config.players === 1) {
      this.practiceSticker = hud.sticker('left');
      this.practiceSticker.style.whiteSpace = 'pre-line';
      this.practiceSticker.hidden = true;
    }
    hud.progress(0);

    const [{ ToyWorld }, { CourtView: View }] = await Promise.all([
      import('./table/world.js'),
      import('./tennis/view.js'),
    ]);
    if (this.hud !== hud) return;
    const world = new ToyWorld(stageBehind(layer));
    this.world = world;
    const { FIGHTER_KEYS } = await import('./brawl/types.js');
    await world.load(FIGHTER_KEYS, (done) => hud.progress(done));
    if (this.world !== world) return;
    this.view = new View(world, this.state.config.players === 1);
    this.seat();
    hud.progress(null);
    this.audio?.music('sport');
    this.audio?.play('whistle');
  }

  private reset(): void {
    // The mode comes from the lobby. Guessing it from the number of connected
    // phones meant two phones could never practise (ARCHITECTURE.md 7.4).
    this.state = createTennis({ players: this.mode === 'versus' ? 2 : 1 });
    this.lastPhase = this.state.phase;
    this.slow = 0;
    this.sinceOver = 0;
    this.paused = false;
    this.reading = null;
  }

  private seat(): void {
    const players = session.players.slice(0, 4);
    const cast = players.map((player) => `${player.id}:${avatarOf(player.id)}:${player.color}`).join();
    if (cast === this.cast) return;
    this.cast = cast;
    this.view?.setCast(players.map((player) => ({ id: player.id, key: avatarOf(player.id), name: player.name, color: player.color })));
  }

  protected override onRoster(): void {
    this.seat();
  }

  protected override onGameAction(action: GameAction): void {
    // Swings made at the loading screen were not meant for the first serve.
    if (!this.view) return;
    if (action.kind === 'button_down' && action.button === 'A') {
      if (this.state.phase === 'gameover' && this.sinceOver > FINISH_LOOK) this.rematch();
      return;
    }
    if (action.kind !== 'swing' || this.paused) return;
    // Resolved per swing: a phone that joined after this scene started, or
    // rejoined with a new id, would otherwise have every swing silently thrown
    // away — which looks exactly like the swing never being seen.
    const side = this.sideFor(action.playerId);
    if (!side) {
      session.log(`스윙 무시 P${action.playerId} (자리 없음)`);
      return;
    }
    // Practice is one player against a wall. A second phone is a spectator.
    if (this.state.config.players === 1 && side !== 1) {
      session.log(`스윙 무시 P${action.playerId} (연습은 P1만)`);
      return;
    }
    const late = this.state.ball.x < 0 || this.state.ball.x > 1;
    const result = swing(this.state, side, action.peakRate, action.direction8, action.direction);
    // Power comes from the peak rate, not from strength, which saturates where
    // a real swing begins.
    const power = swingPower(action.peakRate);
    if (this.mode === 'practice') {
      this.reading =
        `속도 ${Math.round(action.peakRate)}°/s\n파워 ${Math.round(power * 100)}%   방향 ${action.direction8}\n` +
        `회전 y${action.rotation.yaw.toFixed(0)} p${action.rotation.pitch.toFixed(0)} r${action.rotation.roll.toFixed(0)}`;
    }
    const { view, world, audio } = this;
    if (!world || !audio) return;
    if (result.hit) {
      view.hit(this.state, side, action.peakRate, result.served);
      audio.play('whoosh', power);
      audio.play('hit', 0.35 + power * 0.65);
      if (power > 0.75) audio.play('boom', 0.6);
      session.vibrate(action.playerId, [Math.round(25 + power * 55)]);
      const { x, y } = { x: (this.state.ball.x - 0.5) * 16, y: 3.6 };
      const [word, color] = late
        ? ['간신히!', '#8fe0ff']
        : power > 0.75
          ? ['스매시!', '#ff7a2b']
          : power < 0.25
            ? ['로브', '#8fe0ff']
            : power > 0.5
              ? ['나이스!', '#6be35a']
              : ['통!', '#ffc61a'];
      if (!result.upgraded || power > 0.5) world.pop(word, [x, y, 0], color, power > 0.75 ? 1.5 : 1.05);
      session.log(`타격 P${side} ${Math.round(action.peakRate)}°/s (파워 ${power.toFixed(2)}) ${action.direction8} → 속도 ${this.state.ball.vx.toFixed(2)}`);
    } else if (result.miss !== null) {
      // Only when a live ball was genuinely missed: the rules report no miss
      // during a point or after the match.
      view.whiff(side);
      audio.play('whoosh', 0.2);
      // 15 ms is below what an Android motor can spin up to, so a whiff and a
      // dead phone felt identical in the hand.
      session.vibrate(action.playerId, [25, 45, 25]);
      world.pop(MISS_TEXT[result.miss], [side === 1 ? -5.5 : 5.5, 3.4, 0], '#ff9f43', 0.95);
      session.log(`빗나감 P${side} ${result.miss} 공x ${this.state.ball.x.toFixed(2)} 속도 ${this.state.ball.vx.toFixed(2)}`);
    }
  }

  /** The same players, the same court, 0 : 0. */
  private rematch(): void {
    this.reset();
    this.view?.reset();
    this.hud?.hideResults();
    this.audio?.music('sport');
    this.audio?.play('whistle');
  }

  protected override play(dt: number): void {
    const state = this.state;
    // A phone that drops out for a moment pauses the game; the score is still
    // there when it comes back (ARCHITECTURE.md D48).
    this.paused = state.phase !== 'gameover' && session.presentPlayers.length < state.config.players;
    if (this.paused) return;

    const before = state.ball.vx;
    const rate = this.slow > 0 ? SLOW_RATE : 1;
    this.slow = Math.max(0, this.slow - dt);
    step(state, dt * rate);

    // The wall in practice mode reverses the ball without anyone swinging.
    if (state.config.players === 1 && before > 0 && state.ball.vx < 0) {
      this.view?.wallHit();
      this.audio?.play('knock', 0.8);
    }

    if (state.phase === 'gameover') {
      this.sinceOver += dt;
      // Never a dead screen: a match nobody looks at goes back by itself.
      this.returnToLobbyAfter(14);
    }

    if (state.phase !== this.lastPhase) {
      if (state.phase === 'point' || state.phase === 'gameover') this.scored();
      if (state.phase === 'rally' && this.lastPhase === 'serve') {
        session.log(`서브 P${state.server} 속도 ${state.ball.vx.toFixed(2)}`);
      }
      this.lastPhase = state.phase;
    }

    session.status =
      `tennis ${state.phase}  공 ${state.ball.x.toFixed(2)},${state.ball.y.toFixed(2)}  ` +
      `속도 ${state.ball.vx.toFixed(2)}  서브 P${state.server}`;
  }

  private scored(): void {
    const { state, audio, view, hud } = this;
    const solo = state.config.players === 1;
    this.slow = SLOW_SECONDS;
    session.log(
      solo
        ? `놓침 ${state.misses}/${state.config.missesAllowed}`
        : `득점 P${state.lastPointTo ?? '?'} → ${state.score[0]}:${state.score[1]}`,
    );
    view?.point(state.lastPointTo);
    if (state.phase === 'gameover') {
      view?.over(state.winner);
      audio?.play('great');
      audio?.play('cheer');
      audio?.music('results');
      hud?.call(solo ? '연습 끝!' : `${this.nameOf(state.winner ?? 1)} 승리!`, 'sun');
      return;
    }
    audio?.play(solo ? 'aww' : 'good');
    if (!solo) audio?.play('cheer');
    if (solo) hud?.call('아깝다!', 'bad', `남은 기회 ${state.config.missesAllowed - state.misses}번`);
    else hud?.call(`${this.nameOf(state.lastPointTo ?? 1)} 득점!`, 'good', isMatchPoint(state) ? '매치 포인트' : undefined);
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
    const solo = state.config.players === 1;
    this.showWaiting(this.paused ? '상대 폰을 기다리는 중…\n점수는 그대로야' : null);
    if (this.practiceSticker) {
      this.practiceSticker.hidden = this.reading === null || state.phase === 'gameover';
      if (this.reading !== null) this.practiceSticker.textContent = this.reading;
    }

    const players = session.players.slice(0, state.config.players);
    if (state.phase === 'gameover' && this.sinceOver > FINISH_LOOK) {
      const rows: ResultRow[] = players.map((player, i) => {
        const side = (i + 1) as Side;
        return {
          id: player.id,
          key: avatarOf(player.id),
          name: player.name,
          color: player.color,
          place: solo || state.winner === side ? 1 : 2,
          main: solo ? `${state.bestRally}번` : `${state.score[i]}점`,
          sub: solo ? '최고 랠리' : state.winner === side ? '승리!' : '다음엔 꼭',
        };
      });
      rows.sort((a, b) => a.place - b.place);
      hud.showResults(solo ? '연습 끝' : '경기 끝', rows, world.portraits);
      return;
    }

    const serveName = this.nameOf(state.server);
    if (solo) {
      const left = state.config.missesAllowed - state.misses;
      hud.banner(
        state.phase === 'serve' ? '휘둘러서 서브!' : `랠리 ${state.rally}`,
        `최고 ${state.bestRally}   남은 기회 ${'●'.repeat(left)}${'○'.repeat(state.misses)}`,
      );
    } else {
      hud.banner(
        `${state.score[0]} : ${state.score[1]}`,
        state.phase === 'serve'
          ? `${serveName} 서브 — 휘둘러!${isMatchPoint(state) ? ' · 매치 포인트' : ''}`
          : state.rally >= 3
            ? `랠리 ${state.rally}`
            : `${state.config.pointsToWin}점 먼저`,
      );
    }
    const cards: CardInfo[] = players.map((player, i) => ({
      id: player.id,
      key: avatarOf(player.id),
      name: player.name,
      color: player.color,
      main: solo ? `${state.rally}` : `${state.score[i]}`,
      sub: solo ? '랠리' : state.server === i + 1 ? '서브' : '리시브',
      active: state.phase === 'serve' && state.server === i + 1,
      out: !player.present,
    }));
    hud.showCards(cards, world.portraits);
    hud.hint(
      state.phase === 'gameover'
        ? null
        : session.players.length > state.config.players
          ? '고리가 공에 딱 붙으면 휘두르기 · 나머지 사람은 구경'
          : '고리가 공에 딱 붙으면 휘두르기 · 위아래로 휘두르면 방향 조절',
    );
  }

  protected phoneView(player: SessionPlayer): ControllerView {
    const { state } = this;
    const side = this.sideFor(player.id);
    const solo = state.config.players === 1;
    const base = { pad: 'classic', accent: player.color } as const;
    if (!side || (solo && side !== 1)) return { ...base, headline: '구경 중', detail: '테니스는 앞의 선수만 쳐' };
    if (state.phase === 'gameover') {
      return {
        ...base,
        labels: { A: '다시' },
        headline: solo ? `최고 랠리 ${state.bestRally}` : state.winner === side ? '이겼다!' : '졌다…',
        detail: 'A: 한 번 더 · HOME: 로비',
      };
    }
    if (state.phase === 'serve') {
      return state.server === side
        ? { ...base, headline: '내 서브!', detail: '폰을 휘둘러' }
        : { ...base, headline: '받을 준비', detail: '상대 서브야' };
    }
    if (state.phase === 'point') {
      const mine = state.lastPointTo === side;
      return { ...base, headline: solo ? '아깝다' : mine ? '득점!' : '실점', detail: '다음 공 준비' };
    }
    const coming = side === 1 ? state.ball.vx < 0 : state.ball.vx > 0;
    const now = coming && (side === 1 ? state.ball.x <= HIT_ZONE : state.ball.x >= 1 - HIT_ZONE);
    return { ...base, headline: now ? '지금!' : coming ? '온다…' : '좋아!', detail: '공에 고리가 붙으면 휘두르기' };
  }

  protected applyMute(muted: boolean): void {
    this.audio?.setMuted(muted);
  }

  protected dispose(): void {
    this.world?.dispose();
    this.hud?.dispose();
    this.audio?.dispose();
    this.world = null;
    this.view = null;
    this.hud = null;
    this.audio = null;
    this.practiceSticker = null;
  }

  private sideFor(playerId: number): Side | null {
    const index = session.players.findIndex((player) => player.id === playerId);
    return index === 0 ? 1 : index === 1 ? 2 : null;
  }

  private nameOf(side: Side): string {
    return session.players[side - 1]?.name ?? `P${side}`;
  }

  override debugState(): unknown {
    const { phase, score, rally, bestRally, misses, ball } = this.state;
    return {
      scene: 'tennis',
      mode: this.mode,
      phase,
      score,
      rally,
      bestRally,
      misses,
      x: Number(ball.x.toFixed(2)),
      vx: Number(ball.vx.toFixed(2)),
      render: this.world?.stats(),
    };
  }
}

/** The canvas goes under the stickers, which were added first for the loading screen. */
function stageBehind(layer: HTMLElement): HTMLDivElement {
  const stage = document.createElement('div');
  stage.className = 'arcade-pane';
  layer.prepend(stage);
  return stage;
}
