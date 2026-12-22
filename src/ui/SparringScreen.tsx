/**
 * 스파링 화면.
 *
 * 1) 상대 스타일(인파이터/아웃복서/카운터) 선택
 * 2) 3라운드 스파링: AI 상태머신 vs 플레이어 펀치·회피·가드
 *    - 입력: 터치 버튼 + 스와이프 회피, 손에 들고(센서), 카드보드(머리 회피 센서 + 후면 카메라), 거치(전면 카메라)
 *    - 사운드: 클린 히트·가드·헛스윙·피격(묵직한 저음+링잉)·라운드 벨 + 진동
 * 3) 매 공방을 기보로 기록 → 경기 종료 시 AsyncStorage 저장 → 바둑식 복기로 연결
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  DODGE_LABELS,
  GUARD_LABELS,
  PUNCH_LABELS,
  STYLE_LABELS,
  type BoxerStyle,
  type DodgeDirection,
  type HandSide,
  type PunchType,
} from '../types';
import { colors, hpColor, radius, spacing } from '../theme';
import { AI_PROFILES } from '../game/BoxingAI';
import { classifySwipe } from '../motion/TouchGesture';
import {
  SparringEngine,
  type ExchangeRecord,
  type MatchResult,
  type RoundPoints,
  type SparringEvent,
  type SparringRecord,
  type SparringSnapshot,
  type SparringUpdate,
} from '../game/SparringEngine';
import type { AIState } from '../game/BoxingAI';
import { soundForAiPunchResult, soundForPlayerPunchResult } from '../audio/soundPlan';
import { soundEngine } from '../audio/SoundEngine';
import type { CameraTrackerMessage } from '../motion/CameraTracker';
import { useSensorMotion, type LookAngles } from '../motion/useMotionInput';
import { idlePose, punchPose } from '../render/pose';
import { createDefaultRenderState, type RingRenderState } from '../render/ringState';
import { aiPunchSide } from '../replay/ReplayPose';
import { summarizeReplay, type ReplaySummary } from '../replay/ReplayAnalyzer';
import type { AppSettings } from '../storage/replayStorage';
import { replayStore } from '../storage/replayStorage';
import { AppButton, Card, HpBar, Pill, SectionTitle, StereoHUD } from './components';
import { CAMERA_PREVIEW_STYLE, CameraTrackerView } from './CameraTrackerView';
import { RingGLView } from './RingGLView';
import { formatClock, formatDuration, resultInfo } from './format';

export interface SparringScreenProps {
  settings: AppSettings;
  onChangeSettings: (patch: Partial<AppSettings>) => void;
  onBack: () => void;
  onOpenReplay: (id: string) => void;
}

type Step = 'select' | 'fight' | 'summary';

interface SparringUiState {
  step: Step;
  style: BoxerStyle;
  roundSeconds: number;
  snapshot: SparringSnapshot | null;
  record: SparringRecord | null;
  summary: ReplaySummary | null;
  toast: string;
  toastColor: string;
  guardUp: boolean;
}

const INITIAL_UI: SparringUiState = {
  step: 'select',
  style: 'infighter',
  roundSeconds: 60,
  snapshot: null,
  record: null,
  summary: null,
  toast: '',
  toastColor: colors.text,
  guardUp: true,
};

const AI_STATE_KR: Record<AIState, string> = {
  idle: '경계',
  approach: '접근',
  retreat: '후퇴',
  feint: '페인트',
  attack: '공격',
  recover: '회수',
  stunned: '스턴',
};

const STYLE_DESCRIPTIONS: Record<BoxerStyle, string> = {
  infighter:
    '거리를 좁혀 훅·어퍼컷 근거리 콤보를 쏟아냅니다. 펀치를 뻗는 순간 가드가 열리니 카운터를 노리세요.',
  outboxer:
    '원거리에서 잽·스트레이트 원투를 넣고 바로 빠집니다. 거리를 좁히거나 원투 타이밍에 슬립으로 파고드세요.',
  counter:
    '가드를 단단히 지키며 플레이어의 회수 지연·헛스윙·회피 순간을 노려 역습합니다. 펀치 후 회수를 빠르게!',
};

const STYLE_TAGS: Record<BoxerStyle, string[]> = {
  infighter: ['근거리', '훅·어퍼컷', '공격적'],
  outboxer: ['원거리', '잽·원투', '치고 빠지기'],
  counter: ['가드 하이', '카운터', '반격'],
};

function gradeFromRecord(record: SparringRecord): string {
  const s = record.judgeScore;
  return `${s.player} : ${s.ai}`;
}

export function SparringScreen({ settings, onChangeSettings, onBack, onOpenReplay }: SparringScreenProps) {
  const [ui, setUi] = useState<SparringUiState>(INITIAL_UI);

  const stepRef = useRef<Step>('select');
  const engineRef = useRef<SparringEngine | null>(null);
  const snapshotRef = useRef<SparringSnapshot | null>(null);
  const guardUpRef = useRef(true);
  const lookRef = useRef<LookAngles>({ yaw: 0, pitch: 0 });
  const animRef = useRef<{
    playerPunch: { side: HandSide; punch: PunchType; untilMs: number } | null;
    aiPunch: { side: HandSide; punch: PunchType; untilMs: number } | null;
    playerFlashUntil: number;
    aiFlashUntil: number;
  }>({ playerPunch: null, aiPunch: null, playerFlashUntil: 0, aiFlashUntil: 0 });
  const renderStateRef = useRef<RingRenderState>(createDefaultRenderState());
  const mountedRef = useRef(true);
  const swipeStartAtRef = useRef(0);
  const uiTickRef = useRef(0);

  const applyUpdate = useCallback((update: SparringUpdate) => {
    const now = Date.now();
    for (const ev of update.events) {
      if (ev.type === 'roundStart') {
        soundEngine.play('bell_start');
        setUi((prev) => ({ ...prev, toast: `${ev.round}라운드 시작!`, toastColor: colors.gold, snapshot: update.snapshot }));
      } else if (ev.type === 'roundEnd') {
        soundEngine.play('bell_end');
        setUi((prev) => ({ ...prev, toast: `${ev.round}라운드 종료`, toastColor: colors.gold, snapshot: update.snapshot }));
      } else if (ev.type === 'matchEnd') {
        soundEngine.play('bell_end');
        const engine = engineRef.current;
        const record = engine ? engine.getRecord() : null;
        stepRef.current = 'summary';
        if (record) {
          const summary = summarizeReplay(record);
          void replayStore.save(record).catch((err) => console.warn('[Sparring] save failed', err));
          setUi((prev) => ({
            ...prev,
            step: 'summary',
            snapshot: update.snapshot,
            record,
            summary,
          }));
        }
      } else if (ev.type === 'exchange') {
        const ex = ev.exchange;
        if (ex.actor === 'player' && ex.action !== 'feint') {
          const side: HandSide = ex.side ?? 'L';
          animRef.current.playerPunch = { side, punch: ex.action as PunchType, untilMs: now + 200 };
          const snd = soundForPlayerPunchResult(ex.result);
          if (snd) soundEngine.play(snd);
          if (ex.result === 'cleanHit' || ex.result === 'counter') {
            animRef.current.aiFlashUntil = now + 260;
            setUi((prev) => ({
              ...prev,
              toast: `${ex.result === 'counter' ? '카운터!' : '클린 히트!'} -${ex.damage}`,
              toastColor: ex.result === 'counter' ? colors.gold : colors.green,
              snapshot: update.snapshot,
            }));
          } else if (ex.result === 'guardBlock') {
            setUi((prev) => ({ ...prev, toast: '가드에 막힘', toastColor: colors.amber, snapshot: update.snapshot }));
          } else {
            setUi((prev) => ({ ...prev, toast: '헛스윙!', toastColor: colors.amber, snapshot: update.snapshot }));
          }
        } else if (ex.actor === 'ai') {
          if (ex.action === 'feint') {
            setUi((prev) => ({ ...prev, toast: '페인트 주의!', toastColor: colors.blue, snapshot: update.snapshot }));
          } else {
            const punch = ex.action as PunchType;
            animRef.current.aiPunch = { side: aiPunchSide(punch, ex.index), punch, untilMs: now + 220 };
            const snd = soundForAiPunchResult(ex.result, ex.damage);
            if (snd) soundEngine.play(snd);
            if (ex.result === 'cleanHit' || ex.result === 'counter') {
              animRef.current.playerFlashUntil = now + 340;
              setUi((prev) => ({
                ...prev,
                toast: `${ex.result === 'counter' ? '카운터 피격!' : '피격!'} -${ex.damage}`,
                toastColor: colors.red,
                snapshot: update.snapshot,
              }));
            } else if (ex.result === 'guardBlock') {
              setUi((prev) => ({ ...prev, toast: '가드 블록', toastColor: colors.blue, snapshot: update.snapshot }));
            } else if (ex.result === 'dodged') {
              setUi((prev) => ({
                ...prev,
                toast: `회피! ${ex.dodgeDirection ? DODGE_LABELS[ex.dodgeDirection] : ''}`,
                toastColor: colors.green,
                snapshot: update.snapshot,
              }));
            } else {
              setUi((prev) => ({ ...prev, toast: '상대 헛스윙! 반격 찬스', toastColor: colors.green, snapshot: update.snapshot }));
            }
          }
        }
      } else if (ev.type === 'rejected') {
        setUi((prev) => ({
          ...prev,
          toast: ev.reason === 'too-tired' ? '체력이 부족합니다' : '라운드 진행 중이 아닙니다',
          toastColor: colors.amber,
          snapshot: update.snapshot,
        }));
      }
    }
    snapshotRef.current = update.snapshot;
    setUi((prev) => (prev.snapshot === update.snapshot && prev.step !== 'summary' ? prev : { ...prev, snapshot: update.snapshot }));
  }, []);
  const applyUpdateRef = useRef(applyUpdate);
  applyUpdateRef.current = applyUpdate;

  const startFight = useCallback((style: BoxerStyle, roundSeconds: number) => {
    const engine = new SparringEngine({ style, rounds: 3, roundSeconds, breakSeconds: 5 });
    engineRef.current = engine;
    guardUpRef.current = true;
    animRef.current = { playerPunch: null, aiPunch: null, playerFlashUntil: 0, aiFlashUntil: 0 };
    stepRef.current = 'fight';
    const update = engine.start(Date.now());
    applyUpdateRef.current(update);
    soundEngine.play('bell_start');
    setUi((prev) => ({
      ...prev,
      step: 'fight',
      style,
      record: null,
      summary: null,
      snapshot: update.snapshot,
      guardUp: true,
      toast: '1라운드 시작!',
      toastColor: colors.gold,
    }));
  }, []);

  const handlePunch = useCallback((punch: PunchType, side?: HandSide, power = 1) => {
    if (stepRef.current !== 'fight') return;
    const engine = engineRef.current;
    if (!engine || engine.isFinished) return;
    const update = engine.submitPlayerAction({ kind: 'punch', punch, side, power, timestamp: Date.now() });
    applyUpdateRef.current(update);
  }, []);

  const handleDodge = useCallback((direction: DodgeDirection) => {
    if (stepRef.current !== 'fight') return;
    const engine = engineRef.current;
    if (!engine || engine.isFinished) return;
    const update = engine.submitPlayerAction({ kind: 'dodge', direction, timestamp: Date.now() });
    applyUpdateRef.current(update);
  }, []);

  const toggleGuard = useCallback(() => {
    if (stepRef.current !== 'fight') return;
    const engine = engineRef.current;
    if (!engine || engine.isFinished) return;
    guardUpRef.current = !guardUpRef.current;
    const update = engine.submitPlayerAction({ kind: 'guard', up: guardUpRef.current, timestamp: Date.now() });
    setUi((prev) => ({ ...prev, guardUp: guardUpRef.current }));
    applyUpdateRef.current(update);
  }, []);

  const handleCameraMessage = useCallback(
    (msg: CameraTrackerMessage) => {
      if (msg.type === 'punch') handlePunch(msg.punch, msg.side, msg.power);
      else if (msg.type === 'dodge') handleDodge(msg.direction);
    },
    [handleDodge, handlePunch],
  );

  // 센서 입력
  const sensorCallbacks = useMemo(
    () => ({
      onPunch: (p: { type: PunchType; side: HandSide; power: number }) => handlePunch(p.type, p.side, p.power),
      onDodge: (d: { direction: DodgeDirection }) => handleDodge(d.direction),
    }),
    [handleDodge, handlePunch],
  );
  useSensorMotion({ mode: settings.inputMode, active: ui.step === 'fight', callbacks: sensorCallbacks, lookRef });

  // 화면 터치 스와이프 → 회피 (거치/시뮬레이터/손에 들고 모드)
  const swipePan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => stepRef.current === 'fight',
        onMoveShouldSetPanResponder: (_evt, g) => stepRef.current === 'fight' && (Math.abs(g.dx) > 12 || Math.abs(g.dy) > 12),
        onPanResponderGrant: () => {
          swipeStartAtRef.current = Date.now();
        },
        onPanResponderRelease: (_evt, g) => {
          const duration = swipeStartAtRef.current > 0 ? Date.now() - swipeStartAtRef.current : 0;
          const dir = classifySwipe(g.dx, g.dy, duration > 0 ? duration : 100);
          if (dir) handleDodge(dir);
        },
      }),
    [handleDodge],
  );

  // 화면 진입 시 이 화면에서 쓰는 사운드만 미리 생성 (앱 시작 시 일괄 생성 방지)
  useEffect(() => {
    soundEngine.warmup(['bell_start', 'bell_end', 'hit_clean', 'hit_guard', 'whoosh', 'hurt_light', 'hurt_heavy']);
  }, []);

  // 메인 루프
  useEffect(() => {
    mountedRef.current = true;
    const id = setInterval(() => {
      const now = Date.now();
      const engine = engineRef.current;
      if (stepRef.current === 'fight' && engine && !engine.isFinished) {
        const update = engine.advance(now);
        if (update.events.length > 0) {
          applyUpdateRef.current(update);
        } else {
          // 이벤트가 없어도 타이머·거리·가드 표시를 갱신한다 (약 10fps)
          snapshotRef.current = update.snapshot;
          uiTickRef.current += 1;
          if (uiTickRef.current % 2 === 0) {
            setUi((prev) => (prev.step === 'fight' ? { ...prev, snapshot: update.snapshot } : prev));
          }
        }
      }

      const snap = snapshotRef.current;
      const anim = animRef.current;
      const rs = renderStateRef.current;
      rs.mode = 'sparring';
      rs.cameraMode = 'firstPerson';
      rs.mitt = { ...rs.mitt, visible: false, flash: 0 };
      rs.showPlayerFigure = false;
      rs.showAI = true;
      rs.headYaw = lookRef.current.yaw * 0.55;
      rs.headPitch = lookRef.current.pitch * 0.55;
      if (snap) {
        rs.playerPos = snap.playerPos;
        rs.aiPos = snap.aiPos;
        rs.distanceCm = snap.distanceCm;

        let ppose = idlePose(snap.playerGuard);
        if (snap.dodging === 'left') ppose.leanX = -0.65;
        else if (snap.dodging === 'right') ppose.leanX = 0.65;
        else if (snap.dodging === 'duck') ppose.crouch = 0.9;
        else if (snap.dodging === 'leanBack') ppose.leanZ = -0.7;
        if (anim.playerPunch && now < anim.playerPunch.untilMs) {
          ppose = punchPose(anim.playerPunch.punch, anim.playerPunch.side, snap.playerGuard);
        }
        if (now < anim.playerFlashUntil) ppose.flash = (anim.playerFlashUntil - now) / 340;
        rs.playerPose = ppose;

        let apose = idlePose(snap.aiGuard);
        apose.leanX = snap.aiPos.x * 0.4;
        if (anim.aiPunch && now < anim.aiPunch.untilMs) {
          apose = punchPose(anim.aiPunch.punch, anim.aiPunch.side, snap.aiGuard);
          apose.leanX = snap.aiPos.x * 0.4;
        }
        if (now < anim.aiFlashUntil) apose.flash = (anim.aiFlashUntil - now) / 260;
        rs.aiPose = apose;
      }
    }, 50);
    return () => {
      mountedRef.current = false;
      clearInterval(id);
      soundEngine.stopAll();
    };
  }, []);

  const handleBack = useCallback(() => {
    stepRef.current = 'select';
    engineRef.current = null;
    soundEngine.stopAll();
    onBack();
  }, [onBack]);

  const snap = ui.snapshot;
  const isCameraMode = settings.inputMode === 'cardboard' || settings.inputMode === 'stand';
  const cameraFacing = settings.inputMode === 'cardboard' ? 'environment' : 'user';

  // ── 스타일 선택 ─────────────────────────────────────────────
  if (ui.step === 'select') {
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <AppButton label="‹ 홈" small variant="ghost" onPress={onBack} />
          <Text style={styles.headerTitle}>스파링</Text>
          <AppButton
            label={`VR ${settings.vrMode ? 'ON' : 'OFF'}`}
            small
            variant={settings.vrMode ? 'primary' : 'secondary'}
            onPress={() => onChangeSettings({ vrMode: !settings.vrMode })}
          />
        </View>

        <Card>
          <Text style={styles.cardTitle}>라운드 길이</Text>
          <View style={{ flexDirection: 'row', marginTop: 8 }}>
            {[30, 60].map((sec) => (
              <AppButton
                key={sec}
                label={`3라운드 × ${sec}초`}
                small
                active={ui.roundSeconds === sec}
                variant={ui.roundSeconds === sec ? 'primary' : 'secondary'}
                onPress={() => setUi((prev) => ({ ...prev, roundSeconds: sec }))}
                style={{ marginRight: 8 }}
              />
            ))}
          </View>
          <Text style={styles.helpText}>
            라운드 사이 5초 휴식. 모든 공방은 기보(수)로 기록되어 경기 후 바둑 복기처럼 한 수씩 되짚을 수 있습니다.
          </Text>
        </Card>

        <SectionTitle text="상대 AI 복서 선택" />
        {(['infighter', 'outboxer', 'counter'] as BoxerStyle[]).map((style) => (
          <Card key={style} style={{ marginBottom: spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={styles.styleTitle}>{STYLE_LABELS[style]}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
                  {STYLE_TAGS[style].map((t) => (
                    <Pill key={t} text={t} color={style === 'infighter' ? colors.red : style === 'outboxer' ? colors.blue : colors.purple} />
                  ))}
                </View>
                <Text style={styles.helpText}>{STYLE_DESCRIPTIONS[style]}</Text>
              </View>
            </View>
            <AppButton
              label={`${STYLE_LABELS[style]}와 대전 시작`}
              variant="primary"
              onPress={() => startFight(style, ui.roundSeconds)}
              style={{ marginTop: 10 }}
            />
          </Card>
        ))}
      </ScrollView>
    );
  }

  // ── 경기 요약 ───────────────────────────────────────────────
  if (ui.step === 'summary' && ui.record && ui.summary) {
    const record = ui.record;
    const summary = ui.summary;
    const info = resultInfo(record.result);
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.content}>
        <View style={styles.headerRow}>
          <AppButton label="‹ 홈" small variant="ghost" onPress={handleBack} />
          <Text style={styles.headerTitle}>스파링 결과</Text>
          <View style={{ width: 56 }} />
        </View>

        <Card style={{ alignItems: 'center' }}>
          <Text style={[styles.resultBig, { color: info.color }]}>{info.label}</Text>
          <Text style={styles.resultSub}>
            vs {record.styleName} · {'판정'} {gradeFromRecord(record)}
            {record.finishReason === 'ko' ? ' · KO' : ''}
          </Text>
          <View style={styles.hpSummaryRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.hpSummaryLabel}>내 체력</Text>
              <Text style={styles.hpSummaryValue}>{Math.round(record.playerHp)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.hpSummaryLabel}>상대 체력</Text>
              <Text style={styles.hpSummaryValue}>{Math.round(record.aiHp)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.hpSummaryLabel}>소요 시간</Text>
              <Text style={styles.hpSummaryValue}>{formatDuration(record.durationMs)}</Text>
            </View>
          </View>
        </Card>

        <SectionTitle text="라운드별 점수" />
        {record.roundPoints.map((rp: RoundPoints) => (
          <View key={rp.round} style={styles.roundRow}>
            <Text style={styles.roundRowText}>R{rp.round}</Text>
            <Text style={[styles.roundRowText, { color: rp.player >= rp.ai ? colors.green : colors.textDim }]}>
              나 {rp.player}
            </Text>
            <Text style={[styles.roundRowText, { color: rp.ai >= rp.player ? colors.red : colors.textDim }]}>
              상대 {rp.ai}
            </Text>
            <Text style={styles.roundRowSub}>
              피해 {rp.playerDamage} / {rp.aiDamage}
            </Text>
          </View>
        ))}

        <SectionTitle text="코칭 분석" />
        <Card>
          <View style={styles.statGrid}>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{Math.round(summary.playerAccuracy * 100)}%</Text>
              <Text style={styles.statLabel}>명중률</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{summary.playerCleanHits}</Text>
              <Text style={styles.statLabel}>클린 히트</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{summary.dodges}</Text>
              <Text style={styles.statLabel}>회피</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{summary.lateRecoveryCount}</Text>
              <Text style={styles.statLabel}>회수 지연 피격</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{summary.damageDealt}</Text>
              <Text style={styles.statLabel}>입힌 피해</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statValue}>{summary.damageTaken}</Text>
              <Text style={styles.statLabel}>받은 피해</Text>
            </View>
          </View>
          {summary.coachingSummary.map((line, i) => (
            <Text key={i} style={styles.coachLine}>
              · {line}
            </Text>
          ))}
        </Card>

        <View style={{ marginTop: spacing.lg }}>
          <AppButton
            label="🔍 바둑식 복기 보기 (수 하나씩 되짚기)"
            variant="gold"
            onPress={() => onOpenReplay(record.id)}
            style={{ marginBottom: 8 }}
          />
          <View style={{ flexDirection: 'row' }}>
            <AppButton
              label="다시 도전"
              variant="secondary"
              onPress={() => {
                stepRef.current = 'select';
                engineRef.current = null;
                setUi((prev) => ({ ...INITIAL_UI, roundSeconds: prev.roundSeconds, style: prev.style }));
              }}
              style={{ flex: 1, marginRight: 8 }}
            />
            <AppButton label="홈으로" variant="secondary" onPress={handleBack} style={{ flex: 1 }} />
          </View>
        </View>
      </ScrollView>
    );
  }

  // ── 경기 화면 ───────────────────────────────────────────────
  const playerHpRatio = snap ? snap.playerHp / snap.maxHp : 1;
  const aiHpRatio = snap ? snap.aiHp / snap.maxHp : 1;

  return (
    <View style={styles.root}>
      <RingGLView stateRef={renderStateRef} vrMode={settings.vrMode} style={{ flex: 1 }}>
        {/* 스와이프 회피 감지 (버튼 뒤 레이어) */}
        <View style={StyleSheet.absoluteFill} {...swipePan.panHandlers} />

        {settings.vrMode ? (
          <View style={styles.vrOverlay} pointerEvents="none">
            <StereoHUD
              topText={snap ? `${snap.round}/${snap.rounds}라운드 · ${formatClock(snap.timeLeftMs)} · 나 ${Math.round(snap.playerHp)} · 상대 ${Math.round(snap.aiHp)}` : ''}
              mainText={snap ? ui.toast || `거리 ${snap.distanceCm}cm · ${GUARD_LABELS[snap.playerGuard]}` : ''}
              subText={snap ? `상대 ${STYLE_LABELS[ui.style]} · ${AI_STATE_KR[snap.aiState]}` : ''}
              color={ui.toastColor}
            />
          </View>
        ) : (
          <View style={styles.hud} pointerEvents="box-none">
            <View style={styles.hudTopRow}>
              <AppButton label="‹ 포기" small variant="ghost" onPress={handleBack} />
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Pill text={snap ? `R${snap.round}/${snap.rounds}` : 'R1/3'} color={colors.gold} />
                <Pill
                  text={snap && snap.phase === 'break' ? `휴식 ${formatClock(snap.breakLeftMs)}` : formatClock(snap?.timeLeftMs ?? 0)}
                  color={colors.text}
                />
              </View>
              <AppButton
                label={`VR ${settings.vrMode ? 'ON' : 'OFF'}`}
                small
                variant={settings.vrMode ? 'primary' : 'ghost'}
                onPress={() => onChangeSettings({ vrMode: !settings.vrMode })}
              />
            </View>

            {snap ? (
              <View style={styles.hpRow} pointerEvents="none">
                <HpBar label="나" value={snap.playerHp} max={snap.maxHp} color={hpColor(playerHpRatio)} />
                <HpBar
                  label={`상대 ${STYLE_LABELS[ui.style]}`}
                  value={snap.aiHp}
                  max={snap.maxHp}
                  color={colors.blue}
                  align="right"
                />
              </View>
            ) : null}

            {snap ? (
              <View style={styles.statusRow} pointerEvents="none">
                <Pill
                  text={`내 가드: ${GUARD_LABELS[snap.playerGuard]}`}
                  color={snap.playerGuard === 'high' ? colors.green : snap.playerGuard === 'recovering' ? colors.amber : colors.red}
                />
                <Pill text={`거리 ${snap.distanceCm}cm`} color={colors.textDim} />
                <Pill text={`체력 ${snap.playerStamina}`} color={snap.playerStamina < 25 ? colors.red : colors.blue} />
                <Pill text={`상대 ${AI_STATE_KR[snap.aiState]}`} color={snap.aiState === 'attack' ? colors.red : colors.purple} />
              </View>
            ) : null}

            {ui.toast ? (
              <Text style={[styles.toastBig, { color: ui.toastColor }]} pointerEvents="none">
                {ui.toast}
              </Text>
            ) : null}

            {snap?.phase === 'break' ? (
              <View style={styles.breakCard} pointerEvents="none">
                <Text style={styles.breakTitle}>{snap.round}라운드 종료</Text>
                <Text style={styles.breakSub}>휴식 {Math.ceil(snap.breakLeftMs / 1000)}초 — 다음 라운드 곧 시작</Text>
                <Text style={styles.breakSub}>
                  다음: {snap.round + 1}라운드 · 현재 판정{' '}
                  {snap.roundPoints.reduce((s, r) => s + r.player, 0)} : {snap.roundPoints.reduce((s, r) => s + r.ai, 0)}
                </Text>
              </View>
            ) : null}
          </View>
        )}

        {isCameraMode ? (
          <CameraTrackerView
            facing={cameraFacing}
            engine={settings.cameraEngine}
            onMessage={handleCameraMessage}
            style={CAMERA_PREVIEW_STYLE}
            label="손 추적"
          />
        ) : null}
      </RingGLView>

      <View style={styles.controls}>
        <View style={styles.punchRow}>
          {(['jab', 'straight', 'hook', 'uppercut'] as PunchType[]).map((p) => (
            <AppButton
              key={p}
              label={PUNCH_LABELS[p]}
              onPress={() => handlePunch(p, undefined, 1)}
              variant={p === 'jab' ? 'gold' : 'primary'}
              style={styles.punchBtn}
              textStyle={{ fontSize: 14 }}
            />
          ))}
        </View>
        <View style={styles.dodgeRow}>
          {(['left', 'right', 'duck', 'leanBack'] as DodgeDirection[]).map((d) => (
            <AppButton
              key={d}
              label={DODGE_LABELS[d]}
              small
              variant="blue"
              onPress={() => handleDodge(d)}
              style={styles.dodgeBtn}
              textStyle={{ fontSize: 12 }}
            />
          ))}
          <AppButton
            label={ui.guardUp ? '가드 유지 중' : '가드 내림'}
            small
            variant={ui.guardUp ? 'secondary' : 'danger'}
            onPress={toggleGuard}
            style={[styles.dodgeBtn, { flex: 1.3 }]}
            textStyle={{ fontSize: 12 }}
          />
        </View>
        <Text style={styles.controlHint}>
          {settings.inputMode === 'cardboard'
            ? '고개를 좌우로 슬립하거나 숙여 더킹! 후면 카메라가 주먹을 감지합니다. 화면 스와이프도 회피로 동작해요.'
            : settings.inputMode === 'stand'
              ? '전면 카메라가 손을 감지합니다. 화면 스와이프(← → ↓ ↑) 또는 아래 버튼으로도 회피할 수 있어요.'
              : settings.inputMode === 'handheld'
                ? '폰을 쥐고 실제로 펀치! 회피는 화면 스와이프 또는 버튼으로 하세요.'
                : '펀치 버튼으로 공격하고, 화면을 스와이프(← → ↓ ↑)하거나 버튼으로 회피하세요.'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  headerTitle: { color: colors.text, fontSize: 20, fontWeight: '900' },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '800' },
  helpText: { color: colors.textDim, fontSize: 12, lineHeight: 18, marginTop: 6 },
  styleTitle: { color: colors.text, fontSize: 18, fontWeight: '900' },
  hud: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, padding: spacing.md },
  hudTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  hpRow: { flexDirection: 'row', marginTop: spacing.md, paddingHorizontal: 2 },
  statusRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: spacing.sm },
  toastBig: { fontSize: 22, fontWeight: '900', textAlign: 'center', marginTop: spacing.lg, textShadowColor: '#000', textShadowRadius: 4 },
  vrOverlay: { position: 'absolute', left: 0, right: 0, top: '14%' },
  breakCard: {
    position: 'absolute',
    left: 32,
    right: 32,
    top: '38%',
    backgroundColor: colors.overlay,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.gold,
    padding: spacing.lg,
    alignItems: 'center',
  },
  breakTitle: { color: colors.gold, fontSize: 22, fontWeight: '900' },
  breakSub: { color: colors.text, fontSize: 13, marginTop: 6, textAlign: 'center' },
  controls: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md, backgroundColor: colors.bgElevated, borderTopWidth: 1, borderTopColor: colors.border },
  punchRow: { flexDirection: 'row', justifyContent: 'space-between' },
  punchBtn: { flex: 1, marginHorizontal: 3, paddingVertical: 13 },
  dodgeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  dodgeBtn: { flex: 1, marginHorizontal: 2, paddingVertical: 9, paddingHorizontal: 4 },
  controlHint: { color: colors.textFaint, fontSize: 11, textAlign: 'center', marginTop: 8, lineHeight: 16 },
  resultBig: { fontSize: 46, fontWeight: '900' },
  resultSub: { color: colors.textDim, fontSize: 13, fontWeight: '700', marginTop: 4 },
  hpSummaryRow: { flexDirection: 'row', width: '100%', marginTop: spacing.lg },
  hpSummaryLabel: { color: colors.textDim, fontSize: 11, textAlign: 'center' },
  hpSummaryValue: { color: colors.text, fontSize: 18, fontWeight: '900', textAlign: 'center', marginTop: 2 },
  roundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.bgElevated,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: 6,
  },
  roundRowText: { color: colors.text, fontSize: 14, fontWeight: '800', marginRight: 16 },
  roundRowSub: { color: colors.textDim, fontSize: 12, marginLeft: 'auto' },
  statGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  statCell: { width: '33.33%', alignItems: 'center', marginBottom: spacing.md },
  statValue: { color: colors.text, fontSize: 20, fontWeight: '900' },
  statLabel: { color: colors.textDim, fontSize: 11, marginTop: 2 },
  coachLine: { color: colors.textDim, fontSize: 12, lineHeight: 19, marginTop: 2 },
});
