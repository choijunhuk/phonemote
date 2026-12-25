import type { Group } from 'three';
import { avatarOf } from '../../avatars.js';
import type { GameAction } from '../../input/types.js';
import { session, type ControllerView, type SessionPlayer } from '../../session.js';
import { el } from './brawl/hud.js';
import { ToyScene } from './layer.js';
import type { Actor } from './table/actor.js';
import { TableAudio } from './table/audio.js';
import { TableHud } from './table/hud.js';
import type { ToyWorld } from './table/world.js';
import './pointer/aim.css';

/**
 * Pointing practice: balloons to pop, and the numbers behind the pointing.
 *
 * Until this screen drew the gyro pointer nothing did, so every claim about
 * drift was a guess. B starts a measurement: hold the phone still and read how
 * far the pointer has wandered since. Tilt leans the player's toy, a swing
 * shakes the balloons.
 */

const COLORS = ['#ff4757', '#3fb6ff', '#2ed573', '#ffc61a', '#a55eea', '#ff8ad4'];
const BALLOONS = 7;
/** How near a pointer has to be, as a share of the screen's height. */
const REACH = 0.085;
/** Balloons float in a plane facing the camera, this far in. */
const DEPTH = -1.5;

interface Aim {
  readonly crosshair: HTMLDivElement;
  x: number;
  y: number;
  seen: boolean;
  score: number;
  tiltX: number;
  tiltY: number;
  shaking: number;
  /** Seconds the phone has been still for; null while it moves. */
  steady: number | null;
  stalled: boolean;
  /** Drift since B: from where, since when. Position alone hides it. */
  from: { x: number; y: number };
  /** How far it went on the way, which a drift out and back does not show. */
  path: number;
  since: number;
}

interface Balloon {
  readonly group: Group;
  x: number;
  y: number;
  phase: number;
  /** Seconds until it is back after a pop. */
  gone: number;
  /** Blown about by a swing. */
  gust: number;
}

export class PointerTest extends ToyScene {
  private world: ToyWorld | null = null;
  private hud: TableHud | null = null;
  private audio: TableAudio | null = null;
  private aims = new Map<number, Aim>();
  private actors = new Map<number, Actor>();
  private balloons: Balloon[] = [];
  private cast = '';
  private clock = 0;

  constructor() {
    super('pointer-test');
  }

  protected async boot(layer: HTMLElement): Promise<void> {
    this.world = null;
    this.aims = new Map();
    this.actors = new Map();
    this.balloons = [];
    this.cast = '';
    this.clock = 0;
    const stage = el('arcade-pane', layer);
    const hud = new TableHud(layer, '포인터 연습');
    this.hud = hud;
    this.audio = new TableAudio();
    hud.progress(0);
    const [{ ToyWorld }, { LOOKS }, { makeBalloon }] = await Promise.all([
      import('./table/world.js'),
      import('./table/room.js'),
      import('./pointer/balloon.js'),
    ]);
    if (this.hud !== hud) return;
    const world = new ToyWorld(stage, LOOKS.day);
    this.world = world;
    await world.load(session.players.map((player) => avatarOf(player.id)), (done) => hud.progress(done));
    if (this.world !== world) return;
    world.desk();
    world.light(0, 0, 12);
    for (let i = 0; i < BALLOONS; i++) this.balloons.push(this.inflate(world, makeBalloon, i));
    this.seat();
    hud.progress(null);
    hud.banner('풍선 터뜨리기', '겨누고 A');
    hud.hint('A 터뜨리기   ·   B 폰을 가만히 두고 밀림 재기   ·   기울이면 장난감도 기운다');
    this.audio.music('focus');
  }

  private inflate(world: ToyWorld, makeBalloon: (color: string) => Group, i: number): Balloon {
    const group = makeBalloon(COLORS[i % COLORS.length]!);
    world.add(group);
    const balloon: Balloon = { group, x: 0, y: 0, phase: i * 1.7, gone: 0, gust: 0 };
    this.place(balloon, i);
    return balloon;
  }

  /** Somewhere no other balloon is. */
  private place(balloon: Balloon, i: number): void {
    for (let tries = 0; tries < 30; tries++) {
      balloon.x = tries === 0 ? (i / (BALLOONS - 1) - 0.5) * 11 : (Math.random() - 0.5) * 12;
      balloon.y = 3.4 + Math.random() * 3;
      if (this.balloons.every((other) => other === balloon || Math.hypot(other.x - balloon.x, other.y - balloon.y) > 1.7)) return;
    }
  }

  private seat(): void {
    const { world, hud } = this;
    if (!world?.ready || !hud) return;
    // A phone that is away for a moment keeps its score and its mark (D48); one that left does not.
    for (const [id, aim] of this.aims) {
      if (session.players.some((player) => player.id === id)) continue;
      aim.crosshair.remove();
      this.aims.delete(id);
    }
    const players = session.presentPlayers;
    const cast = players.map((player) => `${player.id}:${avatarOf(player.id)}:${player.color}`).join();
    if (cast === this.cast) return;
    this.cast = cast;
    for (const actor of this.actors.values()) world.dismiss(actor);
    this.actors.clear();
    const gap = Math.min(2, 13 / Math.max(1, players.length));
    players.forEach((player, i) => {
      if (!this.aims.has(player.id)) this.aims.set(player.id, this.aimOf(player.color, hud));
      const key = avatarOf(player.id);
      if (!world.portraits[key]) {
        this.cast = '';
        // Without its toy a phone still aims; the next change of roster tries again.
        world.fetch(key).then(() => this.seat(), () => {});
        return;
      }
      const actor = world.cast(key, { color: player.color, ring: true });
      actor.group.position.set((i - (players.length - 1) / 2) * gap, 0, 0.6);
      actor.yaw = -90;
      actor.snap();
      this.actors.set(player.id, actor);
    });
  }

  private aimOf(color: string, hud: TableHud): Aim {
    const crosshair = el('pt-aim', hud.box);
    crosshair.style.setProperty('--pc', color);
    return {
      crosshair, x: 0.5, y: 0.5, seen: false, score: 0, tiltX: 0, tiltY: 0, shaking: 0, steady: null, stalled: false,
      from: { x: 0.5, y: 0.5 }, path: 0, since: this.clock,
    };
  }

  protected override onRoster(): void {
    this.seat();
  }

  protected override onGameAction(action: GameAction): void {
    const aim = this.aims.get(action.playerId);
    if (!aim) return;
    switch (action.kind) {
      case 'tilt':
        aim.tiltX = action.x;
        aim.tiltY = action.y;
        break;
      case 'pointer_move':
        if (aim.seen) aim.path += Math.hypot(action.x - aim.x, action.y - aim.y);
        aim.x = action.x;
        aim.y = action.y;
        if (!aim.seen) aim.from = { x: action.x, y: action.y };
        aim.seen = true;
        break;
      case 'stillness':
        aim.shaking = action.rate;
        aim.steady = action.still ? action.steadyMs / 1000 : null;
        aim.stalled = action.stalled;
        break;
      case 'swing':
        for (const balloon of this.balloons) balloon.gust = Math.max(balloon.gust, 0.4 + action.strength);
        this.actors.get(action.playerId)?.again('land');
        this.audio?.play('whoosh', action.strength);
        session.vibrate(action.playerId, [Math.round(30 + action.strength * 70)]);
        break;
      case 'button_down':
        if (action.button === 'A') this.shoot(action.playerId, aim);
        // HOME leaves for the lobby in every game, so re-centring is on B.
        if (action.button === 'B') {
          aim.from = { x: aim.x, y: aim.y };
          aim.path = 0;
          aim.since = this.clock;
          this.audio?.play('tick');
        }
        break;
      default:
        break;
    }
  }

  private shoot(id: number, aim: Aim): void {
    const { world, audio } = this;
    if (!world) return;
    const aspect = window.innerWidth / window.innerHeight;
    let hit: Balloon | null = null;
    let nearest = REACH;
    for (const balloon of this.balloons) {
      if (balloon.gone > 0) continue;
      const at = world.onScreen(balloon.group.position.toArray());
      const away = Math.hypot((at.x - aim.x) * aspect, at.y - aim.y);
      if (away < nearest) [hit, nearest] = [balloon, away];
    }
    if (!hit) {
      audio?.play('whoosh', 0.2);
      return;
    }
    const { x, y, z } = hit.group.position;
    hit.gone = 0.9;
    hit.group.visible = false;
    aim.score += 1;
    const color = session.players.find((player) => player.id === id)?.color ?? '#ffc61a';
    world.pop('+1', [x, y, z], color);
    world.confetti(x, y, z, 24);
    audio?.play('pop');
    this.actors.get(id)?.again('land');
    session.vibrate(id, [35]);
  }

  protected play(dt: number): void {
    const { hud, world } = this;
    if (!hud || !world) return;
    this.clock += dt;
    this.balloons.forEach((balloon, i) => {
      if (balloon.gone > 0) {
        balloon.gone -= dt;
        if (balloon.gone > 0) return;
        this.place(balloon, i + 1);
        balloon.group.visible = true;
      }
      balloon.gust = Math.max(0, balloon.gust - dt * 0.8);
      const sway = Math.sin(this.clock * (1.1 + balloon.gust * 7) + balloon.phase);
      balloon.group.position.set(balloon.x + sway * (0.16 + balloon.gust * 0.5), balloon.y + Math.sin(this.clock * 0.8 + balloon.phase) * 0.14, DEPTH);
      balloon.group.rotation.z = -sway * (0.06 + balloon.gust * 0.25);
    });
    const { size } = this.aims;
    const here = new Set(session.presentPlayers.map((player) => player.id));
    for (const [id, aim] of this.aims) aim.crosshair.hidden = !aim.seen || !here.has(id);
    const infos = session.presentPlayers.flatMap((player) => {
      const aim = this.aims.get(player.id);
      if (!aim) return [];
      const lean = this.actors.get(player.id)?.group;
      lean?.rotation.set(-aim.tiltY * 0.5, 0, -aim.tiltX * 0.5);
      aim.crosshair.style.left = `${aim.x * 100}%`;
      aim.crosshair.style.top = `${aim.y * 100}%`;
      const wandered = Math.hypot(aim.x - aim.from.x, aim.y - aim.from.y) * 100;
      const drift = `밀림 ${wandered.toFixed(0)}%/${Math.floor(this.clock - aim.since)}초`;
      const hand = aim.steady === null ? `흔들림 ${aim.shaking.toFixed(1)}` : `정지 ${aim.steady.toFixed(0)}초`;
      return [{
        id: player.id,
        key: avatarOf(player.id),
        name: player.name,
        color: player.color,
        main: `${aim.score}개`,
        // Ten cards have room for one number, the one B is there to measure; four for two.
        sub: aim.stalled
          ? '센서 멈춤'
          : size > 4
            ? drift
            : `${hand} · ${drift}${size > 3 ? '' : ` · 길이 ${(aim.path * 100).toFixed(0)}%`}`,
      }];
    });
    hud.showCards(infos, world.portraits);
  }

  protected draw(dt: number): void {
    this.world?.aim([0, 4.6, 16.5], [0, 2.5, 0], 0, dt, 36);
    this.world?.render(dt);
  }

  protected phoneView(player: SessionPlayer): ControllerView {
    const aim = this.aims.get(player.id);
    return {
      pad: 'classic',
      accent: player.color,
      labels: { A: '빵!', B: '밀림 재기' },
      headline: `풍선 ${aim?.score ?? 0}개`,
      detail: '화면을 겨누고 A',
    };
  }

  protected applyMute(muted: boolean): void {
    this.audio?.setMuted(muted);
  }

  protected dispose(): void {
    this.audio?.dispose();
    this.hud?.dispose();
    this.world?.dispose();
    this.audio = null;
    this.hud = null;
    this.world = null;
  }

  override debugState(): unknown {
    return {
      scene: 'pointer-test',
      balloons: this.balloons.filter((balloon) => balloon.gone <= 0).length,
      aims: [...this.aims].map(([id, { x, y, score, tiltX, tiltY }]) => ({ id, x, y, score, tiltX, tiltY })),
      view: this.world?.stats() ?? null,
    };
  }
}
