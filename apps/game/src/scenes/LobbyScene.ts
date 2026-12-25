import Phaser from 'phaser';
import QRCode from 'qrcode';
import { avatarOf, nextAvatar } from '../avatars.js';
import { WEB_BUILD } from '../web.js';
import { session } from '../session.js';
import { GAMES, defaultMode, type GameDefinition, type GameMode } from '../games.js';
import { ROSTER } from './games/brawl/roster.js';
import { readMuted, writeMuted } from './games/layer.js';
import { TableAudio } from './games/table/audio.js';
import { LobbyHud } from './lobby/hud.js';
import type { LobbyView } from './lobby/view.js';
import { columnsFor, moveFocus } from './lobbyLayout.js';

/**
 * Lobby: how to join, who has joined, and what to play.
 *
 * The QR encodes the controllerUrl exactly as the server sent it; this scene
 * never builds that URL itself (ARCHITECTURE.md 6.1).
 *
 * Three ways to drive the menu, all of them complete: the thumb stick, a phone
 * held like a remote and pointed (a pointer drifts, so the selection snaps to
 * the nearest box and A confirms), and the PC's keyboard or mouse, so a game
 * can be reached with no phone connected at all.
 *
 * The menu is DOM and there at once. The desk behind it is three.js, comes when
 * it has loaded, and can fail to without taking the menu with it.
 */

interface Item {
  readonly game: GameDefinition;
  /** Which of this game's modes is chosen. Left and right move through them. */
  mode: number;
  /** Set once somebody picks a mode; until then the mode follows the room. */
  picked: boolean;
}

/** How far the stick goes before it means it, and how it repeats, milliseconds. */
const STICK_ON = 0.6;
const STICK_OFF = 0.35;
const REPEAT_FIRST = 380;
const REPEAT_NEXT = 170;

interface Stick {
  held: boolean;
  next: number;
  wand: boolean;
}

export class LobbyScene extends Phaser.Scene {
  private hud: LobbyHud | null = null;
  private view: LobbyView | null = null;
  private audio: TableAudio | null = null;
  private items: Item[] = [];
  private selected = 0;
  private columns = 1;
  private qrFor = '';
  /** Players present at the last refresh, to notice the room changing. */
  private lastPresent = -1;
  private sticks = new Map<number, Stick>();
  private sinceDraw = 0;
  /** Counts visits, so a load that finishes after leaving is ignored. */
  private visit = 0;
  private cleanups: Array<() => void> = [];

  constructor() {
    super('lobby');
  }

  create(): void {
    // Phaser reuses the scene instance, so everything a visit owns is set here.
    this.visit += 1;
    this.qrFor = '';
    this.lastPresent = -1;
    this.sinceDraw = 0;
    this.sticks = new Map();
    // The focus is the one thing kept on purpose: back from a game, the next
    // move is to play it again or the one beside it, and starting over at the
    // first tile made every return a walk across the menu.
    this.selected = Math.min(Math.max(0, this.selected), GAMES.length - 1);
    this.columns = columnsFor(GAMES.length);
    this.items = GAMES.map((game) => ({
      game,
      mode: Math.max(0, game.modes.indexOf(defaultMode(game, people()))),
      picked: false,
    }));
    // The stick and the pointer drive the menu, so both are on before a game is chosen.
    session.configureInput({ pointer: {}, stick: true });

    const hud = new LobbyHud(
      document.body,
      GAMES,
      this.columns,
      WEB_BUILD ? '안드로이드 Chrome으로 QR 찍기' : 'QR을 찍거나 코드를 입력',
      {
        onPick: (index) => this.select(index),
        onMode: (mode) => this.pickMode(mode),
        onStart: () => this.launch(),
      },
    );
    this.hud = hud;
    const audio = new TableAudio();
    this.audio = audio;
    const hush = (): void => audio.setMuted(readMuted() || document.hidden);
    hush();
    audio.music('lobby');
    document.addEventListener('visibilitychange', hush);
    void this.openStage(hud);

    const draw = (): void => {
      this.view?.draw(this.sinceDraw);
      this.sinceDraw = 0;
    };
    this.game.events.on(Phaser.Core.Events.POST_RENDER, draw);

    this.cleanups.push(
      () => document.removeEventListener('visibilitychange', hush),
      () => this.game.events.off(Phaser.Core.Events.POST_RENDER, draw),
      session.onPlayersChanged(() => this.refresh()),
      session.onAction((action) => {
        switch (action.kind) {
          case 'pointer_move':
            this.pointAt(action.playerId, action.x, action.y);
            break;
          case 'stick':
            this.steer(action.playerId, action.x, action.y, action.wand);
            break;
          case 'button_down':
            this.view?.greet(action.playerId);
            if (action.button === 'A') this.launch();
            if (action.button === 'B') this.move(1);
            if (action.button === 'MINUS') this.changeToy(action.playerId);
            break;
          default:
            break;
        }
      }),
    );

    // Keyboard is a first-class path, not a fallback: without it the lobby is a
    // dead screen whenever no phone is connected.
    const keys = this.input.keyboard;
    keys?.on('keydown-DOWN', () => this.move(1));
    keys?.on('keydown-UP', () => this.move(-1));
    keys?.on('keydown-LEFT', () => this.cycleMode(-1));
    keys?.on('keydown-RIGHT', () => this.cycleMode(1));
    keys?.on('keydown-ENTER', () => this.launch());
    keys?.on('keydown-SPACE', () => this.launch());
    keys?.on('keydown-M', () => {
      writeMuted(!readMuted());
      hush();
    });
    // Only as many number keys as there are names for.
    const NUMBER_KEYS = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE'];
    NUMBER_KEYS.forEach((name, index) => {
      if (index >= GAMES.length) return;
      keys?.on(`keydown-${name}`, () => {
        this.selected = index;
        this.launch();
      });
    });

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.visit += 1;
      for (const cleanup of this.cleanups) cleanup();
      this.cleanups = [];
      this.view?.dispose();
      this.view = null;
      audio.dispose();
      this.audio = null;
      hud.dispose();
      this.hud = null;
      for (const player of session.players) session.setView(player.id, null);
    });

    this.time.addEvent({ delay: 250, loop: true, callback: () => this.refresh() });
    this.refresh();
  }

  /** The desk with everybody's toy on it. The menu does not wait for it. */
  private async openStage(hud: LobbyHud): Promise<void> {
    const { visit } = this;
    try {
      const { LobbyView: View } = await import('./lobby/view.js');
      if (visit !== this.visit) return;
      const view = new View(hud.stage, () => this.audio?.play('land', 0.6));
      this.view = view;
      await view.load(session.players.map((player) => avatarOf(player.id)));
      if (visit === this.visit) this.refresh();
    } catch (error) {
      if (visit !== this.visit) return;
      // A browser without WebGL still gets a menu; a game will say what is wrong.
      session.log(`로비 3D 없음: ${error instanceof Error ? error.message : String(error)}`);
      this.view?.dispose();
      this.view = null;
    }
  }

  override update(_time: number, delta: number): void {
    this.sinceDraw += Math.min(0.1, delta / 1000);
  }

  // ---- driving the menu ----------------------------------------------------

  private pointAt(id: number, x: number, y: number): void {
    // A keyboard stand-in's arrows already move the focus directly, and its
    // synthesized pointer moving at the same time dragged the selection to
    // whichever tile the cursor drifted nearest.
    if (session.isLocal(id) || !this.hud) return;
    // Held in two hands it is a pad, and a pad that is also a pointer fights
    // its own stick.
    if (!this.sticks.get(id)?.wand) {
      this.hud.point(id, '#ffffff', null);
      return;
    }
    const color = session.players.find((player) => player.id === id)?.color ?? '#ffffff';
    this.hud.point(id, color, { x, y });
    this.select(this.hud.nearest({ x, y }));
  }

  private steer(id: number, x: number, y: number, wand: boolean): void {
    if (session.isLocal(id)) return;
    let stick = this.sticks.get(id);
    if (!stick) this.sticks.set(id, (stick = { held: false, next: 0, wand }));
    stick.wand = wand;
    const reach = Math.max(Math.abs(x), Math.abs(y));
    if (reach < STICK_OFF) stick.held = false;
    if (reach < STICK_ON) return;
    const now = this.time.now;
    if (stick.held && now < stick.next) return;
    stick.next = now + (stick.held ? REPEAT_NEXT : REPEAT_FIRST);
    stick.held = true;
    if (Math.abs(y) >= Math.abs(x)) this.move(y > 0 ? -1 : 1);
    else this.cycleMode(x > 0 ? 1 : -1);
  }

  private move(step: number): void {
    this.select(moveFocus(this.selected, this.items.length, this.columns, step > 0 ? 'down' : 'up'));
  }

  private select(index: number): void {
    if (index === this.selected) return;
    this.selected = index;
    this.audio?.play('move');
    this.showMenu();
  }

  /**
   * Move through this game's modes.
   *
   * Modes that the room cannot fill are still shown, greyed, with the reason.
   */
  private cycleMode(step: number): void {
    const item = this.items[this.selected];
    if (!item) return;
    const count = item.game.modes.length;
    this.pickMode((item.mode + step + count) % count);
  }

  private pickMode(mode: number): void {
    const item = this.items[this.selected];
    if (!item) return;
    if (mode !== item.mode) this.audio?.play('move');
    item.mode = mode;
    item.picked = true;
    this.showMenu();
  }

  private changeToy(id: number): void {
    nextAvatar(id, 1, session.players.map((player) => player.id));
    this.audio?.play('pop');
    this.refresh();
  }

  private launch(): void {
    const item = this.items[this.selected];
    const mode = item?.game.modes[item.mode];
    if (!item || !mode) return;

    const present = session.presentPlayers.length;
    if (present > mode.maxPlayers) {
      session.log(`${item.game.key}/${mode.key}: 최대 ${mode.maxPlayers}명`);
      this.audio?.play('bad');
      this.hud?.refuse();
      return;
    }
    // Below the minimum is allowed from the keyboard, because the keyboard
    // stand-ins are how this is played with no phone in the room at all.

    // Input is configured before the scene starts, so its very first frame is
    // already the right shape.
    session.configureInput(mode.input);
    session.log(`게임 시작 ${item.game.key} (${mode.key})`);
    this.scene.start(item.game.calibration ? 'calibration' : item.game.key, {
      mode: mode.key,
      next: item.game.key,
    });
  }

  // ---- drawing -------------------------------------------------------------

  private refresh(): void {
    const { hud } = this;
    if (!hud) return;
    const { room, players } = session;
    hud.setRoom(room?.roomCode ?? null, room ? shortUrl(room.controllerUrl) : '');
    if (room && this.qrFor !== room.controllerUrl) {
      this.qrFor = room.controllerUrl;
      void this.showQr(room.controllerUrl);
    }

    const present = people();
    if (present !== this.lastPresent) {
      this.lastPresent = present;
      // The menu is built before anyone has joined — phones always arrive after
      // the lobby is on screen — so the default chosen then was the default for
      // nobody: one player landed on a two-player mode. It follows the room
      // until somebody picks a mode themselves.
      for (const item of this.items) {
        if (!item.picked) item.mode = Math.max(0, item.game.modes.indexOf(defaultMode(item.game, present)));
      }
    }
    this.showMenu();

    this.view?.seat(players.map(({ id, color, present: here }) => ({ id, key: avatarOf(id), color, present: here })));
    const { view } = this;
    hud.showNames(
      players.map(({ id, name, color, present: here }) => ({ id, name, color, present: here, toy: ROSTER[avatarOf(id)].name })),
      (id) => (view?.world.ready ? view.feet(id) : { x: 0.5 + (id - 5.5) * 0.092, y: 0.88 }),
    );
    for (const player of players) {
      session.setView(player.id, {
        pad: 'action',
        labels: { A: '시작', B: '다음 게임', TRIGGER: ' ', MINUS: '캐릭터' },
        headline: ROSTER[avatarOf(player.id)].name,
        detail: '스틱으로 고르고 시작',
        accent: player.color,
      });
    }
  }

  private showMenu(): void {
    const present = people();
    const item = this.items[this.selected];
    const mode = item?.game.modes[item.mode];
    this.hud?.showMenu(this.items, this.selected, present, mode ? whyOf(mode, present) : '');
    this.hud?.setHint(hintFor());
  }

  private async showQr(controllerUrl: string): Promise<void> {
    const { visit } = this;
    const dataUrl = await QRCode.toDataURL(controllerUrl, {
      margin: 2,
      width: 640,
      color: { dark: '#24140f', light: '#ffffff' },
    });
    // The player may have started a game while the image was being made.
    if (visit === this.visit) this.hud?.setQr(dataUrl);
  }
}

/** An empty room is shown what one person could play, not a wall of grey. */
function people(): number {
  return Math.max(1, session.presentPlayers.length);
}

/** What the mode is, or why it cannot start with who is here. */
function whyOf(mode: GameMode, present: number): string {
  if (present < mode.minPlayers) return `${mode.minPlayers}명부터. 지금 ${present}명`;
  if (present > mode.maxPlayers) return `최대 ${mode.maxPlayers}명. 지금 ${present}명`;
  return mode.detail;
}

function hintFor(): string {
  const { players } = session;
  if (players.length === 0) return 'QR로 폰 연결   ·   폰이 없으면 N으로 키보드 참가   ·   ↑↓←→ + Enter';
  if (players.every((player) => session.isLocal(player.id))) return '↑↓ 게임   ·   ←→ 모드   ·   Enter 또는 Z로 시작   ·   M 소리 끄기';
  return '스틱으로 고르고 A로 시작   ·   좌우는 모드   ·   ─ 버튼은 캐릭터 바꾸기';
}

/**
 * The address without its scheme and query, for reading off the screen: the
 * room code is already shown in large type, and the web build's full URL was
 * wider than the column it sits in.
 */
function shortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname}`.replace(/\/$/, '');
  } catch {
    return url;
  }
}
