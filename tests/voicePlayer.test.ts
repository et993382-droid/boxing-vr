import { beforeEach, describe, expect, it, vi } from 'vitest';

const { createPlayerMock, speakKoMock, stopSpeakingMock } = vi.hoisted(() => ({
  createPlayerMock: vi.fn(),
  speakKoMock: vi.fn(),
  stopSpeakingMock: vi.fn(),
}));

vi.mock('expo-audio', () => ({ createAudioPlayer: createPlayerMock }));
vi.mock('../src/audio/tts', () => ({ speakKo: speakKoMock, stopSpeaking: stopSpeakingMock }));
vi.mock('../src/audio/voiceAssets', () => ({
  resolveCoachCueAudio: (coachId: string | null | undefined, cueKey: string) => {
    const pack = coachId || 'gwanjang';
    const offset = pack === 'gwanjang' ? 0 : 5000;
    if (cueKey.startsWith('combo:')) {
      const id = cueKey.slice('combo:'.length);
      if (!id.startsWith('b-')) return null;
      return {
        requestedCoachId: pack,
        coachId: pack,
        voiceName: pack,
        voiceLabel: '',
        cueKey,
        kind: 'combo',
        id,
        asset: 1000 + id.length + offset,
        fallback: false,
      };
    }
    if (cueKey === 'clapper_10s' || cueKey === 'clapper') {
      return {
        requestedCoachId: pack,
        coachId: pack,
        voiceName: pack,
        voiceLabel: '',
        cueKey,
        kind: 'clapper',
        id: 'clapper_10s',
        asset: 9001 + offset,
        fallback: false,
      };
    }
    if (cueKey.startsWith('drill:')) {
      const id = cueKey.slice('drill:'.length);
      if (id === 'missing') return null;
      return {
        requestedCoachId: pack,
        coachId: pack,
        voiceName: pack,
        voiceLabel: '',
        cueKey,
        kind: 'drill',
        id,
        asset: 7000 + id.length + offset,
        fallback: false,
      };
    }
    return null;
  },
}));

import {
  announceClapperCallout,
  announceComboCallout,
  announceDrillCue,
  coachVoicePlayer,
  stopVoiceCallout,
} from '../src/audio/voicePlayer';

interface MockPlayer {
  volume: number;
  seekTo: ReturnType<typeof vi.fn>;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}

function makePlayer(): MockPlayer {
  return {
    volume: 0,
    seekTo: vi.fn().mockResolvedValue(undefined),
    play: vi.fn(),
    pause: vi.fn(),
    release: vi.fn(),
  };
}

describe('voicePlayer — 실제 코치 음성 재생 + TTS 폴백', () => {
  let players: MockPlayer[];

  beforeEach(() => {
    coachVoicePlayer.dispose();
    players = [];
    createPlayerMock.mockReset();
    createPlayerMock.mockImplementation(() => {
      const p = makePlayer();
      players.push(p);
      return p;
    });
    speakKoMock.mockReset();
    stopSpeakingMock.mockReset();
  });

  it('기본 콤보는 녹음 음성(MP3)을 즉시 재생하고 TTS 는 쓰지 않는다', () => {
    announceComboCallout({ id: 'b-1-2', tokens: ['jab', 'straight'] });
    expect(createPlayerMock).toHaveBeenCalledTimes(1);
    expect(createPlayerMock).toHaveBeenCalledWith(1000 + 'b-1-2'.length);
    expect(players[0].volume).toBe(1);
    expect(players[0].seekTo).toHaveBeenCalledWith(0);
    expect(players[0].play).toHaveBeenCalledTimes(1);
    expect(speakKoMock).not.toHaveBeenCalled();
  });

  it('코치를 바꾸면 같은 콤보라도 그 코치 보이스 팩의 에셋을 재생한다', () => {
    announceComboCallout({ id: 'b-1-2', tokens: ['jab', 'straight'] }, 'sangmyung');
    expect(createPlayerMock).toHaveBeenCalledWith(1000 + 'b-1-2'.length + 5000);
    announceClapperCallout('jinwoo');
    expect(createPlayerMock).toHaveBeenCalledWith(9001 + 5000);
    announceDrillCue('slip', 'wonhyung');
    expect(createPlayerMock).toHaveBeenCalledWith(7000 + 'slip'.length + 5000);
    expect(speakKoMock).not.toHaveBeenCalled();
  });

  it('내 콤보(매핑 없는 id)는 기존 한국어 TTS 로 폴백한다', () => {
    announceComboCallout({ id: 'custom-1', tokens: ['jab', 'straight', 'hook'] });
    expect(createPlayerMock).not.toHaveBeenCalled();
    expect(speakKoMock).toHaveBeenCalledWith('원투훅!');
  });

  it('드릴 큐 녹음이 없으면 큐 문구를 TTS 로 폴백한다', () => {
    announceDrillCue('missing', 'gwanjang');
    expect(createPlayerMock).not.toHaveBeenCalled();
    expect(speakKoMock).toHaveBeenCalledWith('missing');
    announceDrillCue('duck');
    expect(createPlayerMock).toHaveBeenCalledWith(7000 + 'duck'.length);
  });

  it('새 콤보가 오면 직전 재생을 멈추고 바로 다음 음성을 재생한다(플레이어 재사용)', () => {
    announceComboCallout({ id: 'b-1-2', tokens: ['jab', 'straight'] });
    announceComboCallout({ id: 'b-1-2-3', tokens: ['jab', 'straight', 'hook'] });
    expect(players).toHaveLength(2);
    expect(players[0].pause).toHaveBeenCalledTimes(1);
    expect(players[1].play).toHaveBeenCalledTimes(1);

    // 같은 콤보를 다시 틀면 플레이어를 새로 만들지 않고 seekTo(0) 으로 재사용한다
    announceComboCallout({ id: 'b-1-2', tokens: ['jab', 'straight'] });
    expect(createPlayerMock).toHaveBeenCalledTimes(2);
    expect(players[1].pause).toHaveBeenCalledTimes(1);
    expect(players[0].play).toHaveBeenCalledTimes(2);
    expect(players[0].seekTo).toHaveBeenCalledTimes(2);
  });

  it('10초 콜아웃은 전용 녹음(clapper_10s)을 재생하고, 생성 실패 시에만 TTS 로 폴백한다', () => {
    announceClapperCallout();
    expect(createPlayerMock).toHaveBeenCalledWith(9001);
    expect(speakKoMock).not.toHaveBeenCalled();

    coachVoicePlayer.dispose();
    createPlayerMock.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    announceClapperCallout();
    expect(speakKoMock).toHaveBeenCalledWith('10초 남았어요! 마무리!');
    warn.mockRestore();
  });

  it('stopVoiceCallout 은 재생 중인 녹음과 TTS 를 모두 멈춘다', () => {
    announceComboCallout({ id: 'b-1-2', tokens: ['jab', 'straight'] });
    stopVoiceCallout();
    expect(players[0].pause).toHaveBeenCalledTimes(1);
    expect(stopSpeakingMock).toHaveBeenCalled();
  });

  it('녹음 재생 직전에는 남아 있는 이전 TTS 폴백 발화를 멈춘다', () => {
    announceComboCallout({ id: 'b-1-2', tokens: ['jab', 'straight'] });
    expect(stopSpeakingMock).toHaveBeenCalledTimes(1);
  });

  it('콤보를 많이 틀어도 플레이어 캐시는 최대 6개만 유지한다', () => {
    const ids = ['b-1', 'b-12', 'b-123', 'b-1234', 'b-12345', 'b-123456', 'b-1234567', 'b-12345678'];
    for (const id of ids) {
      announceComboCallout({ id, tokens: ['jab', 'straight'] });
    }
    expect(createPlayerMock).toHaveBeenCalledTimes(8);
    const released = players.filter((p) => p.release.mock.calls.length > 0);
    expect(released).toHaveLength(2);
  });
});
