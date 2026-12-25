import { describe, expect, it } from 'vitest';
import { SENSOR_FRAME_BYTES, SENSOR_FRAME_BYTES_V1, SENSOR_FRAME_BYTES_V2 } from '../constants.js';
import { MalformedTraceError, parseTrace, serializeTrace, TRACE_VERSION } from '../trace.js';

const header = {
  trace: TRACE_VERSION,
  roomCode: 'TEST',
  playerId: 1,
  startedAt: '2026-01-01T00:00:00.000Z',
  note: 'lengths',
} as const;

describe('parseTrace frame lengths', () => {
  it('reads v1, v2 and v3 frames', () => {
    const lengths = [SENSOR_FRAME_BYTES_V1, SENSOR_FRAME_BYTES_V2, SENSOR_FRAME_BYTES];
    const text = serializeTrace(header, lengths.map((length) => new ArrayBuffer(length)));
    expect(parseTrace(text).frames.map((frame) => frame.byteLength)).toEqual([56, 68, 76]);
  });

  it('rejects any other length', () => {
    const text = serializeTrace(header, [new ArrayBuffer(72)]);
    expect(() => parseTrace(text)).toThrow(MalformedTraceError);
  });
});
