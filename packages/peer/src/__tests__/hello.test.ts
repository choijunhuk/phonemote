import { afterEach, expect, it, vi } from 'vitest';
import { directLink } from '../link.js';
import { CONTROL_CHANNEL, SENSOR_CHANNEL, answer } from '../rtc.js';
import type { Signaling } from '../signaling.js';

/** What the room hears from a phone whose packets do not arrive in the order they were sent. */

class FakeChannel extends EventTarget {
  binaryType = '';
  readyState = 'open';
  constructor(readonly label: string) {
    super();
  }
  say(text: string): void {
    this.dispatchEvent(new MessageEvent('message', { data: text }));
  }
}

class FakeConnection extends EventTarget {
  static last: FakeConnection;
  connectionState = 'connected';
  constructor() {
    super();
    FakeConnection.last = this;
  }
  setRemoteDescription = (): Promise<void> => Promise.resolve();
  setLocalDescription = (): Promise<void> => Promise.resolve();
  createAnswer = (): Promise<{ sdp: string }> => Promise.resolve({ sdp: '' });
  close(): void {}
  announce(channel: FakeChannel): void {
    this.dispatchEvent(Object.assign(new Event('datachannel'), { channel }));
  }
}

const signaling = { send: () => undefined } as unknown as Signaling;

function room(): { heard: string[]; caller: FakeConnection } {
  vi.stubGlobal('RTCPeerConnection', FakeConnection);
  const heard: string[] = [];
  void answer(signaling, 'phone', '', { iceServers: [] }).link.then((peer) =>
    directLink(peer, 1000).onControl((text) => heard.push(text)),
  );
  return { heard, caller: FakeConnection.last };
}

afterEach(() => vi.unstubAllGlobals());

it('hears a hello that overtook the sensor channel', async () => {
  const { heard, caller } = room();
  const control = new FakeChannel(CONTROL_CHANNEL);
  caller.announce(control);
  await Promise.resolve();
  control.say('hello');
  caller.announce(new FakeChannel(SENSOR_CHANNEL));
  await vi.waitFor(() => expect(heard).toEqual(['hello']));
  control.say('pong');
  expect(heard).toEqual(['hello', 'pong']);
});

it('hears a hello in the usual order once', async () => {
  const { heard, caller } = room();
  const control = new FakeChannel(CONTROL_CHANNEL);
  caller.announce(control);
  caller.announce(new FakeChannel(SENSOR_CHANNEL));
  await new Promise((resolve) => setTimeout(resolve));
  control.say('hello');
  expect(heard).toEqual(['hello']);
});
