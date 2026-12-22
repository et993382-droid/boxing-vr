/**
 * 미트 트레이닝 화면.
 *
 * - 코치 콜 콤보(잽/스트레이트/훅/어퍼컷)를 순서대로 소화
 * - 3D 링 위 노란 미트 타깃 + 글러브 애니메이션 (Cardboard SBS VR ↔ 일반 전환)
 * - 입력: 터치 버튼 / 손에 들고(가속도계) / 카메라(프레임 차분·MediaPipe) / 시뮬레이터
 * - 채점: 정확도·반응속도·리듬 일관성·콤보 완주 → 점수·등급·피드백
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  HAND_LABELS,
  PUNCH_LABELS,
  type HandSide,
  type InputSource,
  type PunchType,
} from '../types';
import { colors, radius, spacing } from '../theme';
import { generateCombo, MittScorer, mulberry32, summarizeMittSession } from '../game/mitt';
import type {
  MittCallResult,
  MittCombo,
  MittComboResult,
  MittPunchJudgement,
  MittSessionSummary,
} from '../game/mitt';
import { soundForMittPunch, SOUND_IDS } from '../audio/soundPlan';
import { soundEngine } from '../audio/SoundEngine';
import type { CameraTrackerMessage } from '../motion/CameraTracker';
import { useSensorMotion, type LookAngles } from '../motion/useMotionInput';
import { idlePose, punchPose } from '../render/pose';
import { createDefaultRenderState, mittTargetForPunch, type MittTargetState, type RingRenderState } from '../render/ringState';
import type { AppSettings } from '../storage/replayStorage';
import { AppButton, Card, Pill, StereoHUD } from './components';
import { CAMERA_PREVIEW_STYLE, CameraTrackerView } from './CameraTrackerView';
import { RingGLView } from './RingGLView';

const TOTAL_COMBOS = 10;
const NEXT_COMBO_DELAY_MS = 1700;
const SUMMARY_DELAY_MS = 1500;

export interface MittScreenProps {
  settings: AppSettings;
  onChangeSettings: (patch: Partial<AppSettings>) => void;
  onBack: () => void;
}

type Phase = 'ready' | 'playing' | 'summary';

interface MittUiState {
  phase: Phase;
  comboNumber: number;
  combo: MittCombo | null;
  callResults: MittCallResult[];
  currentIndex: number;
  wrongPunches: number;
  lastMessage: string;
  lastMessageColor: string;
  comboResult: MittComboResult | null;
  results: MittComboResult[];
  sessionSummary: MittSessionSummary | null;
}

const INITIAL_UI: MittUiState = {
  phase: 'ready',
  comboNumber: 1,
  combo: null,
  callResults: [],
  currentIndex: 0,
  wrongPunches: 0,
  lastMessage: '준비되면 세션 시작을 누르세요',
  lastMessageColor: colors.textDim,
  comboResult: null,
  results: [],
  sessionSummary: null,
};

function gradeColor(grade: string): string {
  if (grade === 'S') return colors.gold;
  if (grade === 'A') return colors.green;
  if (grade === 'B') return colors.blue;
  if (grade === 'C') return colors.amber;
  return colors.red;
}

export function MittScreen({ settings, onBack }: MittScreenProps) {
  const [ui, setUi] = useState<MittUiState>(INITIAL_UI);
  const [timeRatio, setTimeRatio] = useState(1);

  const phaseRef = useRef<Phase>('ready');
  const waitingNextRef = useRef(false);
  const comboNumberRef = useRef(1);
  const scorerRef = useRef(new MittScorer());
  const rngRef = useRef(mulberry32(((Date.now() % 100000) + 1) >>> 0));
  const resultsRef = useRef<MittComboResult[]>([]);
  const timersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const lookRef = useRef<LookAngles>({ yaw: 0, pitch: 0 });
  const animRef = useRef<{
    mitt: MittTargetState;
    mittFlash: number;
    playerPunch: { side: HandSide; punch: PunchType; untilMs: number } | null;
  }>({
    mitt: { visible: false, x: 0, y: 1.3, z: -0.62, flash: 0 },
    mittFlash: 0,
    playerPunch: null,
  });
  const renderStateRef = useRef<RingRenderState>(createDefaultRenderState());
  const tickCounterRef = useRef(0);
  const mountedRef = useRef(true);

  const clearTimers = useCallback(() => {
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  }, []);

  const startCombo = useCallback((n: number) => {
    const now = Date.now();
    const combo = generateCombo(n, rngRef.current);
    scorerRef.current.startCombo(combo, now);
    comboNumberRef.current = n;
    waitingNextRef.current = false;
    phaseRef.current = 'playing';
    const first = combo.calls[0];
    animRef.current.mitt = mittTargetForPunch(first.punch, first.hand);
    animRef.current.mittFlash = 0;
    setUi((prev) => ({
      ...prev,
      phase: 'playing',
      comboNumber: n,
      combo,
      callResults: scorerRef.current.getCallResults(),
      currentIndex: 0,
      wrongPunches: 0,
      comboResult: null,
      lastMessage: `콤보 ${n}/${TOTAL_COMBOS} — ${combo.label}`,
      lastMessageColor: colors.gold,
    }));
    setTimeRatio(1);
  }, []);

  const finishSession = useCallback(() => {
    phaseRef.current = 'summary';
    waitingNextRef.current = false;
    animRef.current.mitt = { ...animRef.current.mitt, visible: false };
    const summary = summarizeMittSession(resultsRef.current);
    soundEngine.play('bell_end');
    setUi((prev) => ({ ...prev, phase: 'summary', sessionSummary: summary, comboResult: null }));
  }, []);

  const concludeCombo = useCallback(() => {
    const scorer = scorerRef.current;
    const result = scorer.finishCombo(Date.now());
    if (!result) return;
    resultsRef.current = [...resultsRef.current, result];
    waitingNextRef.current = true;
    animRef.current.mitt = { ...animRef.current.mitt, visible: false };
    setUi((prev) => ({
      ...prev,
      comboResult: result,
      callResults: result.calls,
      currentIndex: result.totalCalls,
      results: resultsRef.current,
      lastMessage: result.allHit ? '콤보 완주!' : `${result.hits}/${result.totalCalls} 적중`,
      lastMessageColor: result.allHit ? colors.green : colors.amber,
    }));
    soundEngine.play(result.allHit ? 'hit_clean' : 'hit_guard');
    soundEngine.haptic(result.grade === 'S' || result.grade === 'A' ? 'success' : 'light');

    const n = comboNumberRef.current;
    const isLast = n >= TOTAL_COMBOS;
    const timer = setTimeout(() => {
      if (!mountedRef.current) return;
      if (isLast) finishSession();
      else startCombo(n + 1);
    }, isLast ? SUMMARY_DELAY_MS : NEXT_COMBO_DELAY_MS);
    timersRef.current.push(timer);
  }, [finishSession, startCombo]);

  const applyJudgement = useCallback(
    (j: MittPunchJudgement) => {
      const now = Date.now();
      const scorer = scorerRef.current;
      const combo = scorer.getCombo();
      const call = j.callIndex !== null && combo ? combo.calls[j.callIndex] : null;
      let color = colors.textDim;

      if (j.outcome === 'hit') {
        soundEngine.play(soundForMittPunch(j.punch));
        animRef.current.mittFlash = 1;
        if (call) animRef.current.playerPunch = { side: call.hand, punch: j.punch, untilMs: now + 190 };
        color = colors.green;
      } else if (j.outcome === 'wrong') {
        soundEngine.play('whoosh');
        color = colors.amber;
      } else if (j.outcome === 'miss') {
        soundEngine.play('whoosh');
        color = colors.red;
      }

      setUi((prev) => ({
        ...prev,
        callResults: scorer.getCallResults(),
        currentIndex: scorer.getCurrentCall()?.index ?? combo?.calls.length ?? 0,
        wrongPunches: scorer.getWrongPunches(),
        lastMessage: j.message,
        lastMessageColor: color,
      }));

      if (j.comboFinished || scorer.isDone) concludeCombo();
    },
    [concludeCombo],
  );
  const applyJudgementRef = useRef(applyJudgement);
  applyJudgementRef.current = applyJudgement;

  const handlePunch = useCallback((type: PunchType, _side?: HandSide, _power = 1, _source: InputSource = 'touch') => {
    if (phaseRef.current !== 'playing' || waitingNextRef.current) return;
    const scorer = scorerRef.current;
    if (!scorer.isActive) return;
    const j = scorer.submitPunch(type, Date.now());
    if (j.outcome === 'ignored') return;
    applyJudgementRef.current(j);
  }, []);

  const startSession = useCallback(() => {
    clearTimers();
    resultsRef.current = [];
    scorerRef.current = new MittScorer();
    phaseRef.current = 'playing';
    waitingNextRef.current = false;
    soundEngine.play('bell_start');
    soundEngine.haptic('medium');
    setUi((prev) => ({ ...INITIAL_UI, phase: 'playing', results: [] }));
    startCombo(1);
  }, [clearTimers, startCombo]);

  const handleBack = useCallback(() => {
    clearTimers();
    phaseRef.current = 'ready';
    soundEngine.stopAll();
    onBack();
  }, [clearTimers, onBack]);

  // 센서 입력 (카드보드 머리 회피 / 손에 들고 펀치 분류)
  const sensorCallbacks = useMemo(
    () => ({
      onPunch: (p: { type: PunchType; side: HandSide; power: number }) => handlePunch(p.type, p.side, p.power, 'sensor'),
    }),
    [handlePunch],
  );
  useSensorMotion({ mode: settings.inputMode, active: ui.phase === 'playing', callbacks: sensorCallbacks, lookRef });

  // 카메라 추적 메시지
  const handleCameraMessage = useCallback(
    (msg: CameraTrackerMessage) => {
      if (msg.type === 'punch') handlePunch(msg.punch, msg.side, msg.power, 'camera');
    },
    [handlePunch],
  );

  // 화면 진입 시 이 화면에서 쓰는 사운드만 미리 생성 (앱 시작 시 일괄 생성 방지)
  useEffect(() => {
    soundEngine.warmup(['bell_start', 'bell_end', 'mitt_jab', 'mitt_power', 'hit_clean', 'hit_guard', 'whoosh']);
  }, []);

  // 메인 루프: 타임아웃 처리 + 애니메이션 감쇠 + 렌더 상태 동기화
  useEffect(() => {
    mountedRef.current = true;
    const id = setInterval(() => {
      const now = Date.now();
      const anim = animRef.current;
      if (anim.mittFlash > 0) anim.mittFlash = Math.max(0, anim.mittFlash - 0.14);

      const scorer = scorerRef.current;
      if (phaseRef.current === 'playing' && !waitingNextRef.current && scorer.isActive) {
        const j = scorer.tick(now);
        if (j) applyJudgementRef.current(j);
        tickCounterRef.current += 1;
        if (tickCounterRef.current % 2 === 0) {
          const tl = scorer.timeLeftMs(now);
          const call = scorer.getCurrentCall();
          setTimeRatio(tl !== null && call ? Math.max(0, Math.min(1, tl / (call.timeoutMs + scorer.graceMs))) : 0);
        }
      }

      const rs = renderStateRef.current;
      rs.mode = 'mitt';
      rs.cameraMode = 'firstPerson';
      rs.playerPos = { x: 0, z: 0.22 };
      rs.aiPos = { x: 0, z: 0.75 };
      rs.distanceCm = 84;
      rs.showPlayerFigure = false;
      rs.showAI = false;
      rs.headYaw = lookRef.current.yaw * 0.6;
      rs.headPitch = lookRef.current.pitch * 0.6;
      const pp = anim.playerPunch;
      rs.playerPose = pp && now < pp.untilMs ? punchPose(pp.punch, pp.side) : idlePose('high');
      rs.aiPose = idlePose('high');
      rs.mitt = {
        ...anim.mitt,
        visible: anim.mitt.visible && phaseRef.current === 'playing' && !waitingNextRef.current,
        flash: anim.mittFlash,
      };
    }, 50);
    return () => {
      mountedRef.current = false;
      clearInterval(id);
      clearTimers();
      soundEngine.stopAll();
    };
  }, [clearTimers]);

  const soundLoaded = SOUND_IDS.length > 0;
  const currentCombo = ui.combo;
  const currentCall = currentCombo && ui.currentIndex < currentCombo.calls.length ? currentCombo.calls[ui.currentIndex] : null;
  const completedScore = ui.results.reduce((s, r) => s + r.score, 0);
  const hitCount =
    ui.results.reduce((s, r) => s + r.hits, 0) + ui.callResults.filter((c) => c.status === 'hit').length;
  const attemptCount =
    ui.results.reduce((s, r) => s + r.totalCalls + r.wrongPunches, 0) +
    ui.callResults.filter((c) => c.status !== 'pending').length +
    ui.wrongPunches;
  const isCameraMode = settings.inputMode === 'cardboard' || settings.inputMode === 'stand';
  const cameraFacing = settings.inputMode === 'cardboard' ? 'environment' : 'user';

  const vrMainText =
    ui.phase === 'ready'
      ? '미트 트레이닝'
      : ui.comboResult
        ? `${ui.comboResult.grade} · ${ui.comboResult.score}점`
        : currentCombo
          ? `${PUNCH_LABELS[currentCombo.calls[ui.currentIndex]?.punch ?? currentCombo.calls[0].punch]}!`
          : '';

  // ── 요약 화면 ───────────────────────────────────────────────
  if (ui.phase === 'summary' && ui.sessionSummary) {
    const s = ui.sessionSummary;
    return (
      <ScrollView style={styles.root} contentContainerStyle={styles.summaryContent}>
        <View style={styles.summaryHeader}>
          <AppButton label="‹ 홈" small variant="ghost" onPress={handleBack} />
          <Text style={styles.summaryTitle}>미트 세션 결과</Text>
          <View style={{ width: 56 }} />
        </View>

        <Card style={{ alignItems: 'center' }}>
          <Text style={[styles.bigGrade, { color: gradeColor(s.grade) }]}>{s.grade}</Text>
          <Text style={styles.summaryScore}>평균 {s.avgScore}점 · 총점 {s.totalScore}점</Text>
          <View style={styles.summaryStatRow}>
            <View style={styles.summaryStat}>
              <Text style={styles.summaryStatValue}>{Math.round(s.accuracy * 100)}%</Text>
              <Text style={styles.summaryStatLabel}>정확도</Text>
            </View>
            <View style={styles.summaryStat}>
              <Text style={styles.summaryStatValue}>
                {s.avgReactionMs !== null ? `${(s.avgReactionMs / 1000).toFixed(2)}초` : '-'}
              </Text>
              <Text style={styles.summaryStatLabel}>평균 반응</Text>
            </View>
            <View style={styles.summaryStat}>
              <Text style={styles.summaryStatValue}>
                {s.bestReactionMs !== null ? `${(s.bestReactionMs / 1000).toFixed(2)}초` : '-'}
              </Text>
              <Text style={styles.summaryStatLabel}>최고 반응</Text>
            </View>
            <View style={styles.summaryStat}>
              <Text style={styles.summaryStatValue}>
                {s.hits}/{s.totalCalls}
              </Text>
              <Text style={styles.summaryStatLabel}>적중</Text>
            </View>
          </View>
          <Text style={styles.summarySub}>
            {s.combos}개 콤보 · 놓침 {s.misses}회
          </Text>
        </Card>

        {ui.results.map((r, i) => (
          <Card key={r.comboId} style={styles.resultRowCard}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={[styles.resultGrade, { color: gradeColor(r.grade) }]}>{r.grade}</Text>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={styles.resultLabel}>
                  #{i + 1} {r.label}
                </Text>
                <Text style={styles.resultSub}>
                  {r.hits}/{r.totalCalls} 적중 · {r.score}점
                  {r.avgReactionMs !== null ? ` · 평균 ${(r.avgReactionMs / 1000).toFixed(2)}초` : ''}
                  {r.wrongPunches > 0 ? ` · 오펀치 ${r.wrongPunches}` : ''}
                </Text>
              </View>
            </View>
            {r.feedback.length > 0 ? <Text style={styles.resultFeedback}>· {r.feedback[0]}</Text> : null}
          </Card>
        ))}

        <View style={{ flexDirection: 'row', marginTop: spacing.lg }}>
          <AppButton label="다시 하기" variant="primary" onPress={startSession} style={{ flex: 1, marginRight: 8 }} />
          <AppButton label="홈으로" variant="secondary" onPress={handleBack} style={{ flex: 1 }} />
        </View>
        {!soundLoaded ? <Text style={styles.hidden} /> : null}
      </ScrollView>
    );
  }

  // ── 플레이/준비 화면 ────────────────────────────────────────
  return (
    <View style={styles.root}>
      <RingGLView stateRef={renderStateRef} vrMode={settings.vrMode && ui.phase === 'playing'} style={{ flex: 1 }}>
        {settings.vrMode && ui.phase === 'playing' ? (
          <View style={styles.vrOverlay} pointerEvents="none">
            <StereoHUD
              topText={`콤보 ${ui.comboNumber}/${TOTAL_COMBOS} · ${completedScore}점`}
              mainText={vrMainText}
              subText={ui.lastMessage}
              color={ui.lastMessageColor}
            />
          </View>
        ) : (
          <View style={styles.hud} pointerEvents="box-none">
            <View style={styles.hudTopRow}>
              <AppButton label="‹ 홈" small variant="ghost" onPress={handleBack} />
              <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                <Pill text={`콤보 ${ui.comboNumber}/${TOTAL_COMBOS}`} color={colors.gold} />
                <Pill text={`${completedScore}점`} color={colors.green} />
                {attemptCount > 0 ? (
                  <Pill text={`적중 ${Math.round((hitCount / attemptCount) * 100)}%`} color={colors.blue} />
                ) : null}
              </View>
            </View>

            {ui.phase === 'ready' ? (
              <View style={styles.readyCard}>
                <Text style={styles.readyTitle}>🥊 미트 트레이닝</Text>
                <Text style={styles.readyDesc}>
                  코치 콜에 맞춰 {TOTAL_COMBOS}개 콤보를 소화합니다.{'\n'}
                  잽 → 스트레이트 → 훅 → 어퍼컷 순서를 지키고, 반응이 빠를수록 점수가 높아요.
                </Text>
                <Text style={styles.readyHint}>
                  입력: {settings.inputMode === 'simulator' ? '아래 펀치 버튼' : settings.inputMode === 'handheld' ? '폰을 쥐고 실제로 펀치' : settings.inputMode === 'cardboard' ? '후면 카메라(손) + 터치 버튼' : '전면 카메라(손) + 터치 버튼'}
                </Text>
                <AppButton label="세션 시작" variant="primary" onPress={startSession} style={{ marginTop: 14, paddingHorizontal: 36 }} />
              </View>
            ) : null}

            {ui.phase === 'playing' && currentCombo ? (
              <>
                <View style={styles.callArea} pointerEvents="none">
                  <Text style={styles.callCaption}>코치 콜</Text>
                  <View style={styles.callChips}>
                    {currentCombo.calls.map((call, i) => {
                      const res = ui.callResults[i];
                      const isCurrent = i === ui.currentIndex && !ui.comboResult;
                      const done = res?.status === 'hit';
                      const missed = res?.status === 'miss';
                      return (
                        <View
                          key={i}
                          style={[
                            styles.callChip,
                            isCurrent && styles.callChipCurrent,
                            done && styles.callChipHit,
                            missed && styles.callChipMiss,
                          ]}
                        >
                          <Text
                            style={[
                              styles.callChipText,
                              isCurrent && styles.callChipTextCurrent,
                              (done || missed) && { color: done ? colors.green : colors.red },
                            ]}
                          >
                            {done ? '✓ ' : missed ? '✗ ' : ''}
                            {PUNCH_LABELS[call.punch]}
                          </Text>
                          <Text style={styles.callChipHand}>{HAND_LABELS[call.hand]}</Text>
                        </View>
                      );
                    })}
                  </View>
                  <View style={styles.timeTrack}>
                    <View
                      style={[
                        styles.timeFill,
                        {
                          width: `${timeRatio * 100}%`,
                          backgroundColor: timeRatio > 0.45 ? colors.green : timeRatio > 0.2 ? colors.amber : colors.red,
                        },
                      ]}
                    />
                  </View>
                  <Text style={[styles.toast, { color: ui.lastMessageColor }]} numberOfLines={2}>
                    {ui.lastMessage}
                  </Text>
                </View>

                {ui.comboResult ? (
                  <View style={styles.comboResultCard} pointerEvents="none">
                    <Text style={[styles.comboResultGrade, { color: gradeColor(ui.comboResult.grade) }]}>
                      {ui.comboResult.grade}
                    </Text>
                    <Text style={styles.comboResultScore}>
                      {ui.comboResult.score}점 · {ui.comboResult.hits}/{ui.comboResult.totalCalls} 적중
                    </Text>
                    {ui.comboResult.feedback.slice(0, 2).map((f, i) => (
                      <Text key={i} style={styles.comboResultFeedback}>
                        {f}
                      </Text>
                    ))}
                    <Text style={styles.comboResultNext}>
                      {ui.comboNumber >= TOTAL_COMBOS ? '세션 정리 중…' : '다음 콤보 준비…'}
                    </Text>
                  </View>
                ) : null}
              </>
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

      {/* 하단 컨트롤 */}
      {ui.phase !== 'summary' ? (
        <View style={styles.controls}>
          <View style={styles.punchRow}>
            {(['jab', 'straight', 'hook', 'uppercut'] as PunchType[]).map((p) => (
              <AppButton
                key={p}
                label={PUNCH_LABELS[p]}
                onPress={() => handlePunch(p, undefined, 1, 'touch')}
                disabled={ui.phase !== 'playing'}
                variant={p === 'jab' ? 'gold' : 'primary'}
                style={styles.punchBtn}
                textStyle={{ fontSize: 14 }}
              />
            ))}
          </View>
          <Text style={styles.controlHint}>
            {settings.inputMode === 'handheld'
              ? '폰을 오른손에 쥐고 실제로 펀치하세요 — 가속도계가 잽/스트레이트/훅/어퍼컷을 분류합니다.'
              : settings.inputMode === 'cardboard'
                ? '헤드셋을 쓰면 후면 카메라가 주먹을 감지합니다. 손이 안 잡히면 아래 버튼을 눌러요.'
                : settings.inputMode === 'stand'
                  ? '전면 카메라가 손을 감지합니다. 안 되면 아래 버튼을 눌러요.'
                  : '펀치 버튼을 코치 콜 순서대로 누르세요 (시뮬레이터 모드).'}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  hud: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, padding: spacing.md },
  hudTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  vrOverlay: { position: 'absolute', left: 0, right: 0, top: '18%' },
  readyCard: {
    position: 'absolute',
    left: 24,
    right: 24,
    top: '26%',
    backgroundColor: colors.overlay,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    alignItems: 'center',
  },
  readyTitle: { color: colors.text, fontSize: 24, fontWeight: '900' },
  readyDesc: { color: colors.textDim, fontSize: 13, lineHeight: 20, textAlign: 'center', marginTop: 10 },
  readyHint: { color: colors.gold, fontSize: 12, fontWeight: '700', marginTop: 10, textAlign: 'center' },
  callArea: { alignItems: 'center', marginTop: spacing.lg },
  callCaption: { color: colors.textDim, fontSize: 12, fontWeight: '700', letterSpacing: 2 },
  callChips: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', marginTop: 8 },
  callChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(22,33,58,0.85)',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 6,
    paddingHorizontal: 10,
    margin: 4,
  },
  callChipCurrent: { borderColor: colors.gold, backgroundColor: 'rgba(250,204,21,0.18)', transform: [{ scale: 1.12 }] },
  callChipHit: { borderColor: colors.green, backgroundColor: 'rgba(34,197,94,0.14)' },
  callChipMiss: { borderColor: colors.red, backgroundColor: 'rgba(239,68,68,0.14)', opacity: 0.7 },
  callChipText: { color: colors.textDim, fontSize: 16, fontWeight: '800' },
  callChipTextCurrent: { color: colors.gold, fontSize: 19 },
  callChipHand: { color: colors.textFaint, fontSize: 10, marginLeft: 4 },
  timeTrack: {
    width: '62%',
    height: 5,
    borderRadius: 3,
    backgroundColor: '#1E2B48',
    marginTop: 10,
    overflow: 'hidden',
  },
  timeFill: { height: '100%', borderRadius: 3 },
  toast: { fontSize: 14, fontWeight: '700', marginTop: 8, textAlign: 'center' },
  comboResultCard: {
    position: 'absolute',
    left: 28,
    right: 28,
    top: '44%',
    backgroundColor: colors.overlay,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.gold,
    padding: spacing.lg,
    alignItems: 'center',
  },
  comboResultGrade: { fontSize: 46, fontWeight: '900' },
  comboResultScore: { color: colors.text, fontSize: 15, fontWeight: '800' },
  comboResultFeedback: { color: colors.textDim, fontSize: 12, textAlign: 'center', marginTop: 4 },
  comboResultNext: { color: colors.gold, fontSize: 12, fontWeight: '700', marginTop: 8 },
  controls: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.md, backgroundColor: colors.bgElevated, borderTopWidth: 1, borderTopColor: colors.border },
  punchRow: { flexDirection: 'row', justifyContent: 'space-between' },
  punchBtn: { flex: 1, marginHorizontal: 3, paddingVertical: 14 },
  controlHint: { color: colors.textFaint, fontSize: 11, textAlign: 'center', marginTop: 8, lineHeight: 16 },
  summaryContent: { padding: spacing.lg, paddingBottom: spacing.xxl },
  summaryHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  summaryTitle: { color: colors.text, fontSize: 20, fontWeight: '900' },
  bigGrade: { fontSize: 72, fontWeight: '900' },
  summaryScore: { color: colors.text, fontSize: 16, fontWeight: '800' },
  summarySub: { color: colors.textDim, fontSize: 12, marginTop: 10 },
  summaryStatRow: { flexDirection: 'row', marginTop: spacing.lg, width: '100%' },
  summaryStat: { flex: 1, alignItems: 'center' },
  summaryStatValue: { color: colors.text, fontSize: 17, fontWeight: '900' },
  summaryStatLabel: { color: colors.textDim, fontSize: 11, marginTop: 2 },
  resultRowCard: { marginTop: spacing.sm, padding: spacing.md },
  resultGrade: { fontSize: 28, fontWeight: '900', width: 34, textAlign: 'center' },
  resultLabel: { color: colors.text, fontSize: 14, fontWeight: '800' },
  resultSub: { color: colors.textDim, fontSize: 11, marginTop: 2 },
  resultFeedback: { color: colors.textDim, fontSize: 11, marginTop: 6 },
  hidden: { height: 0 },
});
