import {
  SENSOR_FLAG,
  SENSOR_FRAME_VERSION,
  encodeSensor,
  isViewMessage,
  type SensorFrame,
} from '@phonemote/protocol';
import { webSetup } from '@phonemote/peer';
import { formatSnapshot } from './debug.js';
import { clientId } from './identity.js';
import { PeerTransport } from './peerTransport.js';
import { SensorSource, checkSupport, type SensorSnapshot } from './sensors.js';
import { Transport, type ControllerLink, type TransportHandlers } from './transport.js';
import { ControllerUi } from './ui.js';
import { requestWakeLock, watchVisibility } from './wakelock.js';
import { WEB_BUILD } from './web.js';

/**
 * Controller entry point: capture raw sensors, send them, echo pings, buzz.
 * It knows nothing about the game (ARCHITECTURE.md P2).
 */

/** Slow enough to be negligible traffic, fast enough that a button still feels instant. */
const KEEPALIVE_INTERVAL_MS = 100;
const SENSOR_RESTART_AFTER_MS = 2000;
/** The closest two touch-driven frames of the action pad may be. */
const TOUCH_FRAME_GAP_MS = 8;

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('#app is missing from index.html');

const ui = new ControllerUi(app, { offerRootCa: !WEB_BUILD });
const support = checkSupport();

if (!support.supported && WEB_BUILD) {
  ui.setStatus('failed', `사용할 수 없음: ${support.missing.join(', ')}`);
  ui.showHelp('이 페이지는 Android 폰의 Chrome에서 열어야 합니다.');
} else if (!support.supported) {
  ui.setStatus('failed', `사용할 수 없음: ${support.missing.join(', ')}`);
  ui.showHelp(
    '이 페이지는 Android Chrome에서 HTTPS로 열어야 합니다.\n' +
      '인증서 경고를 무시하고 들어온 경우에도 센서는 동작하지만,\n' +
      '릴레이 연결은 루트 CA를 설치해야 합니다. README 3장을 보세요.',
  );
} else {
  start();
}

/** The relay on the LAN, or the game page itself in the web build (D60). */
function linkFor(
  roomCode: string,
  handlers: TransportHandlers,
  name: string | undefined,
): ControllerLink {
  if (!WEB_BUILD) return new Transport(roomCode, handlers, name, clientId());
  // Set up as the game set it up: its QR code's URL carries the same options.
  const params = new URLSearchParams(window.location.search);
  const configured: unknown = import.meta.env['VITE_PHONEMOTE_SERVER'];
  const setup = webSetup(params, typeof configured === 'string' ? configured : undefined);
  return new PeerTransport(roomCode, handlers, name, clientId(), {
    signaling: setup.signaling,
    iceServers: setup.iceServers,
    ...(setup.relay ? { relayUrl: setup.relay.url } : {}),
    // `?relay=only` skips the direct attempt, for testing the relay.
    relayOnly: params.get('relay') === 'only',
  });
}

function start(): void {
  const params = new URLSearchParams(window.location.search);
  const prefilled = (params.get('room') ?? '').toUpperCase().slice(0, 4);

  ui.setStatus('idle');
  ui.showJoinForm(prefilled, ({ roomCode, name }) => {
    // Started from a tap, which is also the moment a wake lock may be granted.
    void requestWakeLock();
    watchVisibility();
    run(roomCode, name);
  });
}

function run(roomCode: string, name: string): void {
  const sensors = new SensorSource();
  ui.onHoldModeChange((mode) => sensors.setHoldMode(mode));
  sensors.start();

  let seq = 0;
  let sent = 0;
  let dropped = 0;
  let framesThisSecond = 0;
  let lastSecond = performance.now();
  let hz = 0;

  const transport = linkFor(
    roomCode,
    {
      onState: (state, detail) => ui.setStatus(state, detail),
      onJoined: (playerId, color, resumed) => ui.showPad(color, playerId, resumed),
      onServerMessage: (message) => {
        if (message.type === 'vibrate') ui.vibrate(message.pattern);
        if (isViewMessage(message)) ui.setView(message.view);
        if (message.type === 'error') ui.setStatus('failed', message.message);
      },
      onGiveUp: (reason) => ui.showJoinAgain(reason),
    },
    name || undefined,
  );
  transport.connect();

  const send = (snapshot: SensorSnapshot, leaving = false): void => {
    const playerId = transport.currentPlayerId;
    // A hidden page still gets the occasional event; sending it would only feed
    // the game stale poses from a phone in someone's pocket.
    // The one exception is the frame that lets go of the stick on the way out.
    if (playerId === null || (!leaving && document.visibilityState !== 'visible')) return;

    ui.tilted(snapshot.orientation.beta, snapshot.orientation.gamma);
    const { stickX, stickY, wand } = ui.touch;
    const frame: SensorFrame = {
      playerId,
      seq,
      timestamp: snapshot.timestamp,
      orientation: snapshot.orientation,
      rotationRate: snapshot.rotationRate,
      acceleration: snapshot.acceleration,
      buttons: ui.takeButtonMask(),
      // One-handed, the phone is a remote or a wheel: its own axes are the ones
      // that mean something, however the page or the hold setting is turned.
      screenOrientation: wand ? 0 : snapshot.screenOrientation,
      version: SENSOR_FRAME_VERSION,
      motionSeq: snapshot.motionSeq,
      flags: snapshot.flags | (wand ? SENSOR_FLAG.WAND : 0),
      stickX,
      stickY,
    };

    // seq counts frames we meant to send, including the ones we drop, so the
    // game's loss figure covers backpressure drops instead of hiding them.
    seq = (seq + 1) % (1 << 24);
    if (transport.sendFrame(encodeSensor(frame))) {
      sent++;
      framesThisSecond++;
    } else {
      dropped++;
    }

    const now = performance.now();
    if (now - lastSecond >= 1000) {
      hz = (framesThisSecond * 1000) / (now - lastSecond);
      framesThisSecond = 0;
      lastSecond = now;
      ui.setDebugText(formatSnapshot(snapshot, sent, dropped, hz));
    }
  };

  let lastSentAt = performance.now();
  sensors.onFrame((snapshot) => {
    lastSentAt = performance.now();
    send(snapshot);
  });

  /**
   * A thumb should not wait for the next sensor event. These frames repeat the
   * motionSeq, so the game reads their touch and not their motion twice. A
   * change inside the gap goes out when the gap ends rather than being lost.
   */
  let lastTouchAt = Number.NEGATIVE_INFINITY;
  let touchTimer: number | null = null;
  const sendTouch = (): void => {
    touchTimer = null;
    lastTouchAt = performance.now();
    send(sensors.read());
  };
  ui.onPadInput(() => {
    if (touchTimer !== null) return;
    const wait = lastTouchAt + TOUCH_FRAME_GAP_MS - performance.now();
    if (wait <= 0) sendTouch();
    else touchTimer = window.setTimeout(sendTouch, wait);
  });
  const letGo = (): void => {
    ui.releasePad();
    send(sensors.read(), true);
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') letGo();
  });
  // The action pad moves its buttons from under the fingers when the page turns.
  // The classic one does not, and a bowler's ball must not leave the hand for it.
  const moved = (): void => {
    if (ui.padShown) letGo();
  };
  screen.orientation?.addEventListener('change', moved);
  window.addEventListener('blur', moved);

  /**
   * Sending is driven by the sensor, so a stalled sensor would take the buttons
   * down with it. This keeps a slow trickle going: those frames carry the same
   * motionSeq, which is exactly how the game knows to freeze the motion while
   * still honouring a button press.
   */
  window.setInterval(() => {
    if (transport.currentPlayerId === null) return;
    const now = performance.now();
    if (now - lastSentAt >= KEEPALIVE_INTERVAL_MS) {
      lastSentAt = now;
      send(sensors.read());
    }

    const silent = now - sensors.lastEventAt;
    if (silent < SENSOR_RESTART_AFTER_MS) return;
    ui.setStatus('joined', `센서 멈춤 ${(silent / 1000).toFixed(0)}초`);
    // Android sometimes stops delivering after a spell in the background, and a
    // fresh registration is the only thing that reliably brings it back.
    sensors.restart();
  }, KEEPALIVE_INTERVAL_MS);
}
