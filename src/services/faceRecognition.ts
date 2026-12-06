import * as faceapi from 'face-api.js';
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';

export type FaceChallengeStep = 'blink' | 'turn_left' | 'turn_right';
export type EnrollmentPose = 'center' | 'left' | 'right';

export type FrameIssueCode = 'no_face' | 'multiple_faces' | 'poor_quality';

export interface LiveFrameInspection {
  ok: boolean;
  issue?: FrameIssueCode;
  message: string;
  faceCount: number;
  qualityScore: number;
  yawRatio: number;
  blinkScore: number;
  eyeOpen: boolean;
  eyeClosed: boolean;
}

export interface MultiPoseEnrollmentCapture {
  descriptors: number[][];
  poses: EnrollmentPose[];
  avgQuality: number;
}

export interface ChallengeVerificationTelemetry {
  completedChallenges: FaceChallengeStep[];
  frameCount: number;
  minQualityScore: number;
  continuousStream: boolean;
  durationMs: number;
  noFaceDetected: boolean;
  multipleFacesDetected: boolean;
}

export interface BrowserVerificationOutcome {
  ok: boolean;
  issue?: FrameIssueCode | 'challenge_incomplete' | 'mismatch' | 'stream_interrupted';
  message: string;
  descriptors: number[][];
  bestDistance?: number;
  telemetry: ChallengeVerificationTelemetry;
}

const FACE_API_MODELS_URL = '/models/face-api';
const MEDIAPIPE_WASM_URL = '/mediapipe/wasm';
const MEDIAPIPE_MODEL_URL = '/models/mediapipe/face_landmarker.task';

const MIN_DETECTION_SCORE = 0.6;
const MIN_FACE_WIDTH_RATIO = 0.16;

let modelLoadPromise: Promise<{ landmarker: FaceLandmarker }> | null = null;

/**
 * Loads face-api.js (MIT) and Google MediaPipe Face Landmarker assets from local /public paths.
 * Cached across the browser session so subsequent checks start immediately.
 */
export async function ensureFaceModelsLoaded(): Promise<{ landmarker: FaceLandmarker }> {
  if (!modelLoadPromise) {
    modelLoadPromise = (async () => {
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(FACE_API_MODELS_URL),
        faceapi.nets.faceLandmark68TinyNet.loadFromUri(FACE_API_MODELS_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(FACE_API_MODELS_URL),
      ]);

      const fileset = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
      const landmarker = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: MEDIAPIPE_MODEL_URL,
          delegate: 'CPU',
        },
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: false,
        runningMode: 'VIDEO',
        numFaces: 3,
      });

      return { landmarker };
    })().catch((err) => {
      modelLoadPromise = null;
      throw err;
    });
  }

  return modelLoadPromise;
}

export function computeDescriptorDistance(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

export function minDescriptorDistance(
  candidate: readonly number[],
  enrolledList: readonly number[][]
): number {
  let best = Infinity;
  for (const enrolled of enrolledList) {
    const dist = computeDescriptorDistance(candidate, enrolled);
    if (dist < best) best = dist;
  }
  return best;
}

function getBlendshapeScore(
  categories: Array<{ categoryName: string; score: number }> | undefined,
  name: string
): number | null {
  if (!categories) return null;
  const hit = categories.find((c) => c.categoryName === name);
  return hit ? hit.score : null;
}

function estimatePoseAndBlink(
  landmarks: Array<{ x: number; y: number; z?: number }>,
  blendshapes?: Array<{ categoryName: string; score: number }>
): { yawRatio: number; blinkScore: number; eyeOpen: boolean; eyeClosed: boolean } {
  // MediaPipe FaceMesh indices: nose tip = 4, subject right cheek = 234, subject left cheek = 454
  const nose = landmarks[4];
  const cheekA = landmarks[234];
  const cheekB = landmarks[454];

  let yawRatio = 0;
  if (nose && cheekA && cheekB) {
    const minX = Math.min(cheekA.x, cheekB.x);
    const maxX = Math.max(cheekA.x, cheekB.x);
    const span = Math.max(0.01, maxX - minX);
    const midX = (minX + maxX) / 2;
    // Normalized signed offset in raw camera coordinates; mirror-adjusted in prompt checks below.
    yawRatio = (nose.x - midX) / (span / 2);
  }

  const leftBlink = getBlendshapeScore(blendshapes, 'eyeBlinkLeft');
  const rightBlink = getBlendshapeScore(blendshapes, 'eyeBlinkRight');

  let blinkScore = 0;
  if (leftBlink !== null && rightBlink !== null) {
    blinkScore = (leftBlink + rightBlink) / 2;
  } else {
    // Landmark EAR fallback (upper/lower lid distances)
    const upperL = landmarks[159];
    const lowerL = landmarks[145];
    const outerL = landmarks[33];
    const innerL = landmarks[133];
    if (upperL && lowerL && outerL && innerL) {
      const vert = Math.hypot(upperL.x - lowerL.x, upperL.y - lowerL.y);
      const horiz = Math.max(0.005, Math.hypot(outerL.x - innerL.x, outerL.y - innerL.y));
      const ear = vert / horiz;
      blinkScore = Math.max(0, Math.min(1, 1 - ear * 3));
    }
  }

  return {
    yawRatio,
    blinkScore,
    eyeClosed: blinkScore >= 0.42,
    eyeOpen: blinkScore <= 0.28,
  };
}

function getLiveStreamTrack(videoEl: HTMLVideoElement): MediaStreamTrack | null {
  const stream = videoEl.srcObject as MediaStream | null;
  if (!stream) return null;
  const tracks = stream.getVideoTracks();
  return tracks[0] ?? null;
}

function isPoseSatisfied(pose: EnrollmentPose, yawRatio: number): boolean {
  // Video element is mirrored via -scale-x-100:
  // User physically turning to their left increases raw camera x (nose moves toward right of raw frame).
  if (pose === 'center') return Math.abs(yawRatio) <= 0.16;
  if (pose === 'left') return yawRatio >= 0.16;
  return yawRatio <= -0.16;
}

export async function inspectSingleFaceFrame(params: {
  videoEl: HTMLVideoElement;
  landmarker: FaceLandmarker;
  timestampMs: number;
  withDescriptor?: boolean;
}): Promise<{
  inspection: LiveFrameInspection;
  descriptor?: number[];
}> {
  const { videoEl, landmarker, timestampMs, withDescriptor = false } = params;

  if (!videoEl.videoWidth || !videoEl.videoHeight || videoEl.readyState < 2) {
    return {
      inspection: {
        ok: false,
        issue: 'no_face',
        message: 'Waiting for camera video feed...',
        faceCount: 0,
        qualityScore: 0,
        yawRatio: 0,
        blinkScore: 0,
        eyeOpen: false,
        eyeClosed: false,
      },
    };
  }

  const mpResult = landmarker.detectForVideo(videoEl, timestampMs);
  const mpFaces = mpResult.faceLandmarks?.length || 0;

  const detectorOptions = new faceapi.TinyFaceDetectorOptions({
    inputSize: 320,
    scoreThreshold: 0.4,
  });

  if (mpFaces === 0) {
    return {
      inspection: {
        ok: false,
        issue: 'no_face',
        message: 'No face detected. Position your face clearly in front of the camera.',
        faceCount: 0,
        qualityScore: 0,
        yawRatio: 0,
        blinkScore: 0,
        eyeOpen: false,
        eyeClosed: false,
      },
    };
  }

  if (mpFaces > 1) {
    return {
      inspection: {
        ok: false,
        issue: 'multiple_faces',
        message: `Multiple faces detected (${mpFaces}). Only one person may be in front of the camera.`,
        faceCount: mpFaces,
        qualityScore: 0,
        yawRatio: 0,
        blinkScore: 0,
        eyeOpen: false,
        eyeClosed: false,
      },
    };
  }

  let qualityScore = 0;
  let descriptor: number[] | undefined;

  if (withDescriptor) {
    const detections = await faceapi
      .detectAllFaces(videoEl, detectorOptions)
      .withFaceLandmarks(true)
      .withFaceDescriptors();

    if (detections.length === 0) {
      return {
        inspection: {
          ok: false,
          issue: 'no_face',
          message: 'No clear face detected by recognizer. Center your face in even light.',
          faceCount: 0,
          qualityScore: 0,
          yawRatio: 0,
          blinkScore: 0,
          eyeOpen: false,
          eyeClosed: false,
        },
      };
    }

    if (detections.length > 1) {
      return {
        inspection: {
          ok: false,
          issue: 'multiple_faces',
          message: `Multiple faces detected (${detections.length}). Only one face is allowed.`,
          faceCount: detections.length,
          qualityScore: 0,
          yawRatio: 0,
          blinkScore: 0,
          eyeOpen: false,
          eyeClosed: false,
        },
      };
    }

    const det = detections[0];
    qualityScore = det.detection.score;
    const widthRatio = det.detection.box.width / Math.max(1, videoEl.videoWidth);
    if (qualityScore < MIN_DETECTION_SCORE || widthRatio < MIN_FACE_WIDTH_RATIO) {
      return {
        inspection: {
          ok: false,
          issue: 'poor_quality',
          message:
            widthRatio < MIN_FACE_WIDTH_RATIO
              ? 'Move closer to the camera so your face fills more of the guide.'
              : 'Face image quality is too low. Improve lighting and reduce motion blur.',
          faceCount: 1,
          qualityScore,
          yawRatio: 0,
          blinkScore: 0,
          eyeOpen: false,
          eyeClosed: false,
        },
      };
    }

    descriptor = Array.from(det.descriptor).map((v) => Number(v.toFixed(6)));
  } else {
    const detections = await faceapi.detectAllFaces(videoEl, detectorOptions);
    if (detections.length === 0) {
      return {
        inspection: {
          ok: false,
          issue: 'no_face',
          message: 'No face detected. Position your face clearly inside the oval.',
          faceCount: 0,
          qualityScore: 0,
          yawRatio: 0,
          blinkScore: 0,
          eyeOpen: false,
          eyeClosed: false,
        },
      };
    }
    if (detections.length > 1) {
      return {
        inspection: {
          ok: false,
          issue: 'multiple_faces',
          message: `Multiple faces detected (${detections.length}). Only one person is allowed.`,
          faceCount: detections.length,
          qualityScore: 0,
          yawRatio: 0,
          blinkScore: 0,
          eyeOpen: false,
          eyeClosed: false,
        },
      };
    }
    const det = detections[0];
    qualityScore = det.score;
    const widthRatio = det.box.width / Math.max(1, videoEl.videoWidth);
    if (qualityScore < MIN_DETECTION_SCORE || widthRatio < MIN_FACE_WIDTH_RATIO) {
      return {
        inspection: {
          ok: false,
          issue: 'poor_quality',
          message:
            widthRatio < MIN_FACE_WIDTH_RATIO
              ? 'Move closer to the camera.'
              : 'Lighting or focus too poor. Face clearly toward light.',
          faceCount: 1,
          qualityScore,
          yawRatio: 0,
          blinkScore: 0,
          eyeOpen: false,
          eyeClosed: false,
        },
      };
    }
  }

  const blendshapes = mpResult.faceBlendshapes?.[0]?.categories;
  const poseBlink = estimatePoseAndBlink(mpResult.faceLandmarks[0], blendshapes);

  return {
    inspection: {
      ok: true,
      message: 'Single clear face tracked.',
      faceCount: 1,
      qualityScore,
      ...poseBlink,
    },
    descriptor,
  };
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Guides the Director across natural head poses (center, slight left, slight right)
 * to capture multi-frame 128-D face descriptors in memory without storing raw photos.
 */
export async function runMultiPoseEnrollmentCapture(params: {
  videoEl: HTMLVideoElement;
  signal?: AbortSignal;
  onPromptChange: (prompt: string) => void;
}): Promise<MultiPoseEnrollmentCapture> {
  const { videoEl, signal, onPromptChange } = params;
  onPromptChange('Loading local face recognition models...');
  const { landmarker } = await ensureFaceModelsLoaded();

  const track = getLiveStreamTrack(videoEl);
  if (!track || track.readyState !== 'live') {
    throw new Error('Live front camera stream is not active.');
  }

  const targetPoses: Array<{ pose: EnrollmentPose; label: string }> = [
    { pose: 'center', label: 'Step 1/3: Look straight at the camera' },
    { pose: 'left', label: 'Step 2/3: Turn your head slightly Left' },
    { pose: 'right', label: 'Step 3/3: Turn your head slightly Right' },
  ];

  const descriptors: number[][] = [];
  const posesCaptured: EnrollmentPose[] = [];
  const qualityScores: number[] = [];

  for (const step of targetPoses) {
    const deadline = Date.now() + 18000;
    let capturedForPose = false;

    while (Date.now() < deadline) {
      if (signal?.aborted) {
        throw new Error('Face enrollment cancelled.');
      }
      if (track.readyState !== 'live') {
        throw new Error('Camera stream was interrupted during enrollment.');
      }

      const { inspection, descriptor } = await inspectSingleFaceFrame({
        videoEl,
        landmarker,
        timestampMs: performance.now(),
        withDescriptor: true,
      });

      if (!inspection.ok) {
        onPromptChange(`${step.label} — ${inspection.message}`);
        await sleepMs(160);
        continue;
      }

      if (!isPoseSatisfied(step.pose, inspection.yawRatio)) {
        onPromptChange(step.label);
        await sleepMs(140);
        continue;
      }

      if (descriptor) {
        descriptors.push(descriptor);
        posesCaptured.push(step.pose);
        qualityScores.push(inspection.qualityScore);
        capturedForPose = true;
        onPromptChange(`Captured "${step.pose}" pose cleanly.`);
        await sleepMs(260);
        break;
      }
    }

    if (!capturedForPose) {
      throw new Error(
        `Timed out waiting for "${step.pose}" head pose with a single clearly visible face.`
      );
    }
  }

  const avgQuality =
    qualityScores.reduce((acc, q) => acc + q, 0) / Math.max(1, qualityScores.length);

  return {
    descriptors,
    poses: posesCaptured,
    avgQuality: Number(avgQuality.toFixed(4)),
  };
}

/**
 * Runs randomized MediaPipe blink + head-turn checks and multi-frame face-api.js descriptor
 * extraction over one continuous live camera stream, checking against enrolled descriptors locally
 * and producing telemetry for backend verification.
 */
export async function runLiveChallengeVerification(params: {
  videoEl: HTMLVideoElement;
  challenges: FaceChallengeStep[];
  enrolledDescriptors: number[][];
  distanceThreshold: number;
  signal?: AbortSignal;
  onPromptChange: (prompt: string) => void;
}): Promise<BrowserVerificationOutcome> {
  const {
    videoEl,
    challenges,
    enrolledDescriptors,
    distanceThreshold,
    signal,
    onPromptChange,
  } = params;

  onPromptChange('Initializing local face recognition & landmark models...');
  const { landmarker } = await ensureFaceModelsLoaded();

  const track = getLiveStreamTrack(videoEl);
  if (!track || track.readyState !== 'live') {
    throw new Error('Live front camera stream is not active.');
  }

  const startedAt = Date.now();
  const completedChallenges: FaceChallengeStep[] = [];
  const capturedDescriptors: number[][] = [];
  let minQualityScore = 1;
  let totalValidFrames = 0;

  for (const step of challenges) {
    const stepLabel =
      step === 'blink'
        ? 'Challenge: Blink both eyes naturally'
        : step === 'turn_left'
          ? 'Challenge: Turn your head slightly Left'
          : 'Challenge: Turn your head slightly Right';

    const stepDeadline = Date.now() + 15000;
    let sawEyeOpenBaseline = false;
    let sawEyeClosed = false;
    let completed = false;
    let consecutiveMissing = 0;

    while (Date.now() < stepDeadline) {
      if (signal?.aborted) {
        throw new Error('Face verification cancelled.');
      }
      if (track.readyState !== 'live') {
        return {
          ok: false,
          issue: 'stream_interrupted',
          message: 'Camera stream stopped before challenges completed.',
          descriptors: capturedDescriptors,
          telemetry: {
            completedChallenges,
            frameCount: totalValidFrames,
            minQualityScore: totalValidFrames > 0 ? minQualityScore : 0,
            continuousStream: false,
            durationMs: Date.now() - startedAt,
            noFaceDetected: false,
            multipleFacesDetected: false,
          },
        };
      }

      const needDescriptor = capturedDescriptors.length < 4;
      const { inspection, descriptor } = await inspectSingleFaceFrame({
        videoEl,
        landmarker,
        timestampMs: performance.now(),
        withDescriptor: needDescriptor,
      });

      if (!inspection.ok) {
        if (inspection.issue === 'multiple_faces') {
          return {
            ok: false,
            issue: 'multiple_faces',
            message: inspection.message,
            descriptors: capturedDescriptors,
            telemetry: {
              completedChallenges,
              frameCount: totalValidFrames,
              minQualityScore: totalValidFrames > 0 ? minQualityScore : 0,
              continuousStream: true,
              durationMs: Date.now() - startedAt,
              noFaceDetected: false,
              multipleFacesDetected: true,
            },
          };
        }

        if (inspection.issue === 'no_face') {
          consecutiveMissing += 1;
          if (consecutiveMissing >= 15) {
            return {
              ok: false,
              issue: 'no_face',
              message: inspection.message,
              descriptors: capturedDescriptors,
              telemetry: {
                completedChallenges,
                frameCount: totalValidFrames,
                minQualityScore: totalValidFrames > 0 ? minQualityScore : 0,
                continuousStream: true,
                durationMs: Date.now() - startedAt,
                noFaceDetected: true,
                multipleFacesDetected: false,
              },
            };
          }
        }

        onPromptChange(`${stepLabel} — ${inspection.message}`);
        await sleepMs(120);
        continue;
      }

      consecutiveMissing = 0;
      totalValidFrames += 1;
      minQualityScore = Math.min(minQualityScore, inspection.qualityScore);

      if (descriptor && isPoseSatisfied('center', inspection.yawRatio)) {
        capturedDescriptors.push(descriptor);
      } else if (descriptor && capturedDescriptors.length < 3) {
        capturedDescriptors.push(descriptor);
      }

      if (step === 'blink') {
        if (inspection.eyeOpen) {
          sawEyeOpenBaseline = true;
          if (sawEyeClosed) {
            completed = true;
            completedChallenges.push('blink');
            onPromptChange('Blink detected.');
            break;
          }
        } else if (sawEyeOpenBaseline && inspection.eyeClosed) {
          sawEyeClosed = true;
        }
        onPromptChange(
          sawEyeOpenBaseline
            ? sawEyeClosed
              ? 'Open your eyes to complete blink...'
              : `${stepLabel} (ready)`
            : `${stepLabel} (open eyes clearly first)`
        );
      } else if (step === 'turn_left') {
        if (isPoseSatisfied('left', inspection.yawRatio)) {
          completed = true;
          completedChallenges.push('turn_left');
          onPromptChange('Left head turn detected.');
          break;
        }
        onPromptChange(stepLabel);
      } else if (step === 'turn_right') {
        if (isPoseSatisfied('right', inspection.yawRatio)) {
          completed = true;
          completedChallenges.push('turn_right');
          onPromptChange('Right head turn detected.');
          break;
        }
        onPromptChange(stepLabel);
      }

      await sleepMs(100);
    }

    if (!completed) {
      return {
        ok: false,
        issue: 'challenge_incomplete',
        message: `Challenge incomplete (${step.replace('_', ' ')} timed out). Complete all randomized prompts in one continuous live session.`,
        descriptors: capturedDescriptors,
        telemetry: {
          completedChallenges,
          frameCount: totalValidFrames,
          minQualityScore: totalValidFrames > 0 ? minQualityScore : 0,
          continuousStream: track.readyState === 'live',
          durationMs: Date.now() - startedAt,
          noFaceDetected: totalValidFrames === 0,
          multipleFacesDetected: false,
        },
      };
    }
  }

  // Ensure we have at least 3 descriptor samples for calibrated multi-frame matching
  const sampleDeadline = Date.now() + 5000;
  while (capturedDescriptors.length < 3 && Date.now() < sampleDeadline) {
    if (track.readyState !== 'live') break;
    onPromptChange('Look straight briefly for final face comparison...');
    const { inspection, descriptor } = await inspectSingleFaceFrame({
      videoEl,
      landmarker,
      timestampMs: performance.now(),
      withDescriptor: true,
    });
    if (inspection.ok && descriptor) {
      minQualityScore = Math.min(minQualityScore, inspection.qualityScore);
      capturedDescriptors.push(descriptor);
      totalValidFrames += 1;
    }
    await sleepMs(140);
  }

  if (capturedDescriptors.length < 3) {
    return {
      ok: false,
      issue: 'poor_quality',
      message: 'Could not capture enough clear frames for calibrated face comparison.',
      descriptors: capturedDescriptors,
      telemetry: {
        completedChallenges,
        frameCount: totalValidFrames,
        minQualityScore: totalValidFrames > 0 ? minQualityScore : 0,
        continuousStream: track.readyState === 'live',
        durationMs: Date.now() - startedAt,
        noFaceDetected: capturedDescriptors.length === 0,
        multipleFacesDetected: false,
      },
    };
  }

  const perFrameBest = capturedDescriptors.map((d) => minDescriptorDistance(d, enrolledDescriptors));
  const bestDistance = Number(Math.min(...perFrameBest).toFixed(4));
  const passCount = perFrameBest.filter((d) => d <= distanceThreshold).length;

  const durationMs = Date.now() - startedAt;
  const telemetry: ChallengeVerificationTelemetry = {
    completedChallenges,
    frameCount: totalValidFrames,
    minQualityScore: Number(minQualityScore.toFixed(4)),
    continuousStream: track.readyState === 'live',
    durationMs,
    noFaceDetected: false,
    multipleFacesDetected: false,
  };

  if (bestDistance > distanceThreshold || passCount < Math.ceil(capturedDescriptors.length * 0.6)) {
    return {
      ok: false,
      issue: 'mismatch',
      bestDistance,
      message: `Face did not match the enrolled template (distance ${bestDistance} > ${distanceThreshold}).`,
      descriptors: capturedDescriptors,
      telemetry,
    };
  }

  return {
    ok: true,
    bestDistance,
    message: 'Local face recognition & MediaPipe checks passed. Finalizing server vault session...',
    descriptors: capturedDescriptors,
    telemetry,
  };
}
