// FR-6.14 어안(Fisheye) 카메라 Dewarp -- 페이지 연결부.
//
// Dewarp 화면 자체(레이아웃 선택 메뉴, WebGL 렌더링, 드래그/휠 조작)는 플레이어 패키지
// (@melchi45/rtsp-over-websocket) 의 <rtsp-over-websocket> 요소가 맡는다: 요소의 `fisheye` 속성에
// 렌즈를 넣으면 영상 우클릭 컨텍스트 메뉴에 "Dewarp" 그룹(Original/Dewarp/Panorama/Double Panorama/
// Quad/Rotate/Hemisphere/1O+3R/1O+8R/4R)이 나타나고, null 이면 숨겨진다. 이 모듈은 그 렌즈 값을 정한다:
//
// SUNAPI 연결(device.ts 의 attributes.cgi 핸들러)에서 applyFisheyeSupport(attributes) 가 불리면
//  - FisheyeLens 미지원 모델: 아무것도 하지 않는다 (메뉴도 계속 숨김).
//  - 지원 모델: deviceinfo(Model) -> image.cgi fisheyelens(LensModel/CameraPosition) 를 차례로 조회해
//    렌즈(화각/투영 방식, fisheyeLens.ts 의 검증된 모델 표)와 설치 방향을 정하고, 선택된 플레이어의
//    `fisheye` 속성에 넣는다. #fisheye_control 에 렌즈 정보와 사용법을 보여 준다.
// Dewarp 모드가 처음 켜지면(`changefisheyedewarp`) 영상 원을 한 번 측정해, 렌즈 가정(정중앙, 짧은 변에
// 내접)과 다르면 경고한다.
//
// SUNAPI Off / 재연결 / init 실패 시 device.ts 가 resetFisheyeDewarp() 를 부른다.

import { state } from './state';
import { changedebug, fastJsonStringfy } from './helpers';
import {
  checkImageCircle,
  describeLens,
  detectFisheyeSupport,
  detectImageCircle,
  mountFromCameraPosition,
  parseFisheyeLensView,
  resolveLensProfile,
  type FisheyeLensProfile,
  type FisheyeMount,
} from './fisheyeLens';

const USAGE_HINT = 'Right-click the video → Dewarp';

interface FisheyeInfo {
  model?: string;
  lens: FisheyeLensProfile;
  mount: FisheyeMount;
  lensModel?: string;
}

/** 플레이어 패키지가 노출하는 dewarp API 중 여기서 쓰는 부분. */
interface DewarpCapablePlayer extends HTMLElement {
  fisheye: { fov: number; projection: string; mount: FisheyeMount } | null;
  fisheyeDewarpMode: string;
}

let generation = 0;
let info: FisheyeInfo | null = null;
let configuredPlayer: DewarpCapablePlayer | null = null;
let modeListener: ((e: Event) => void) | null = null;
let circleChecked = false;

function el<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function setStatus(text: string, warn = false): void {
  const status = el<HTMLElement>('fisheye_status');
  if (status) {
    status.textContent = text;
    status.style.color = warn ? 'var(--danger, #d9534f)' : '';
  }
}

function setInfoText(text: string): void {
  const node = el<HTMLElement>('fisheye_lens_info');
  if (node) node.textContent = text;
}

function showControl(visible: boolean): void {
  const control = el<HTMLElement>('fisheye_control');
  if (control) control.style.display = visible ? '' : 'none';
}

function supportsDewarp(player: unknown): player is DewarpCapablePlayer {
  return !!player && typeof player === 'object' && 'fisheyeDewarpMode' in (player as object) && 'fisheye' in (player as object);
}

/** FR-6.14 (1): window.ts 초기화 때 한 번. 남은 상태를 초기화만 한다 (컨트롤은 플레이어 메뉴). */
export function setupFisheyeDewarp(): void {
  resetFisheyeDewarp();
}

/** FR-6.14 (2): attributes.cgi 응답으로 어안 여부를 판별하고, 지원 모델이면 렌즈를 정해 플레이어에 넣는다. */
export function applyFisheyeSupport(attributes: unknown): void {
  resetFisheyeDewarp();
  if (!detectFisheyeSupport(attributes)) {
    return;
  }
  const myGeneration = generation;
  info = { lens: resolveLensProfile(undefined), mount: 'ceiling' };
  showControl(true);
  setInfoText('Fisheye camera · reading lens information…');
  changedebug('[fisheye] FisheyeLens supported -- reading deviceinfo / fisheyelens');

  const manager = state.getSunapiManager();
  manager
    .getDeviceInfo()
    .then((deviceInfo: any) => {
      if (myGeneration !== generation || !info) return;
      info.model = typeof deviceInfo?.Model === 'string' ? deviceInfo.Model : undefined;
      info.lens = resolveLensProfile(info.model);
      return fetchFisheyeLensView();
    })
    .then((view: Awaited<ReturnType<typeof fetchFisheyeLensView>> | undefined) => {
      if (myGeneration !== generation || !info) return;
      if (view) {
        info.lensModel = view.lensModel;
        info.mount = mountFromCameraPosition(view.cameraPosition);
      }
    })
    .catch((error: any) => {
      changedebug('[fisheye] lens lookup error: ' + fastJsonStringfy(error));
    })
    .finally(() => {
      if (myGeneration !== generation || !info) return;
      const text = describeLens(info.model, info.lens, info.mount) + (info.lensModel ? ` (LensModel ${info.lensModel})` : '');
      setInfoText(text);
      changedebug('[fisheye] ' + text);
      configurePlayer(info);
    });
}

/** 선택된 플레이어에 렌즈를 넣어 컨텍스트 메뉴의 Dewarp 그룹을 연다. */
function configurePlayer(current: FisheyeInfo): void {
  const player = state.getSelectedPlayer();
  if (!supportsDewarp(player)) {
    // 옛 플레이어 번들 (fisheye 속성 없음): 메뉴가 생기지 않는다.
    setStatus('this player bundle has no Dewarp menu -- update @melchi45/rtsp-over-websocket', true);
    changedebug('[fisheye] player element has no fisheye/fisheyeDewarpMode API');
    return;
  }
  try {
    player.fisheye = { fov: current.lens.fov, projection: current.lens.projection, mount: current.mount };
  } catch (error: any) {
    setStatus('Dewarp unavailable: ' + (error?.message ?? String(error)), true);
    changedebug('[fisheye] player rejected the lens: ' + (error?.message ?? String(error)));
    return;
  }
  configuredPlayer = player;
  setStatus(USAGE_HINT);
  circleChecked = false;
  modeListener = (e: Event) => {
    const mode = (e as CustomEvent).detail?.mode;
    changedebug('[fisheye] dewarp mode: ' + mode);
    if (mode && mode !== 'off' && !circleChecked) scheduleCircleCheck(generation);
  };
  player.addEventListener('changefisheyedewarp', modeListener);
}

/** image.cgi?msubmenu=fisheyelens&action=view -- SunapiManager 에 전용 메서드가 없어 클라이언트로 직접 보낸다. */
function fetchFisheyeLensView(): Promise<ReturnType<typeof parseFisheyeLensView> | null> {
  const client: any = state.getSunapiManager().getSunapiClient();
  if (!client || typeof client.get !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    client.get(
      '/stw-cgi/image.cgi?msubmenu=fisheyelens&action=view',
      '',
      // SunapiClient 는 성공 응답을 { data } 로 감싸고, isText 가 아니면 `a.b.c=v` 텍스트를 중첩 객체로
      // 바꿔 버린다 -- 원문 텍스트로 받아(isText=true) parseFisheyeLensView 가 직접 파싱한다.
      (response: any) => resolve(parseFisheyeLensView(response && typeof response === 'object' && 'data' in response ? response.data : response)),
      () => resolve(null),
      '',
      true,
      true
    );
  });
}

/** 플레이어가 디코딩한 영상 표면 (<video> 또는 렌더러 <canvas>). Dewarp 오버레이 canvas 는 제외. */
function currentSource(): HTMLVideoElement | HTMLCanvasElement | null {
  const player = configuredPlayer;
  if (!player) return null;
  return (
    (player.querySelector('video') as HTMLVideoElement | null) ??
    (player.querySelector('canvas:not(.fisheye-dewarp-view)') as HTMLCanvasElement | null)
  );
}

/** 프레임이 나올 때까지 기다렸다가 영상 원을 한 번 측정한다. */
function scheduleCircleCheck(myGeneration: number): void {
  let tries = 0;
  const tick = () => {
    if (myGeneration !== generation || !configuredPlayer || circleChecked) return;
    const src = currentSource();
    const w = src instanceof HTMLVideoElement ? src.videoWidth : src?.width ?? 0;
    const h = src instanceof HTMLVideoElement ? src.videoHeight : src?.height ?? 0;
    if (src && w > 0 && h > 0 && (!(src instanceof HTMLVideoElement) || src.readyState >= 2)) {
      circleChecked = true;
      runCircleCheck(src, w, h);
      return;
    }
    if (++tries < 40) setTimeout(tick, 500);
  };
  setTimeout(tick, 300);
}

function runCircleCheck(src: HTMLVideoElement | HTMLCanvasElement, w: number, h: number): void {
  try {
    const scale = Math.min(1, 256 / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
    const c = document.createElement('canvas');
    c.width = cw;
    c.height = ch;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(src, 0, 0, cw, ch);
    const data = ctx.getImageData(0, 0, cw, ch).data;
    const circle = detectImageCircle(data, cw, ch);
    // circle 은 축소 이미지(cw x ch) 좌표이므로 같은 크기로 비교한다 (원본 w/h 로 비교하면 항상 어긋난다고 나온다).
    const check = checkImageCircle(circle, cw, ch);
    const measured = circle
      ? `circle center (${(circle.cx / scale).toFixed(0)}, ${(circle.cy / scale).toFixed(0)}) r ${(circle.r / scale).toFixed(0)}px on ${w}x${h}`
      : `no circle found on ${w}x${h}`;
    changedebug(`[fisheye] ${measured}; ${check.ok ? 'matches the lens assumption' : check.issues.join('; ')}`);
    // 원을 못 찾은 경우(예: 프레임을 읽을 수 없는 WebGL canvas)는 경고하지 않는다 -- 측정 실패이지 렌즈 문제가 아니다.
    if (circle && !check.ok) {
      setStatus('Image circle check: ' + check.issues.join('; '), true);
    }
  } catch (error: any) {
    changedebug('[fisheye] circle check failed: ' + (error?.message ?? String(error)));
  }
}

/** FR-6.14 (5): SUNAPI Off / 재연결 / init 실패 -- 플레이어의 렌즈를 지우고(메뉴 숨김, Dewarp 해제) 정보를 숨긴다. 멱등. */
export function resetFisheyeDewarp(): void {
  generation++;
  if (configuredPlayer) {
    if (modeListener) configuredPlayer.removeEventListener('changefisheyedewarp', modeListener);
    try {
      configuredPlayer.fisheye = null;
    } catch (error: any) {
      changedebug('[fisheye] clearing the player lens failed: ' + (error?.message ?? String(error)));
    }
  }
  configuredPlayer = null;
  modeListener = null;
  info = null;
  circleChecked = false;
  setStatus('');
  setInfoText('');
  showControl(false);
}

/** 테스트/디버그용 상태 조회. */
export function getFisheyeDewarpState(): { supported: boolean; info: FisheyeInfo | null; configured: boolean; mode: string | null } {
  return {
    supported: info !== null,
    info,
    configured: configuredPlayer !== null,
    mode: configuredPlayer ? configuredPlayer.fisheyeDewarpMode : null,
  };
}
